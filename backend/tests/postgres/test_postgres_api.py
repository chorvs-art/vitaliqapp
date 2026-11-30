"""End-to-end over HTTP with the real PostgreSQL adapter. TEST-ONLY synthetic fixtures."""

from __future__ import annotations

import contextlib
import socket
import threading
import time
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from app.core.config import Settings
from app.core.security import JwksTokenVerifier
from app.main import create_app
from tests.conftest import (
    TEST_SUPABASE_URL,
    USER_A,
    USER_B,
    TokenFactory,
    auth,
    fixture_batch,
    fixture_reading,
)

INGEST = "/v1/health/readings/batch"


def settings_for(url: str) -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        auth_mode="jwks",
        supabase_url=TEST_SUPABASE_URL,
        database_url=url,
        database_connect_timeout_seconds=2,
    )


@pytest.fixture
def api(pg_api_url: str, verifier: JwksTokenVerifier) -> Iterator[TestClient]:
    with TestClient(create_app(settings_for(pg_api_url), verifier=verifier)) as client:
        yield client


def owners(admin: psycopg.Connection, batch_id: str) -> list[Any]:
    return [
        r[0]
        for r in admin.execute(
            "select user_id from public.ingest_batches where batch_id = %s order by user_id", (batch_id,)
        ).fetchall()
    ]


def test_ready_and_persisting(api: TestClient, admin: psycopg.Connection, make_token: TokenFactory) -> None:
    assert api.get("/healthz").status_code == 200
    ready = api.get("/readyz")
    assert ready.status_code == 200, ready.text
    assert ready.json()["checks"]["storage"] == {"status": "configured", "problem": None}

    body = fixture_batch(fixture_reading())
    created = api.post(INGEST, json=body, headers=auth(make_token(USER_A)))
    assert created.status_code == 201
    assert created.json()["status"] == "stored"
    assert owners(admin, body["batch_id"]) == [USER_A]


def test_idempotency_across_requests(
    api: TestClient, admin: psycopg.Connection, make_token: TokenFactory
) -> None:
    body = fixture_batch(fixture_reading())
    assert api.post(INGEST, json=body, headers=auth(make_token(USER_A))).status_code == 201
    replay = api.post(INGEST, json=body, headers=auth(make_token(USER_A)))
    assert (replay.status_code, replay.json()["status"]) == (200, "already_stored")
    changed = {**body, "readings": [fixture_reading(value=75.0)]}
    assert api.post(INGEST, json=changed, headers=auth(make_token(USER_A))).status_code == 409
    other = api.post(INGEST, json=body, headers=auth(make_token(USER_B)))
    assert (other.status_code, other.json()["status"]) == (201, "stored")
    assert owners(admin, body["batch_id"]) == sorted([USER_A, USER_B])
    total = admin.execute("select count(*) from public.readings where batch_id = %s", (body["batch_id"],))
    assert total.fetchone() == (2,)


def test_owner_comes_only_from_the_token(
    api: TestClient, admin: psycopg.Connection, make_token: TokenFactory
) -> None:
    body = fixture_batch(fixture_reading())
    body["user_id"] = str(USER_B)
    assert api.post(INGEST, json=body, headers=auth(make_token(USER_A))).status_code == 422
    del body["user_id"]
    assert api.post(INGEST, json=body, headers=auth(make_token(USER_A))).status_code == 201
    assert owners(admin, body["batch_id"]) == [USER_A]
    b_rows = admin.execute("select count(*) from public.readings where user_id = %s", (USER_B,))
    assert b_rows.fetchone() == (0,)


def test_policy_rejection_writes_nothing(
    api: TestClient, admin: psycopg.Connection, make_token: TokenFactory
) -> None:
    synthetic = fixture_reading(
        provenance="synthetic", start="2026-11-21T00:00:00Z", end="2026-11-21T00:00:00Z"
    )
    body = fixture_batch(fixture_reading(), synthetic)
    assert api.post(INGEST, json=body, headers=auth(make_token(USER_A))).status_code == 422
    assert owners(admin, body["batch_id"]) == []


def test_unmigrated_database_is_not_ready(pg_api_url: str, verifier: JwksTokenVerifier) -> None:
    # Same server, maintenance database: reachable, but no ingestion schema.
    url = make_conninfo(pg_api_url, dbname="postgres")
    with TestClient(create_app(settings_for(url), verifier=verifier)) as client:
        ready = client.get("/readyz")
    assert ready.status_code == 503
    assert ready.json()["checks"]["storage"] == {
        "status": "unavailable",
        "problem": "database_not_migrated_or_role_missing",
    }


# ------------------------------------------------------------------ outage and recovery


class _Proxy:
    """TCP forwarder that can be switched off (drops and refuses connections) and on again."""

    def __init__(self, host: str, port: int) -> None:
        self._target = (host, port)
        self._up = threading.Event()
        self._up.set()
        self._conns: list[socket.socket] = []
        self._lock = threading.Lock()
        self._server = socket.create_server(("127.0.0.1", 0))
        self.port = self._server.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self) -> None:
        while True:
            try:
                client, _ = self._server.accept()
            except OSError:
                return
            if not self._up.is_set():
                client.close()
                continue
            try:
                upstream = socket.create_connection(self._target)
            except OSError:
                client.close()
                continue
            with self._lock:
                self._conns += [client, upstream]
            for a, b in ((client, upstream), (upstream, client)):
                threading.Thread(target=self._pump, args=(a, b), daemon=True).start()

    @staticmethod
    def _pump(src: socket.socket, dst: socket.socket) -> None:
        try:
            while data := src.recv(65536):
                dst.sendall(data)
        except OSError:
            pass
        finally:
            for s in (src, dst):
                with contextlib.suppress(OSError):
                    s.close()

    def down(self) -> None:
        self._up.clear()
        with self._lock:
            for s in self._conns:
                try:
                    s.shutdown(socket.SHUT_RDWR)
                    s.close()
                except OSError:
                    pass
            self._conns.clear()

    def up(self) -> None:
        self._up.set()

    def close(self) -> None:
        self.down()
        self._server.close()


def _wait_for(client: TestClient, status_code: int, seconds: float = 30.0) -> int:
    deadline = time.monotonic() + seconds
    code = -1
    while time.monotonic() < deadline:
        code = client.get("/readyz").status_code
        if code == status_code:
            return code
        time.sleep(0.5)
    return code


def test_readiness_follows_database_outage_and_recovery(
    pg_api_url: str, verifier: JwksTokenVerifier, make_token: TokenFactory
) -> None:
    params = conninfo_to_dict(pg_api_url)
    proxy = _Proxy(str(params.get("host") or "127.0.0.1"), int(params.get("port") or 5432))
    url = make_conninfo(pg_api_url, host="127.0.0.1", port=str(proxy.port))
    try:
        with TestClient(create_app(settings_for(url), verifier=verifier)) as client:
            assert _wait_for(client, 200) == 200

            proxy.down()
            assert _wait_for(client, 503) == 503
            assert client.get("/healthz").status_code == 200
            outage = client.post(INGEST, json=fixture_batch(), headers=auth(make_token(USER_A)))
            assert outage.status_code == 503
            assert outage.json() == {"detail": "storage_unavailable", "stored": False}
            assert str(proxy.port) not in outage.text

            proxy.up()
            assert _wait_for(client, 200) == 200
            body = fixture_batch(fixture_reading(), batch_id=uuid.uuid4())
            assert client.post(INGEST, json=body, headers=auth(make_token(USER_A))).status_code == 201
    finally:
        proxy.close()
