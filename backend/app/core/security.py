"""Verification of Supabase user access tokens.

Every token is verified cryptographically before any claim is read. There is no unverified
fallback: when verification cannot happen (missing configuration, unreachable JWKS endpoint) the
request fails closed.

Two modes, chosen explicitly by configuration:

* ``jwks``  - Supabase asymmetric signing keys. Only the configured asymmetric algorithms
  (ES256 / RS256) are accepted, the key is chosen by ``kid`` from the project's JWKS, and the
  token's ``alg`` must match the key's own algorithm.
* ``hs256`` - Supabase legacy shared-secret signing. Only HS256 is accepted, with a server-only
  secret.

A verified token must also carry ``sub`` (a UUID), ``role == "authenticated"`` and must not be an
anonymous-sign-in session. Supabase anon, publishable and service-role keys therefore never pass:
publishable keys are not JWTs, and legacy anon / service-role JWTs have no user ``sub`` and the
wrong role.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol
from uuid import UUID

import jwt
from jwt import PyJWK, PyJWKClient

from app.core.config import AuthConfigStatus, Settings

#: Required role claim for an end-user session.
AUTHENTICATED_ROLE = "authenticated"

#: Upper bound on the raw token length. Supabase access tokens are well under this.
MAX_TOKEN_LENGTH = 8192

_REQUIRED_CLAIMS = ["exp", "iat", "iss", "aud", "sub"]


@dataclass(frozen=True)
class Principal:
    """The verified identity behind a request. ``user_id`` is the token's verified ``sub``."""

    user_id: UUID
    role: str
    session_id: str | None = None


class TokenRejectedError(Exception):
    """The token is not acceptable. ``reason`` is a short code safe to log; it never holds the token."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class VerificationUnavailableError(Exception):
    """Verification could not be carried out (for example the JWKS endpoint is unreachable)."""


class TokenVerifier(Protocol):
    def verify(self, token: str) -> Principal: ...


class SigningKeySource(Protocol):
    """Looks up a public signing key by ``kid``. Raises ``TokenRejectedError`` for an unknown kid."""

    def get_key(self, kid: str) -> PyJWK: ...


class JwksKeySource:
    """Fetches and caches the project's JWKS over HTTPS (PyJWT's ``PyJWKClient``)."""

    def __init__(self, jwks_url: str, cache_seconds: int) -> None:
        self._client = PyJWKClient(jwks_url, cache_keys=True, lifespan=cache_seconds, timeout=5)

    def get_key(self, kid: str) -> PyJWK:
        try:
            return self._client.get_signing_key(kid)
        except jwt.PyJWKClientConnectionError as exc:
            raise VerificationUnavailableError("JWKS endpoint unreachable") from exc
        except jwt.PyJWKClientError as exc:
            raise TokenRejectedError("unknown_signing_key") from exc


def _unverified_header(token: str) -> dict[str, Any]:
    """Read the JOSE header only to select a key and algorithm. No claim is trusted from it."""
    if not token or len(token) > MAX_TOKEN_LENGTH or token.count(".") != 2:
        raise TokenRejectedError("malformed_token")
    try:
        header = jwt.get_unverified_header(token)
    except jwt.DecodeError as exc:
        raise TokenRejectedError("malformed_token") from exc
    if not isinstance(header.get("alg"), str):
        raise TokenRejectedError("malformed_token")
    return header


class _BaseVerifier:
    def __init__(self, *, issuer: str, audience: str, leeway_seconds: int) -> None:
        self._issuer = issuer
        self._audience = audience
        self._leeway = leeway_seconds

    def _decode(self, token: str, key: Any, algorithm: str) -> dict[str, Any]:
        try:
            claims: dict[str, Any] = jwt.decode(
                token,
                key=key,
                algorithms=[algorithm],
                audience=self._audience,
                issuer=self._issuer,
                leeway=self._leeway,
                options={
                    "require": _REQUIRED_CLAIMS,
                    "verify_signature": True,
                    "verify_exp": True,
                    "verify_nbf": True,
                    "verify_iat": True,
                    "verify_aud": True,
                    "verify_iss": True,
                    "strict_aud": False,
                },
            )
        except jwt.ExpiredSignatureError as exc:
            raise TokenRejectedError("token_expired") from exc
        except jwt.ImmatureSignatureError as exc:
            raise TokenRejectedError("token_not_yet_valid") from exc
        except jwt.InvalidAudienceError as exc:
            raise TokenRejectedError("invalid_audience") from exc
        except jwt.InvalidIssuerError as exc:
            raise TokenRejectedError("invalid_issuer") from exc
        except jwt.MissingRequiredClaimError as exc:
            raise TokenRejectedError("missing_claim") from exc
        except jwt.InvalidSignatureError as exc:
            raise TokenRejectedError("invalid_signature") from exc
        except jwt.InvalidTokenError as exc:
            raise TokenRejectedError("invalid_token") from exc
        return claims

    @staticmethod
    def _principal(claims: dict[str, Any]) -> Principal:
        if claims.get("role") != AUTHENTICATED_ROLE:
            raise TokenRejectedError("not_a_user_session")
        if claims.get("is_anonymous") is True:
            raise TokenRejectedError("anonymous_session")
        sub = claims.get("sub")
        try:
            user_id = UUID(sub) if isinstance(sub, str) else None
        except ValueError:
            user_id = None
        if user_id is None:
            raise TokenRejectedError("invalid_subject")
        session_id = claims.get("session_id")
        return Principal(
            user_id=user_id,
            role=AUTHENTICATED_ROLE,
            session_id=session_id if isinstance(session_id, str) else None,
        )


class JwksTokenVerifier(_BaseVerifier):
    """Asymmetric verification against the project's published signing keys."""

    def __init__(
        self,
        *,
        key_source: SigningKeySource,
        algorithms: list[str],
        issuer: str,
        audience: str,
        leeway_seconds: int,
    ) -> None:
        super().__init__(issuer=issuer, audience=audience, leeway_seconds=leeway_seconds)
        self._keys = key_source
        self._algorithms = frozenset(algorithms)

    def verify(self, token: str) -> Principal:
        header = _unverified_header(token)
        alg = header["alg"]
        if alg not in self._algorithms:
            raise TokenRejectedError("algorithm_not_allowed")
        kid = header.get("kid")
        if not isinstance(kid, str) or not kid:
            raise TokenRejectedError("missing_key_id")
        key = self._keys.get_key(kid)
        # The key decides the algorithm. A token cannot pick a different one for the same key.
        if key.algorithm_name != alg:
            raise TokenRejectedError("algorithm_key_mismatch")
        return self._principal(self._decode(token, key.key, alg))


class Hs256TokenVerifier(_BaseVerifier):
    """Legacy Supabase shared-secret verification. HS256 only."""

    def __init__(self, *, secret: str, issuer: str, audience: str, leeway_seconds: int) -> None:
        super().__init__(issuer=issuer, audience=audience, leeway_seconds=leeway_seconds)
        self._secret = secret

    def verify(self, token: str) -> Principal:
        if _unverified_header(token)["alg"] != "HS256":
            raise TokenRejectedError("algorithm_not_allowed")
        return self._principal(self._decode(token, self._secret, "HS256"))


def build_verifier(settings: Settings) -> TokenVerifier | None:
    """The configured verifier, or ``None`` when auth is not (correctly) configured."""
    status: AuthConfigStatus = settings.auth_status
    # Every branch re-checks what it needs, so a misconfiguration can only ever yield None.
    if not status.ok or status.issuer is None:
        return None
    if status.mode == "jwks":
        if status.jwks_url is None:
            return None
        return JwksTokenVerifier(
            key_source=JwksKeySource(status.jwks_url, settings.auth_jwks_cache_seconds),
            algorithms=settings.auth_asymmetric_algorithms,
            issuer=status.issuer,
            audience=status.audience,
            leeway_seconds=settings.auth_clock_skew_seconds,
        )
    if status.mode != "hs256" or settings.auth_jwt_secret is None:
        return None
    return Hs256TokenVerifier(
        secret=settings.auth_jwt_secret.get_secret_value(),
        issuer=status.issuer,
        audience=status.audience,
        leeway_seconds=settings.auth_clock_skew_seconds,
    )
