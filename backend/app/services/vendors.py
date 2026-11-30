"""Vendor connection flow and server pulls (FR-1, FR-22, FR-23, NFR-6, NFR-9, NFR-18).

* start: consent for the provider must be active (0017). A random state and a PKCE verifier are
  stored server-side for 10 minutes; the app opens the returned URL in the system browser.
* complete (OAuth callback): the state is taken once; the code is exchanged; granted scopes are
  checked (none of the needed ones: tokens revoked, nothing stored); the vendor's identity call
  decides the state. Only a verified identity makes the connection 'connected'. A signed-in
  account without a health profile is stored as 'account_not_linked' with the linking address,
  so the person can link and verify again without signing in again.
* verify: repeats the identity call (after the person linked their profile).
* pull: refreshes the access token on demand, only for this person and only when it is close to
  expiry (no batch refresh), fetches completed local days, and stores them through the ingestion
  repository, so consent, stream identity and fingerprint idempotency apply as for phone uploads.
  A failure records a short code and never deletes stored readings.
* disconnect: revokes at the vendor (best effort), deletes the tokens, marks the connection revoked.
* status: safe metadata for the app. Never a token.

No token, code or verifier is ever logged or returned to the app.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app.core.config import Settings
from app.domain.readings import METRIC_UNITS, device_key, reading_fingerprint, stream_key
from app.repositories.postgres import Database, PostgresReadingRepository
from app.repositories.readings import IngestBatch, IngestReading, StoreResult
from app.vendors.base import (
    PROVIDERS,
    RETIRED_PROVIDERS,
    TokenSet,
    Transport,
    VendorAdapter,
    VendorError,
    VendorReading,
    new_state,
    pkce_pair,
)
from app.vendors.crypto import TokenCipher
from app.vendors.google_health import GoogleHealthAdapter

logger = logging.getLogger("vitaliq.vendors")

PULL_SCHEMA = "vitaliq.vendor-pull.v1"
MAX_PULL_DAYS = 30
REFRESH_MARGIN = timedelta(minutes=5)
_VENDOR = "set local role vitaliq_vendor"
_INGEST = "set local role vitaliq_ingest"
_OWNER = "select set_config('vitaliq.owner_id', %s, true)"


class VendorFlowError(Exception):
    """Expected refusal. ``code`` is returned to the client as is."""

    def __init__(self, code: str, status: int) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


def build_adapter(settings: Settings, provider: str, transport: Transport) -> VendorAdapter | None:
    if (
        provider == "google_health"
        and settings.google_health_client_id
        and settings.google_health_client_secret
    ):
        return GoogleHealthAdapter(
            settings.google_health_client_id,
            settings.google_health_client_secret.get_secret_value(),
            transport,
        )
    # Garmin (partner-only Health API, push based) and Oura (needs a registered OAuth app) are not
    # implemented; see backend/README.md "Vendor connections".
    return None


def vendor_to_ingest(provider: str, r: VendorReading) -> IngestReading:
    """Provenance is 'unknown': vendor APIs do not give the device evidence VITALIQ requires before
    it calls a reading 'wearable'. The vendor's data-point id is kept, so a revised value for the
    same point replaces rather than adds (see processing/daily.py)."""
    detail: dict[str, str | float | int | bool] = dict(r.detail)
    if r.daily_total:
        detail["daily_total"] = True
    if r.external_id:
        detail["source_point"] = r.external_id
    has_device = bool(r.device_manufacturer or r.device_model)
    key = stream_key(
        metric=r.metric,
        source=provider,
        provenance="unknown",
        origin=r.origin,
        device=device_key(None, r.device_manufacturer, r.device_model, present=has_device),
        location=None,
    )
    unit = METRIC_UNITS[r.metric]
    return IngestReading(
        stream_key=key,
        metric=r.metric,
        value=r.value,
        unit=unit,
        start=r.start,
        end=r.end,
        zone_offset_seconds=r.zone_offset_seconds,
        source=provider,
        origin=r.origin,
        device_type=None,
        device_manufacturer=r.device_manufacturer,
        device_model=r.device_model,
        recording_method=r.recording_method,
        provenance="unknown",
        external_id=r.external_id,
        detail=detail,
        fingerprint=reading_fingerprint(
            stream_key=key,
            metric=r.metric,
            unit=unit,
            value=r.value,
            start=r.start,
            end=r.end,
            zone_offset_seconds=r.zone_offset_seconds,
            recording_method=r.recording_method,
            external_id=r.external_id,
            detail=detail,
        ),
    )


@dataclass(frozen=True)
class Stored:
    access: str
    refresh: str | None
    expires_at: datetime | None
    last_pull_at: datetime | None
    scopes: tuple[str, ...]
    link_state: str


@dataclass(frozen=True)
class PullResult:
    provider: str
    days: int
    stored: StoreResult | None


class VendorService:
    def __init__(self, database: Database, settings: Settings, transport: Transport) -> None:
        self._db = database
        self._settings = settings
        self._transport = transport
        key = settings.vendor_token_key
        self._cipher = TokenCipher(key.get_secret_value()) if key else None

    # ------------------------------------------------------------------ helpers

    def _adapter(self, provider: str) -> VendorAdapter:
        if provider in RETIRED_PROVIDERS:
            raise VendorFlowError(RETIRED_PROVIDERS[provider], 410)
        if provider not in PROVIDERS:
            raise VendorFlowError("unknown_provider", 404)
        adapter = build_adapter(self._settings, provider, self._transport)
        if adapter is None or self._cipher is None or not self._settings.public_base_url:
            raise VendorFlowError("provider_not_configured", 503)
        return adapter

    def configured(self, provider: str) -> bool:
        try:
            self._adapter(provider)
        except VendorFlowError:
            return False
        return True

    def _redirect_uri(self, provider: str) -> str:
        base = (self._settings.public_base_url or "").rstrip("/")
        return f"{base}/v1/connections/{provider}/callback"

    def _consented(self, conn: psycopg.Connection[Any], owner: str, provider: str) -> bool:
        with conn.transaction():
            conn.execute(_INGEST)
            conn.execute(_OWNER, (owner,))
            row = conn.execute(
                "select 1 from public.source_consents where user_id = public.ingest_owner_id()"
                " and provider = %s and withdrawn_at is null",
                (provider,),
            ).fetchone()
        return row is not None

    def _save_tokens(
        self,
        conn: psycopg.Connection[Any],
        owner: UUID,
        provider: str,
        t: TokenSet,
        *,
        link_state: str,
        signup_url: str | None,
        health_user_id: str | None,
    ) -> None:
        if self._cipher is None:
            raise VendorFlowError("provider_not_configured", 503)
        access = self._cipher.encrypt(t.access_token, user_id=owner, provider=provider, field="access")
        refresh = (
            self._cipher.encrypt(t.refresh_token, user_id=owner, provider=provider, field="refresh")
            if t.refresh_token
            else None
        )
        with conn.transaction():
            conn.execute(_VENDOR)
            conn.execute(_OWNER, (str(owner),))
            conn.execute(
                """
                insert into public.vendor_tokens
                  (user_id, provider, access_token_enc, refresh_token_enc, expires_at, scopes,
                   external_user_id, link_state, signup_url)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (user_id, provider) do update
                  set access_token_enc = excluded.access_token_enc,
                      refresh_token_enc = coalesce(excluded.refresh_token_enc,
                                                   public.vendor_tokens.refresh_token_enc),
                      expires_at = excluded.expires_at, scopes = excluded.scopes,
                      external_user_id = coalesce(excluded.external_user_id,
                                                  public.vendor_tokens.external_user_id),
                      link_state = excluded.link_state, signup_url = excluded.signup_url,
                      last_error = null, updated_at = now()
                """,
                (
                    str(owner),
                    provider,
                    access,
                    refresh,
                    t.expires_at,
                    list(t.scopes),
                    health_user_id,
                    link_state,
                    signup_url,
                ),
            )

    def _update(self, conn: psycopg.Connection[Any], owner: UUID, provider: str, **cols: Any) -> None:
        allowed = {"link_state", "signup_url", "last_error", "external_user_id"}
        sets = [k for k in cols if k in allowed]
        if not sets:
            return
        assignments = ", ".join(f"{k} = %s" for k in sets)
        with conn.transaction():
            conn.execute(_VENDOR)
            conn.execute(_OWNER, (str(owner),))
            conn.execute(
                f"update public.vendor_tokens set {assignments}, updated_at = now()"  # noqa: S608 - fixed names
                " where user_id = public.ingest_owner_id() and provider = %s",
                (*[cols[k] for k in sets], provider),
            )

    def _set_connection(
        self, conn: psycopg.Connection[Any], owner: str, provider: str, status: str, error: str | None = None
    ) -> None:
        with conn.transaction():
            conn.execute(_INGEST)
            conn.execute(_OWNER, (owner,))
            conn.execute(
                """
                insert into public.connections (user_id, provider, status) values (%s, %s, %s)
                on conflict (user_id, provider) do update set status = excluded.status
                """,
                (owner, provider, status),
            )
            # The ingestion role may update last_error but not insert it (0017 column grants).
            conn.execute(
                "update public.connections set last_error = %s"
                " where user_id = public.ingest_owner_id() and provider = %s",
                (error, provider),
            )

    def _load(self, conn: psycopg.Connection[Any], owner: UUID, provider: str) -> Stored | None:
        if self._cipher is None:
            raise VendorFlowError("provider_not_configured", 503)
        with conn.transaction():
            conn.execute(_VENDOR)
            conn.execute(_OWNER, (str(owner),))
            row = conn.execute(
                "select access_token_enc, refresh_token_enc, expires_at, last_pull_at, scopes, link_state"
                " from public.vendor_tokens where user_id = public.ingest_owner_id() and provider = %s",
                (provider,),
            ).fetchone()
        if row is None:
            return None
        access = self._cipher.decrypt(bytes(row[0]), user_id=owner, provider=provider, field="access")
        refresh = (
            self._cipher.decrypt(bytes(row[1]), user_id=owner, provider=provider, field="refresh")
            if row[1]
            else None
        )
        return Stored(access, refresh, row[2], row[3], tuple(row[4] or ()), row[5])

    def _fresh_access(
        self, conn: psycopg.Connection[Any], adapter: VendorAdapter, owner: UUID, provider: str, s: Stored
    ) -> str:
        """Refresh on demand, for this person only, when the token is about to expire."""
        if not (s.refresh and s.expires_at and s.expires_at - REFRESH_MARGIN < datetime.now(UTC)):
            return s.access
        tokens = adapter.refresh(refresh_token=s.refresh)
        # A refresh response may omit scope; keep what was granted at sign-in in that case.
        kept = TokenSet(
            tokens.access_token, tokens.refresh_token, tokens.expires_at, tokens.scopes or s.scopes, None
        )
        self._save_tokens(
            conn, owner, provider, kept, link_state=s.link_state, signup_url=None, health_user_id=None
        )
        return tokens.access_token

    # ------------------------------------------------------------------ flow

    def start(self, owner: UUID, provider: str) -> str:
        adapter = self._adapter(provider)
        state = new_state()
        verifier, challenge = pkce_pair()
        with self._db.pool.connection() as conn:
            if not self._consented(conn, str(owner), provider):
                raise VendorFlowError("consent_required", 403)
            existing = self._load(conn, owner, provider)
            with conn.transaction():
                conn.execute(_VENDOR)
                conn.execute(_OWNER, (str(owner),))
                conn.execute(
                    "insert into public.oauth_states (state, user_id, provider, code_verifier)"
                    " values (%s, %s, %s, %s)",
                    (state, str(owner), provider, verifier),
                )
        # Ask for consent again only when no refresh token is stored (Google guidance).
        return adapter.authorize_url(
            state=state,
            code_challenge=challenge,
            redirect_uri=self._redirect_uri(provider),
            force_consent=existing is None or existing.refresh is None,
        )

    def complete(self, provider: str, state: str, code: str) -> str:
        """Returns 'connected' or 'account_not_linked'. Raises VendorFlowError otherwise."""
        adapter = self._adapter(provider)
        with self._db.pool.connection() as conn:
            with conn.transaction():
                conn.execute(_VENDOR)
                row = conn.execute("select * from public.take_oauth_state(%s)", (state,)).fetchone()
            if row is None or row[1] != provider:
                raise VendorFlowError("invalid_state", 400)
            owner: UUID = row[0]
            if not self._consented(conn, str(owner), provider):
                raise VendorFlowError("consent_required", 403)
            tokens = adapter.exchange_code(
                code=code, code_verifier=row[2], redirect_uri=self._redirect_uri(provider)
            )
            if not adapter.metrics_for(tokens.scopes):
                # Signed in but granted none of the health permissions: keep nothing.
                try:
                    adapter.revoke(token=tokens.refresh_token or tokens.access_token)
                except VendorError as exc:
                    logger.warning("vendor revoke failed (%s, %s)", provider, exc.code)
                raise VendorFlowError("scopes_missing", 403)
            ident = adapter.identity(access_token=tokens.access_token)
            state_name = "linked" if ident.linked else "account_not_linked"
            self._save_tokens(
                conn,
                owner,
                provider,
                tokens,
                link_state=state_name,
                signup_url=ident.signup_url,
                health_user_id=ident.user_id,
            )
            if ident.linked:
                self._set_connection(conn, str(owner), provider, "connected")
                return "connected"
            self._set_connection(conn, str(owner), provider, "error", "account_not_linked")
            return "account_not_linked"

    def verify(self, owner: UUID, provider: str) -> str:
        adapter = self._adapter(provider)
        with self._db.pool.connection() as conn:
            s = self._load(conn, owner, provider)
            if s is None:
                raise VendorFlowError("not_connected", 404)
            access = self._fresh_access(conn, adapter, owner, provider, s)
            ident = adapter.identity(access_token=access)
            if ident.linked:
                self._update(
                    conn,
                    owner,
                    provider,
                    link_state="linked",
                    signup_url=None,
                    external_user_id=ident.user_id,
                )
                self._set_connection(conn, str(owner), provider, "connected")
                return "connected"
            self._update(conn, owner, provider, link_state="account_not_linked", signup_url=ident.signup_url)
            self._set_connection(conn, str(owner), provider, "error", "account_not_linked")
            return "account_not_linked"

    def disconnect(self, owner: UUID, provider: str) -> None:
        adapter = self._adapter(provider)
        with self._db.pool.connection() as conn:
            s = self._load(conn, owner, provider)
            if s is not None:
                try:
                    adapter.revoke(token=s.refresh or s.access)
                except VendorError as exc:
                    logger.warning("vendor revoke failed (%s, %s)", provider, exc.code)
                with conn.transaction():
                    conn.execute(_VENDOR)
                    conn.execute(_OWNER, (str(owner),))
                    conn.execute(
                        "delete from public.vendor_tokens"
                        " where user_id = public.ingest_owner_id() and provider = %s",
                        (provider,),
                    )
            self._set_connection(conn, str(owner), provider, "revoked")

    def _record(self, conn: psycopg.Connection[Any], owner: UUID, provider: str, error: str | None) -> None:
        with conn.transaction():
            conn.execute(_VENDOR)
            conn.execute(_OWNER, (str(owner),))
            conn.execute(
                "update public.vendor_tokens set last_error = %s, updated_at = now(),"
                " last_pull_at = case when %s::text is null then now() else last_pull_at end"
                " where user_id = public.ingest_owner_id() and provider = %s",
                (error, error, provider),
            )

    def pull(self, owner: UUID, provider: str, tz: ZoneInfo, today: date | None = None) -> PullResult:
        adapter = self._adapter(provider)
        today = today or datetime.now(tz).date()
        end = today - timedelta(days=1)  # completed local days only
        with self._db.pool.connection() as conn:
            s = self._load(conn, owner, provider)
            if s is None:
                raise VendorFlowError("not_connected", 404)
            if s.link_state != "linked":
                raise VendorFlowError("account_not_linked", 409)
            try:
                access = self._fresh_access(conn, adapter, owner, provider, s)
                # Re-read the last 2 days of the previous pull: vendors finalise days late.
                since = (
                    s.last_pull_at.astimezone(tz).date() - timedelta(days=2)
                    if s.last_pull_at
                    else end - timedelta(days=MAX_PULL_DAYS - 1)
                )
                start = max(since, end - timedelta(days=MAX_PULL_DAYS - 1))
                values = (
                    adapter.fetch(access_token=access, start=start, end=end, tz=tz, granted_scopes=s.scopes)
                    if start <= end
                    else []
                )
            except VendorError as exc:
                logger.warning("vendor pull failed (%s, %s)", provider, exc.code)
                if exc.code == "account_not_linked":
                    self._update(conn, owner, provider, link_state="account_not_linked")
                    self._set_connection(conn, str(owner), provider, "error", "account_not_linked")
                code = (
                    "reauthorize_required"
                    if exc.code in ("unauthorized", "token_invalid_grant")
                    else exc.code
                )
                self._record(conn, owner, provider, code)
                raise
        readings = tuple(vendor_to_ingest(provider, v) for v in values if v.metric in METRIC_UNITS)
        stored: StoreResult | None = None
        if readings:
            digest = hashlib.sha256("".join(sorted(r.fingerprint for r in readings)).encode()).hexdigest()
            batch = IngestBatch(
                owner_id=owner,
                batch_id=uuid.uuid4(),
                schema_version=PULL_SCHEMA,
                content_sha256=digest,
                received_at=datetime.now(UTC),
                readings=readings,
            )
            stored = PostgresReadingRepository(self._db).store_batch_sync(batch)
        with self._db.pool.connection() as conn:
            refused = stored is not None and stored.outcome == "consent_required"
            self._record(conn, owner, provider, "consent_required" if refused else None)
        return PullResult(provider, len({v.end.date() for v in values}), stored)

    # ------------------------------------------------------------------ status

    def status(self, owner: UUID) -> list[dict[str, Any]]:
        """Safe connection metadata for the app: never a token, code or verifier."""
        out: list[dict[str, Any]] = []
        with self._db.pool.connection() as conn:
            with conn.transaction():
                conn.execute(_VENDOR)
                conn.execute(_OWNER, (str(owner),))
                tokens = {
                    r[0]: r[1:]
                    for r in conn.execute(
                        "select provider, link_state, scopes, signup_url, last_pull_at, last_error"
                        " from public.vendor_tokens where user_id = public.ingest_owner_id()"
                    ).fetchall()
                }
            with conn.transaction():
                conn.execute(_INGEST)
                conn.execute(_OWNER, (str(owner),))
                synced = {
                    r[0]: r[1]
                    for r in conn.execute(
                        "select provider, last_sync_at from public.connections"
                        " where user_id = public.ingest_owner_id()"
                    ).fetchall()
                }
        for provider in PROVIDERS:
            adapter = build_adapter(self._settings, provider, self._transport)
            t = tokens.get(provider)
            if t is None:
                state = "not_connected"
            elif t[0] == "linked":
                state = "connected"
            elif t[0] == "account_not_linked":
                state = "account_not_linked"
            else:
                state = "pending"
            out.append(
                {
                    "provider": provider,
                    "configured": self.configured(provider),
                    "status": state,
                    "metrics": adapter.metrics_for(tuple(t[1] or ())) if adapter and t else [],
                    "signup_url": t[2] if t and state == "account_not_linked" else None,
                    "last_pull_at": t[3].isoformat() if t and t[3] else None,
                    "last_sync_at": synced[provider].isoformat() if synced.get(provider) else None,
                    "last_error": t[4] if t else None,
                }
            )
        return out
