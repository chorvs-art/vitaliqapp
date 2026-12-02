"""Environment-based configuration.

Every variable is prefixed ``VITALIQ_``. Missing or incomplete authentication or database settings
do not stop the process from starting: liveness keeps working, readiness reports the problem, and
every protected route fails closed with HTTP 503. Settings that are present but unsafe (a wildcard
CORS origin, a symmetric algorithm in the asymmetric list) are rejected at startup.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import cached_property
from typing import Literal
from urllib.parse import urlsplit

from psycopg.conninfo import conninfo_to_dict
from pydantic import AliasChoices, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

Environment = Literal["development", "test", "production"]
AuthMode = Literal["jwks", "hs256"]

#: Supabase signs asymmetric access tokens with ES256 (P-256) or RS256. Nothing else is accepted.
SUPPORTED_ASYMMETRIC_ALGORITHMS: frozenset[str] = frozenset({"ES256", "RS256"})

#: Minimum length of a legacy HS256 secret. Supabase generates much longer ones.
MIN_HS256_SECRET_LENGTH = 32

_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

#: libpq sslmode values that guarantee an encrypted connection.
ENCRYPTED_SSLMODES: frozenset[str] = frozenset({"require", "verify-ca", "verify-full"})


def is_local_host(host: str | None) -> bool:
    """True for loopback hosts and Unix-socket paths. Several comma-separated hosts must all be local."""
    if not host:
        return False
    return all(h in _LOCAL_HOSTS or h.startswith("/") for h in host.split(","))


@dataclass(frozen=True)
class DatabaseConfigStatus:
    """Outcome of checking the database settings. Never contains the URL, host or password."""

    configured: bool
    problem: str | None

    @property
    def ok(self) -> bool:
        return self.configured and self.problem is None


@dataclass(frozen=True)
class AuthConfigStatus:
    """Outcome of checking the auth settings. ``problem`` never contains a secret."""

    mode: AuthMode | None
    issuer: str | None
    audience: str
    jwks_url: str | None
    problem: str | None

    @property
    def ok(self) -> bool:
        return self.problem is None


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="VITALIQ_",
        env_file=".env",
        env_file_encoding="utf-8",
        env_ignore_empty=True,
        extra="ignore",
        frozen=True,
    )

    environment: Environment = "development"

    auth_mode: AuthMode | None = None
    supabase_url: str | None = None
    auth_jwt_issuer: str | None = None
    auth_jwks_url: str | None = None
    auth_jwt_audience: str = "authenticated"
    auth_asymmetric_algorithms: list[str] = Field(default_factory=lambda: ["ES256", "RS256"])
    auth_jwt_secret: SecretStr | None = None
    auth_clock_skew_seconds: int = Field(default=10, ge=0, le=60)
    #: Seconds a fetched JWKS is cached before it is fetched again.
    auth_jwks_cache_seconds: int = Field(default=300, ge=30, le=86_400)

    cors_allow_origins: list[str] = Field(default_factory=list)

    #: Server-side PostgreSQL connection string (libpq URI or key=value). Never sent to the app.
    database_url: SecretStr | None = None
    #: Login for the nightly worker (a role granted vitaliq_worker, migration 0014). Separate from
    #: the API login so neither holds the other's privileges.
    worker_database_url: SecretStr | None = None
    #: Optional Expo access token, only when the Expo project enforces push security.
    expo_push_access_token: SecretStr | None = None
    #: Vendor connections (0020). All server-side; nothing here reaches the app bundle.
    #: 32-byte key, base64, for encrypting vendor tokens at rest. Unset: vendor connections off.
    vendor_token_key: SecretStr | None = None
    #: Public https base URL of this API, used to build OAuth redirect URIs
    #: (<base>/v1/connections/<provider>/callback). Must match what is registered with the vendor.
    public_base_url: str | None = None
    #: Where the callback sends the browser afterwards (the app's deep link).
    app_return_url: str = "vitaliqapp://connect"
    #: Google Health API OAuth client (type "Web application") from the VITALIQ Google Cloud
    #: project. Unset: Google Health connections are off (fail closed).
    google_health_client_id: str | None = None
    google_health_client_secret: SecretStr | None = None
    #: Ask VitaliQ answers through Gemini. Only the question and the app's own finding summaries
    #: are sent; never raw readings or account details. Unset: the route answers 503 and the app
    #: keeps its rule-based answers. Read as VITALIQ_GEMINI_API_KEY, or plain GEMINI_API_KEY.
    gemini_api_key: SecretStr | None = Field(
        default=None, validation_alias=AliasChoices("VITALIQ_GEMINI_API_KEY", "GEMINI_API_KEY")
    )
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_timeout_seconds: int = Field(default=15, ge=3, le=60)
    database_pool_max_size: int = Field(default=5, ge=1, le=50)
    #: Seconds to wait for a connection, both when connecting and when borrowing from the pool.
    database_connect_timeout_seconds: int = Field(default=5, ge=1, le=30)

    @field_validator("auth_asymmetric_algorithms")
    @classmethod
    def _only_asymmetric(cls, value: list[str]) -> list[str]:
        if not value:
            raise ValueError("at least one asymmetric algorithm is required")
        unsupported = sorted(set(value) - SUPPORTED_ASYMMETRIC_ALGORITHMS)
        if unsupported:
            raise ValueError(
                f"unsupported algorithms {unsupported}; allowed: {sorted(SUPPORTED_ASYMMETRIC_ALGORITHMS)}"
            )
        return value

    @field_validator("cors_allow_origins")
    @classmethod
    def _no_wildcard_origin(cls, value: list[str]) -> list[str]:
        for origin in value:
            if "*" in origin:
                raise ValueError("wildcard CORS origins are not allowed; list exact origins")
            parts = urlsplit(origin)
            if parts.scheme not in {"http", "https"} or not parts.netloc or parts.path not in {"", "/"}:
                raise ValueError(f"invalid CORS origin {origin!r}; expected scheme://host[:port]")
        return value

    @field_validator("supabase_url", "auth_jwt_issuer", "auth_jwks_url")
    @classmethod
    def _strip_trailing_slash(cls, value: str | None) -> str | None:
        return value.rstrip("/") if value else value

    def _url_problem(self, name: str, url: str) -> str | None:
        parts = urlsplit(url)
        if parts.scheme == "https" and parts.netloc:
            return None
        # Plain HTTP is only tolerated for a local Supabase stack outside production.
        if parts.scheme == "http" and parts.hostname in _LOCAL_HOSTS and self.environment != "production":
            return None
        return f"{name} must be an https URL"

    @cached_property
    def auth_status(self) -> AuthConfigStatus:
        base = self.supabase_url
        issuer = self.auth_jwt_issuer or (f"{base}/auth/v1" if base else None)
        jwks_url = self.auth_jwks_url or (f"{issuer}/.well-known/jwks.json" if issuer else None)
        audience = self.auth_jwt_audience

        def status(problem: str | None, jwks: str | None = None) -> AuthConfigStatus:
            return AuthConfigStatus(self.auth_mode, issuer, audience, jwks, problem)

        if self.auth_mode is None:
            return status("VITALIQ_AUTH_MODE is not set")
        if not issuer:
            return status("set VITALIQ_SUPABASE_URL or VITALIQ_AUTH_JWT_ISSUER")
        if problem := self._url_problem("issuer", issuer):
            return status(problem)
        if not audience:
            return status("VITALIQ_AUTH_JWT_AUDIENCE is empty")

        if self.auth_mode == "jwks":
            if self.auth_jwt_secret is not None:
                return status("VITALIQ_AUTH_JWT_SECRET must not be set in jwks mode")
            if jwks_url is None:  # unreachable: derived from issuer above
                return status("JWKS URL could not be derived")
            if problem := self._url_problem("JWKS URL", jwks_url):
                return status(problem, jwks_url)
            return status(None, jwks_url)

        # hs256 (legacy)
        secret = self.auth_jwt_secret.get_secret_value() if self.auth_jwt_secret else ""
        if not secret:
            return status("hs256 mode requires VITALIQ_AUTH_JWT_SECRET")
        if len(secret) < MIN_HS256_SECRET_LENGTH:
            return status(f"VITALIQ_AUTH_JWT_SECRET must be at least {MIN_HS256_SECRET_LENGTH} characters")
        return status(None)

    @cached_property
    def database_status(self) -> DatabaseConfigStatus:
        if self.database_url is None or not self.database_url.get_secret_value().strip():
            return DatabaseConfigStatus(False, "VITALIQ_DATABASE_URL is not set")
        try:
            params = conninfo_to_dict(self.database_url.get_secret_value())
        except Exception:  # noqa: BLE001 - the parser's message could echo the URL
            return DatabaseConfigStatus(
                True, "VITALIQ_DATABASE_URL is not a valid PostgreSQL connection string"
            )
        host = params.get("host") or params.get("hostaddr")
        host_text = str(host) if host is not None else None
        sslmode = str(params.get("sslmode") or "")
        if (
            self.environment == "production"
            and not is_local_host(host_text)
            and sslmode not in ENCRYPTED_SSLMODES
        ):
            return DatabaseConfigStatus(
                True, "production database connections must set sslmode=verify-full (or require)"
            )
        return DatabaseConfigStatus(True, None)
