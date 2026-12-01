"""Consent, account deletion and push tokens for the authenticated person (migration 0026).

Every call is one transaction as ``vitaliq_account`` with the owner pinned from the verified JWT.
That role can only read the owner's rows; every change goes through a SQL function that holds the
business rules (one implementation, shared with the older PostgREST entry points), so nothing here
re-implements deletion, consent or token logic. A push token is never read back or logged.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime
from typing import Any
from uuid import UUID

import psycopg

from app.domain.consent import CURRENT_PURPOSE_VERSION
from app.repositories.postgres import Database, run_as_owner

logger = logging.getLogger("vitaliq.account")

ROLE = "vitaliq_account"


def _iso(v: Any) -> Any:
    return v.isoformat() if isinstance(v, datetime | date) else v


class AccountRepository:
    def __init__(self, database: Database) -> None:
        self._db = database

    def _run(self, owner_id: UUID, work: Any) -> Any:
        return run_as_owner(self._db, ROLE, owner_id, work, log=logger)

    # ------------------------------------------------------------------ consent

    def consents_sync(self, owner_id: UUID) -> dict[str, Any]:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> dict[str, Any]:
            cur.execute(
                "select provider, metrics::text[] as metrics, purpose_version, granted_at"
                " from public.source_consents where withdrawn_at is null order by provider"
            )
            active = cur.fetchall()
            cur.execute("select provider, last_sync_at from public.connections")
            sync = {r["provider"]: r["last_sync_at"] for r in cur.fetchall()}
            out = [
                {
                    "provider": r["provider"],
                    "active": True,
                    "metrics": list(r["metrics"]),
                    "purpose_version": r["purpose_version"],
                    "granted_at": _iso(r["granted_at"]),
                    "outdated": r["purpose_version"] != CURRENT_PURPOSE_VERSION,
                    "last_sync_at": _iso(sync.get(r["provider"])),
                }
                for r in active
            ]
            seen = {r["provider"] for r in active}
            out += [
                {
                    "provider": p,
                    "active": False,
                    "metrics": [],
                    "purpose_version": None,
                    "granted_at": None,
                    "outdated": False,
                    "last_sync_at": _iso(at),
                }
                for p, at in sorted(sync.items())
                if p not in seen
            ]
            return {"purpose_version": CURRENT_PURPOSE_VERSION, "consents": out}

        result: dict[str, Any] = self._run(owner_id, work)
        return result

    def grant_sync(self, owner_id: UUID, provider: str, metrics: list[str]) -> str:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> str:
            cur.execute(
                "select public.grant_source_consent(%s, %s::public.metric_key[], %s) as at",
                (provider, metrics, CURRENT_PURPOSE_VERSION),
            )
            row = cur.fetchone()
            return str(_iso(row["at"])) if row else ""

        result: str = self._run(owner_id, work)
        return result

    def withdraw_sync(self, owner_id: UUID, provider: str) -> bool:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> bool:
            cur.execute("select public.withdraw_source_consent(%s) as done", (provider,))
            row = cur.fetchone()
            return bool(row and row["done"])

        result: bool = self._run(owner_id, work)
        return result

    # ------------------------------------------------------------------ deletion

    def deletion_status_sync(self, owner_id: UUID) -> dict[str, Any]:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> dict[str, Any]:
            cur.execute("select requested_at, purge_after, cancelled_at from public.deletion_requests")
            row = cur.fetchone()
            if row is None:
                return {"status": "none", "requested_at": None, "purge_after": None, "cancelled_at": None}
            return {
                "status": "cancelled" if row["cancelled_at"] else "pending",
                "requested_at": _iso(row["requested_at"]),
                "purge_after": _iso(row["purge_after"]),
                "cancelled_at": _iso(row["cancelled_at"]),
            }

        result: dict[str, Any] = self._run(owner_id, work)
        return result

    def request_deletion_sync(self, owner_id: UUID) -> str:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> str:
            cur.execute("select public.request_account_deletion_owner() as purge_after")
            row = cur.fetchone()
            return str(_iso(row["purge_after"])) if row else ""

        result: str = self._run(owner_id, work)
        return result

    def cancel_deletion_sync(self, owner_id: UUID) -> bool:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> bool:
            cur.execute("select public.cancel_account_deletion_owner() as done")
            row = cur.fetchone()
            return bool(row and row["done"])

        result: bool = self._run(owner_id, work)
        return result

    # ------------------------------------------------------------------ push tokens

    def register_token_sync(self, owner_id: UUID, token: str, platform: str) -> None:
        self._run(
            owner_id, lambda cur: cur.execute("select public.register_push_token(%s, %s)", (token, platform))
        )

    def remove_token_sync(self, owner_id: UUID, token: str) -> bool:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> bool:
            cur.execute("select public.remove_push_token(%s) as done", (token,))
            row = cur.fetchone()
            return bool(row and row["done"])

        result: bool = self._run(owner_id, work)
        return result

    def devices_sync(self, owner_id: UUID) -> list[dict[str, Any]]:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> list[dict[str, Any]]:
            cur.execute(
                "select id, platform, created_at, last_seen from public.push_tokens order by created_at"
            )
            return [
                {
                    "id": str(r["id"]),
                    "platform": r["platform"],
                    "created_at": _iso(r["created_at"]),
                    "last_seen": _iso(r["last_seen"]),
                }
                for r in cur.fetchall()
            ]

        result: list[dict[str, Any]] = self._run(owner_id, work)
        return result

    # ------------------------------------------------------------------ async wrappers

    async def call(self, method: Any, *args: Any) -> Any:
        return await asyncio.to_thread(method, *args)
