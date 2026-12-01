"""Staging smoke test for a deployed VITALIQ API. Read-only apart from marking notifications read.

Usage (from a shell that holds two TEST accounts' Supabase access tokens; never real people):

    VITALIQ_SMOKE_API_URL=https://<staging-api-host> \\
    VITALIQ_SMOKE_TOKEN_A=<access token of test account A> \\
    VITALIQ_SMOKE_TOKEN_B=<access token of test account B> \\
    python scripts/staging_smoke.py

It never uploads readings, never prints a token, a response body or a health value: only the
check name, PASS/FAIL and HTTP status codes. Exit code 0 when every check passed.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable
from typing import Any

TIMEOUT = 20.0
FINDINGS_KEYS = {"findings", "last_run"}
NOTIFICATIONS_KEYS = {"notifications"}
HISTORY_KEYS = {"days", "from", "to", "metric", "truncated", "rows"}


def _call(base: str, method: str, path: str, token: str | None = None) -> tuple[int, Any]:
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(f"{base}{path}", headers=headers, method=method)  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except (urllib.error.URLError, TimeoutError, ValueError):
        return 0, None


def run(
    base: str, token_a: str, token_b: str, call: Callable[..., tuple[int, Any]] = _call
) -> list[tuple[str, bool, str]]:
    results: list[tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str) -> None:
        results.append((name, ok, detail))

    status, _ = call(base, "GET", "/healthz")
    check("liveness /healthz is 200", status == 200, f"status {status}")

    status, body = call(base, "GET", "/readyz")
    checks = body.get("checks", {}) if isinstance(body, dict) else {}
    ready = (
        status == 200
        and isinstance(body, dict)
        and body.get("status") == "ready"
        and checks.get("auth", {}).get("status") == "configured"
        and checks.get("storage", {}).get("status") == "configured"
    )
    check("readiness /readyz: auth and storage configured", ready, f"status {status}")
    env = body.get("environment") if isinstance(body, dict) else None
    check("API runs with production strictness", env == "production", f"environment {env}")

    for path in ("/docs", "/openapi.json"):
        status, _ = call(base, "GET", path)
        check(f"{path} is not published", status == 404, f"status {status}")

    for path in ("/v1/me/findings", "/v1/me/notifications", "/v1/me/history?days=7"):
        status, _ = call(base, "GET", path)
        check(f"{path} without a token is 401", status == 401, f"status {status}")
        status, _ = call(base, "GET", path, "not-a-jwt")
        check(f"{path} with a malformed token is 401", status == 401, f"status {status}")

    status, fa = call(base, "GET", "/v1/me/findings", token_a)
    check(
        "account A: findings 200 with the contract keys",
        status == 200 and isinstance(fa, dict) and set(fa) == FINDINGS_KEYS,
        f"status {status}",
    )
    status, fb = call(base, "GET", "/v1/me/findings", token_b)
    check(
        "account B: findings 200 with the contract keys",
        status == 200 and isinstance(fb, dict) and set(fb) == FINDINGS_KEYS,
        f"status {status}",
    )
    status, na = call(base, "GET", "/v1/me/notifications", token_a)
    check(
        "account A: notifications 200",
        status == 200 and isinstance(na, dict) and set(na) == NOTIFICATIONS_KEYS,
        f"status {status}",
    )
    status, nb = call(base, "GET", "/v1/me/notifications", token_b)
    check(
        "account B: notifications 200",
        status == 200 and isinstance(nb, dict) and set(nb) == NOTIFICATIONS_KEYS,
        f"status {status}",
    )

    for label, tok in (("A", token_a), ("B", token_b)):
        status, hist = call(base, "GET", "/v1/me/history?days=30", tok)
        ok = status == 200 and isinstance(hist, dict) and set(hist) == HISTORY_KEYS
        check(f"account {label}: history 200 with the contract keys", ok, f"status {status}")
        if ok:
            check(
                f"account {label}: history empty on a first deploy",
                hist["rows"] == [],
                f"{len(hist['rows'])} rows",
            )
    status, _ = call(base, "GET", "/v1/me/history?days=14", token_a)
    check("unsupported history range is 422", status == 422, f"status {status}")

    for label, tok in (("A", token_a), ("B", token_b)):
        status, consents = call(base, "GET", "/v1/me/consents", tok)
        ok = status == 200 and isinstance(consents, dict) and set(consents) == {"purpose_version", "consents"}
        check(f"account {label}: consents 200 with the contract keys", ok, f"status {status}")
        if ok:
            active = [c for c in consents["consents"] if c.get("active")]
            check(f"account {label}: no consent given on a first deploy", not active, f"{len(active)} active")
        status, deletion = call(base, "GET", "/v1/me/deletion", tok)
        check(
            f"account {label}: no deletion pending",
            status == 200 and isinstance(deletion, dict) and deletion.get("status") == "none",
            f"status {status}",
        )
        status, devices = call(base, "GET", "/v1/me/devices", tok)
        listed = devices.get("devices", []) if isinstance(devices, dict) else []
        check(
            f"account {label}: devices listed without tokens",
            status == 200 and all(set(d) == {"id", "platform", "created_at", "last_seen"} for d in listed),
            f"status {status}, {len(listed)} devices",
        )
    for path in ("/v1/me/consents", "/v1/me/deletion", "/v1/me/devices"):
        status, _ = call(base, "GET", path)
        check(f"{path} without a token is 401", status == 401, f"status {status}")

    if isinstance(fa, dict) and isinstance(fb, dict):
        ids_a = {f.get("id") for f in fa.get("findings", [])}
        ids_b = {f.get("id") for f in fb.get("findings", [])}
        check("A and B see no common finding", not (ids_a & ids_b), f"{len(ids_a)} / {len(ids_b)} findings")
        empty = not ids_a and not ids_b
        check(
            "first deploy: both test accounts are empty", empty, "health sync is off, so nothing to analyse"
        )

    status, _ = call(base, "POST", f"/v1/me/notifications/{uuid.uuid4()}/read", token_b)
    check("marking an unknown notification is 404", status == 404, f"status {status}")
    a_notes = na.get("notifications", []) if isinstance(na, dict) else []
    if a_notes:
        target = a_notes[0]["id"]
        status, _ = call(base, "POST", f"/v1/me/notifications/{target}/read", token_b)
        check("B cannot mark A's notification (404, like an unknown id)", status == 404, f"status {status}")
    else:
        check(
            "cross-account mark-read by id",
            True,
            "skipped: account A has no notification (expected on a first deploy)",
        )
    return results


def main() -> int:
    base = os.environ.get("VITALIQ_SMOKE_API_URL", "").rstrip("/")
    token_a = os.environ.get("VITALIQ_SMOKE_TOKEN_A", "")
    token_b = os.environ.get("VITALIQ_SMOKE_TOKEN_B", "")
    if not base or not token_a or not token_b:
        print("set VITALIQ_SMOKE_API_URL, VITALIQ_SMOKE_TOKEN_A and VITALIQ_SMOKE_TOKEN_B")
        return 2
    if token_a == token_b:
        print("the two tokens must belong to two different test accounts")
        return 2
    results = run(base, token_a, token_b)
    for name, ok, detail in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}  ({detail})")
    failed = sum(not ok for _, ok, _ in results)
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
