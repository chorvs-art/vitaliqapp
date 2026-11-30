from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.core.config import Settings
from app.core.security import Hs256TokenVerifier, JwksTokenVerifier, build_verifier
from tests.conftest import TEST_ISSUER, TEST_SUPABASE_URL


def make(**kwargs: object) -> Settings:
    return Settings(_env_file=None, **kwargs)  # type: ignore[arg-type]


def test_jwks_mode_derives_supabase_issuer_and_jwks_url() -> None:
    status = make(auth_mode="jwks", supabase_url=TEST_SUPABASE_URL + "/").auth_status
    assert status.ok
    assert status.issuer == TEST_ISSUER
    assert status.jwks_url == f"{TEST_ISSUER}/.well-known/jwks.json"
    assert isinstance(
        build_verifier(make(auth_mode="jwks", supabase_url=TEST_SUPABASE_URL)), JwksTokenVerifier
    )


def test_missing_mode_builds_no_verifier() -> None:
    assert build_verifier(make(supabase_url=TEST_SUPABASE_URL)) is None


def test_jwks_mode_without_url_is_a_problem() -> None:
    assert make(auth_mode="jwks").auth_status.problem == "set VITALIQ_SUPABASE_URL or VITALIQ_AUTH_JWT_ISSUER"


def test_jwks_mode_refuses_a_shared_secret() -> None:
    s = make(auth_mode="jwks", supabase_url=TEST_SUPABASE_URL, auth_jwt_secret="y" * 40)
    assert s.auth_status.problem == "VITALIQ_AUTH_JWT_SECRET must not be set in jwks mode"
    assert build_verifier(s) is None


def test_hs256_requires_secret() -> None:
    assert make(auth_mode="hs256", supabase_url=TEST_SUPABASE_URL).auth_status.problem == (
        "hs256 mode requires VITALIQ_AUTH_JWT_SECRET"
    )


def test_hs256_rejects_short_secret() -> None:
    s = make(auth_mode="hs256", supabase_url=TEST_SUPABASE_URL, auth_jwt_secret="short")
    assert s.auth_status.problem is not None
    assert "short" not in s.auth_status.problem


def test_hs256_with_secret_builds_hs256_verifier() -> None:
    s = make(auth_mode="hs256", supabase_url=TEST_SUPABASE_URL, auth_jwt_secret="z" * 40)
    assert isinstance(build_verifier(s), Hs256TokenVerifier)


@pytest.mark.parametrize("url", ["http://project.supabase.co", "ftp://x", "not-a-url"])
def test_non_https_issuer_is_a_problem(url: str) -> None:
    assert make(auth_mode="jwks", supabase_url=url).auth_status.problem == "issuer must be an https URL"


def test_local_http_supabase_allowed_outside_production_only() -> None:
    local = "http://127.0.0.1:54321"
    assert make(auth_mode="jwks", supabase_url=local).auth_status.ok
    assert not make(auth_mode="jwks", supabase_url=local, environment="production").auth_status.ok


@pytest.mark.parametrize("algs", [["HS256"], ["none"], ["ES256", "HS512"], []])
def test_asymmetric_algorithm_list_rejects_others(algs: list[str]) -> None:
    with pytest.raises(ValidationError):
        make(auth_asymmetric_algorithms=algs)


@pytest.mark.parametrize("origin", ["*", "https://*.example.com", "example.com", "https://a.example/path"])
def test_cors_rejects_wildcards_and_invalid_origins(origin: str) -> None:
    with pytest.raises(ValidationError):
        make(cors_allow_origins=[origin])


def test_empty_environment_values_are_treated_as_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VITALIQ_AUTH_MODE", "")
    monkeypatch.setenv("VITALIQ_AUTH_JWT_SECRET", "")
    s = make()
    assert s.auth_mode is None
    assert s.auth_jwt_secret is None
