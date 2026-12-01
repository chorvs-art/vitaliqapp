# VITALIQ backend (FastAPI)

The application backend for VITALIQ. So far it provides:

- an environment-configured FastAPI app with liveness, readiness and OpenAPI docs,
- cryptographic verification of Supabase user access tokens,
- a versioned, authenticated health-reading batch ingestion contract and policy (Task 06B-1),
- persistent PostgreSQL storage with database-level idempotency, forward migrations that
  reconcile the existing schema, and a least-privilege database role (Task 06B-2).

> **Real health ingestion is still disabled.** The mobile app's health upload stays switched off
> (`src/sync/health-sync-policy.ts`, `HEALTH_SYNC_ENABLED = false`) and is not connected to this
> API. No real database has been configured. Real readings must not be sent here until the
> product's informed-consent flow and upload policy are approved and migrations 0007/0008 have
> been reviewed and applied to the hosted project (see "What was and was not verified").

## Where it fits

Target pipeline (VITALIQ System Map, 27 Nov 2026):

```
Wearable sources -> FastAPI ingestion API -> PostgreSQL + pgvector -> server worker -> phone app
                    ^^^^^^^^^^^^^^^^^^^^^    ^^^^^^^^^^ ingestion + storage of raw readings only
```

The backend eventually owns ingestion and validation, daily aggregation, personal baselines,
deviation and multi-metric detection, findings and explanations, curated reference retrieval,
LLM integration with safety validation, and notification delivery. Supabase stays the managed
PostgreSQL and authentication provider; FastAPI is the application backend.

The mobile app's on-device engine (`src/health/intelligence/`) stays as the offline/reference
implementation. **The server algorithm is different and is not implemented yet**:

| | Mobile engine (today) | Server design (later task) |
|---|---|---|
| Baseline window | 21 days | 42 days |
| Statistics | median / MAD, \|modified z\| >= 3.5 | mean / standard deviation |
| Minimum history | 14 valid days | at least 14 days |
| Persistence | 2 same-direction days in a 3-day window | three days |
| Combined pattern | 2 or more metrics on the same date | three or more metrics |

(Mobile values from `src/health/intelligence/config.ts`.)

They are not equivalent and must not be treated as such.

## Layout

The backend lives inside the mobile repository (`chorvs-art/vitaliqapp`) but is independent of
it: its own Python environment and dependencies, nothing imported from or by the Expo app, and no
change to the root `package.json`, `package-lock.json` or `.gitignore`.

```
backend/
├── app/
│   ├── main.py                 # create_app() factory, error handlers, CORS
│   ├── core/config.py          # Settings (VITALIQ_* environment variables)
│   ├── core/security.py        # JWT verifiers (JWKS / HS256), Principal
│   ├── domain/readings.py      # metric units, provenance rules, stream key (copied from mobile)
│   ├── schemas/ingestion.py    # v1 wire contract (Pydantic v2)
│   ├── services/ingestion.py   # ingestion policy, owner stamping, idempotency hand-off
│   ├── repositories/readings.py# ReadingRepository protocol + contract
│   ├── repositories/postgres.py# PostgreSQL adapter, connection pool, readiness ping
│   └── api/                    # dependencies + thin route handlers
├── tests/                      # pytest suite, fakes and synthetic test-only fixtures
│   ├── postgres/               # integration tests (need VITALIQ_TEST_DATABASE_URL)
│   └── sql/supabase_shim.sql   # TEST-ONLY stand-ins for Supabase objects
├── pyproject.toml              # dependencies and tool configuration
├── requirements.lock           # exact versions of the whole dev environment
└── .env.example                # placeholders only
```

## Setup

Requires Python 3.12+ (developed on 3.14.5). All commands run from `backend/`.

With `uv` (if installed):

```sh
uv venv .venv
uv pip install -r requirements.lock -e . --no-deps
```

With the standard library `venv` and pip (what was used to build this):

```sh
python -m venv .venv
# Windows: .venv\Scripts\activate      macOS/Linux: source .venv/bin/activate
python -m pip install -r requirements.lock
python -m pip install -e . --no-deps
```

`pyproject.toml` declares the direct dependencies with compatible version ranges.
`requirements.lock` pins every installed package (runtime and dev, including transitive ones).
Regenerate it after changing dependencies:

```sh
python -m pip install -e ".[dev]"
python -m pip freeze --exclude-editable > requirements.lock
```

## Running

```sh
cp .env.example .env          # optional; edit placeholders. Never commit .env.
uvicorn app.main:create_app --factory --reload
```

Without `VITALIQ_DATABASE_URL` the app runs, `/readyz` says storage is `not_configured`, and
ingestion answers 503. To run with PostgreSQL see "Running with PostgreSQL" below.

- `GET /healthz` - liveness. Always 200 while the process runs; never touches the database.
- `GET /readyz` - readiness, 200 only when all of these hold, otherwise 503 with a short
  `problem` code per check:
  - auth settings are complete (configuration check; Supabase Auth is not contacted),
  - `VITALIQ_DATABASE_URL` is set and valid,
  - the database answers `select 1` and the ingestion role and table from 0007/0008 are usable.

  | `checks.storage.status` | `problem` | Meaning |
  |---|---|---|
  | `configured` | `null` | Database reachable and migrated. |
  | `not_configured` | e.g. `VITALIQ_DATABASE_URL is not set` | No (valid) database setting. |
  | `unavailable` | `database_unreachable` | No connection within the timeout. |
  | `unavailable` | `database_not_migrated_or_role_missing` | Connected, but 0007/0008 or the role grant is missing. |

  Hosts, ports, user names and connection strings are never included.
- `POST /v1/health/readings/batch` - ingestion (below).
- `GET /v1/me/export` - everything the server holds about the caller, as JSON (`vitaliq.account-export.v1`). Bearer token required; 429 `export_limit_reached` after 5 exports in 24 hours; runs as `vitaliq_export` (0018), so the API login also needs `grant vitaliq_export to vitaliq_api;`.
- `GET /v1/me/findings` - the caller's server findings (newest first, active before ended, at most 50) with the
  deterministic, safety-gated explanation, `alert` (true only for a multi-metric pattern; a single-metric
  finding is a note), `status`/`ended_on`, and `rules` (engine, rule version, provisional `band_z`, SD
  method), plus `last_run`. No AI is involved.
- `GET /v1/me/notifications` - the caller's notifications (newest first, at most 50) without delivery
  bookkeeping.
- `POST /v1/me/notifications/{id}/read` - 204, or 404 for an id that is not the caller's (indistinguishable
  from an unknown id).
- `GET /v1/me/consents`, `PUT /v1/me/consents/{provider}` (`{metrics, purpose_version}`), `DELETE /v1/me/consents/{provider}`
  - consent per source. The server accepts only its current purpose-text version
  (`app/domain/consent.py`, kept equal to the app's `consent-text.ts` by `tests/test_account_contract.py`) and
  metrics the source can supply; 409 `deletion_pending`, 410 `provider_retired`. Withdrawal applies to the next
  upload. Every change is audited.
- `GET /v1/me/deletion`, `POST /v1/me/deletion` (202), `DELETE /v1/me/deletion` - account deletion with the
  30-day grace period (sharing revoked and consent withdrawn at once; export stays available; cancel only
  within the grace period and does not restore consent).
- `GET /v1/me/devices`, `POST /v1/me/push-tokens` (`{token, platform}`), `POST /v1/me/push-tokens/remove`
  (`{token}`) - devices for notifications. The token is validated, goes only in a body, and is never returned
  or logged; registering moves it from any other account (the phone changed hands); removal only affects
  the caller. These run as `vitaliq_account` (0026): `grant vitaliq_account to vitaliq_api;`.
- `GET /v1/me/history?days=7|30|90&end=YYYY-MM-DD[&metric=...]` - the caller's per-stream daily values
  for the `days` local days ending on `end` (the phone's local date, at most one day from UTC today),
  oldest first, in the row shape the app's charts group (`series_id, stream_key, metric, basis, day,
  value, unit`); a day without a value has no row (a gap, never filled). At most 5000 rows
  (`truncated`). Column-level, owner-pinned SELECT on `daily_stream_metrics` (0025).
  These run as `vitaliq_results` (0024, 0025) with the owner pinned from the JWT, so the API login also
  needs `grant vitaliq_results to vitaliq_api;`. The response shapes are pinned by
  `tests/fixtures/results-contract.json`, which both the backend pipeline test and the app's tests check.
- `GET /docs`, `GET /openapi.json` - generated API documentation.

## Checks

```sh
python -m pytest
ruff check .
ruff format --check .
mypy
```

The tests generate their own signing keys, use a non-resolvable `.invalid` issuer and never
contact Supabase. Without `VITALIQ_TEST_DATABASE_URL` the PostgreSQL integration tests in
`tests/postgres/` are skipped (reported as skipped); everything else runs. See "Testing with a
disposable PostgreSQL".

## Configuration

All variables use the `VITALIQ_` prefix. Empty values count as unset. A `.env` file in the
working directory is read if present.

| Variable | Default | Meaning |
|---|---|---|
| `VITALIQ_ENVIRONMENT` | `development` | `development`, `test` or `production`. `test` is the only environment that accepts the reserved test-fixture origin. `production` forbids plain-HTTP issuers. |
| `VITALIQ_AUTH_MODE` | unset | `jwks` or `hs256`. Unset means every protected route returns 503. |
| `VITALIQ_SUPABASE_URL` | unset | `https://<project-ref>.supabase.co`. Issuer defaults to `<url>/auth/v1`, JWKS to `<url>/auth/v1/.well-known/jwks.json`. |
| `VITALIQ_AUTH_JWT_ISSUER` | derived | Override the expected `iss`. |
| `VITALIQ_AUTH_JWKS_URL` | derived | Override the JWKS location. |
| `VITALIQ_AUTH_JWT_AUDIENCE` | `authenticated` | Expected `aud`. |
| `VITALIQ_AUTH_ASYMMETRIC_ALGORITHMS` | `["ES256","RS256"]` | jwks mode only. Any other value fails startup. |
| `VITALIQ_AUTH_JWT_SECRET` | unset | hs256 mode only; server-only legacy JWT secret, at least 32 characters. Must be unset in jwks mode. |
| `VITALIQ_AUTH_CLOCK_SKEW_SECONDS` | `10` | Leeway for `exp`/`nbf`/`iat` (0-60). |
| `VITALIQ_AUTH_JWKS_CACHE_SECONDS` | `300` | How long fetched signing keys are cached. |
| `VITALIQ_CORS_ALLOW_ORIGINS` | `[]` | Exact browser origins (JSON list). Wildcards fail startup. The native app needs none, so no production origin is configured. |
| `VITALIQ_DATABASE_URL` | unset | Server-side libpq URI or key=value string for the API's login role. Unset or invalid: ingestion 503. In `production`, a non-local host must use `sslmode=require`, `verify-ca` or `verify-full`. Stored as a secret; never logged or returned. |
| `VITALIQ_DATABASE_POOL_MAX_SIZE` | `5` | Maximum pooled connections (1-50). |
| `VITALIQ_DATABASE_CONNECT_TIMEOUT_SECONDS` | `5` | Connect timeout and pool-borrow timeout (1-30). |
| `VITALIQ_TEST_DATABASE_URL` | unset | Tests only, read from the shell environment (not `.env`). Never read by the app. |

Missing or incomplete auth or database settings do not stop startup; they make `/readyz` report the problem and
make protected routes fail closed. Unsafe values (wildcard CORS, a symmetric algorithm in the
asymmetric list) fail startup.

## Authentication

Clients send the user's Supabase access token as `Authorization: Bearer <access_token>`.

Verification (`app/core/security.py`):

1. The JOSE header is read only to choose a key and algorithm. No claim is trusted before the
   signature is verified, and there is no unverified fallback.
2. **jwks mode** (Supabase asymmetric signing keys): `alg` must be in the configured asymmetric
   list; `kid` must be present and found in the project JWKS (fetched over HTTPS by PyJWT's
   `PyJWKClient`, cached); the token's `alg` must equal the key's own algorithm. HS256 and `none`
   are refused, which blocks key-confusion attacks.
3. **hs256 mode** (Supabase legacy secret): only `HS256` is accepted, keyed by the server-only
   secret.
4. Signature, `iss`, `aud`, `exp`, `iat` and (when present) `nbf` are verified; `exp`, `iat`,
   `iss`, `aud`, `sub` are required.
5. `role` must be `authenticated`, `is_anonymous` must not be `true`, and `sub` must be a UUID.
   The verified `sub` is the only source of the user id.

Consequences: Supabase publishable keys (not JWTs), legacy anon keys (`role=anon`, no user `sub`)
and service-role keys (`role=service_role`) are never accepted as user tokens. An unreachable JWKS
endpoint gives 503, not an unverified pass. Rejection reasons are logged as short codes; tokens are
never logged or returned. Anonymous-sign-in sessions are refused as a fail-safe default; allowing
them would be a product decision.

## Ingestion contract v1

`POST /v1/health/readings/batch` with a bearer token.

```json
{
  "schema_version": "vitaliq.health-readings.v1",
  "batch_id": "6f1c1f2e-3a7b-4c1e-9d0a-2b9f7c4e5a10",
  "readings": [
    {
      "metric": "restingHeartRate",
      "value": 61.0,
      "unit": "bpm",
      "start": "2026-11-20T06:30:00Z",
      "end": "2026-11-20T06:30:00Z",
      "zone_offset_seconds": 28800,
      "source": "health_connect",
      "origin": "com.example.wearable.app",
      "device": { "type": 1, "manufacturer": "ExampleCo", "model": "Example Watch" },
      "recording_method": 2,
      "provenance": "wearable",
      "external_id": null,
      "detail": null
    }
  ]
}
```

(Illustrative values only.)

### Responses

| Status | Body | Meaning |
|---|---|---|
| 201 | `{"status": "stored", "batch_id", "stored_count", "schema_version"}` | The batch and its readings are committed. `stored_count` is the number of readings in the batch, all of which are now stored (a reading already stored by an earlier batch is not written twice). |
| 200 | `{"status": "already_stored", ...}` | Same owner re-sent the same batch; nothing new written. |
| 401 | `{"detail": "missing_bearer_token" \| "invalid_token"}` | No valid user token. |
| 403 | `{"detail": "consent_required", "stored": false}` | No active consent (migration 0017) for a source in the batch. Checked in the write transaction; nothing stored. |
| 409 | `{"detail": "batch_id_reused_with_different_content"}` | Same owner, same `batch_id`, different content. |
| 422 | `{"detail": [{loc, msg, type}]}` | Structural validation failed. Input values are not echoed back. |
| 422 | `{"detail": "readings_rejected", "rejections": [{index, reason}]}` | Policy rejection; the whole batch is refused. |
| 503 | `{"detail": "authentication_not_configured" \| "authentication_unavailable"}` | Auth cannot be verified. |
| 503 | `{"detail": "storage_not_configured", "stored": false}` | No (valid) `VITALIQ_DATABASE_URL`. |
| 503 | `{"detail": "storage_unavailable", "stored": false}` | Database unreachable or the write failed; the transaction was rolled back. Safe to retry with the same `batch_id`. |

### Rules

Structural (schema):

- No `user_id` or any other unknown field, at batch, reading, device or detail level.
- `schema_version` must be exactly `vitaliq.health-readings.v1`; `batch_id` must be a UUID.
- 1 to **500** readings per batch. This bounds request size (well under 1 MB) and per-request work;
  it is not a health rule. Larger uploads are split into several batches.
- `metric` is one of the seven mobile `HealthMetricKey` values; `unit` must equal that metric's
  canonical mobile unit exactly. Nothing is converted.
- `value` is a finite JSON number or `null` (missing stays missing, never 0). `NaN`/`Infinity`,
  strings and booleans are rejected.
- `start`/`end` are ISO 8601 strings with an explicit offset (`Z` or `±hh:mm`). Naive timestamps,
  dates and epoch numbers are rejected. `end >= start`.
- `detail` fields are only allowed on the metric that produces them. Skin temperature must declare
  `representation: "delta"` (change from device baseline, never an absolute temperature). Heart-rate
  series records have `value: null`. Steps and sleep durations cannot be negative.

Policy (service), applied in the same order as mobile `provenanceFor`:

| Reason | Rule |
|---|---|
| `synthetic_provenance` | `provenance` is `synthetic`. |
| `synthetic_origin` | Origin is a known test-data app (`androidx.health.connect.client.devtool` or contains `toolbox`), whatever the label. |
| `test_fixture_origin` | Origin starts with `test-fixture.vitaliq.` outside `VITALIQ_ENVIRONMENT=test`. |
| `manual_entry` | `provenance` is `manual` or `recording_method` is 3. |
| `unsupported_wearable_claim` | `wearable` claimed without a wearable device type (1, 4, 6, 7) and an active/automatic recording method (1, 2). Refused, never downgraded. |
| `phone_source_not_steps` | `phone` claimed on any metric but `steps`. The phone's own sensor is a steps-only source. |
| `unsupported_phone_claim` | `phone` claimed with no origin, a wearable device type, or an origin that is neither `android` (legacy built-in steps) nor a Health Connect phone SPN (`com.android.healthconnect.phone.j` + 32 hex digits). Refused, never downgraded. |
| `future_timestamp` | `end` more than 5 minutes past the server clock (clock-drift allowance). |
| `duplicate_reading` | Two readings in one batch with the same stream key, start and end. |

`unknown` provenance is accepted and stored as `unknown`; it is never relabelled.

`phone` is steps counted by the phone's own step sensor through Health Connect's built-in step
tracking. The app sets it only after an exact match between the record's DataOrigin and either the
legacy `android` origin or the synthetic package name the system reports for this device
(`HealthConnectManager.getCurrentDeviceDataSource()`, local module `modules/vitaliq-device-source`).
The SPN is device-specific and is never hard-coded or matched by pattern on the phone; when the
system cannot report it, SPN-origin steps stay `unknown`. The server cannot see the device, so it
only checks the claim's shape (steps, no wearable device type, a possible phone origin). `phone`
is never `wearable`, keeps its own stream (provenance and origin are in the stream key), and is
dropped by the engine for any metric but steps. No physiological
plausibility thresholds are applied at ingestion: the mobile `plausibleRange` values belong to the
mobile engine, and server-side quality assessment is part of the later processing work.

### Stream identity

The service derives `stream_key` for every reading:

```
<metric>|<source>|<provenance>|<origin or no-origin>|<device type/manufacturer/model or no-device>|<skin location or ->
```

This uses the same components as the mobile stream key in
`src/health/intelligence/daily.ts` (provenance, origin package, device, skin-temperature location),
plus the provider. Mobile keys by measurement basis; at the raw-reading level the metric is used,
because sleep only splits into `sleep_session_min` / `sleep_asleep_min` during daily aggregation
and every other metric maps to one basis. Readings with different stream keys are never merged.

### Mapping from the mobile `NormalizedReading`

Source of truth: `src/health/health-data.types.ts` and `src/health/normalize.ts`.

| Mobile field | Contract field | Notes |
|---|---|---|
| `metric` | `metric` | Same seven keys, same spelling. |
| `value` | `value` | Null stays null. |
| `unit` | `unit` | Must equal `HEALTH_METRIC_INFO[metric].unit`. |
| `start`, `end` | `start`, `end` | ISO instants with offset. |
| `zoneOffsetSeconds` | `zone_offset_seconds` | ±18 h. |
| `origin` | `origin` | Health Connect `dataOrigin` package. |
| `device.type/manufacturer/model` | `device.type/manufacturer/model` | `typeLabel` is display-only, not sent. |
| `recordingMethod` | `recording_method` | `recordingMethodLabel` is display-only, not sent. |
| `provenance` | `provenance` | Same vocabulary. |
| `detail.representation/baselineCelsius/location` | `detail.representation/baseline_celsius/measurement_location` | Skin temperature. |
| `detail.method` | `detail.method` | HRV (`RMSSD`). |
| `detail.samples/lastSampleBpm` | `detail.sample_count/last_sample_bpm` | Heart-rate series. |
| `detail.stagesPresent/stageCount/asleepMinutes` | `detail.stages_present/stage_count/asleep_minutes` | Sleep. |
| (none) | `source` | Always `health_connect` today. |
| (none) | `external_id` | Optional, see gaps. |

### Known gaps (documented, mobile types unchanged)

1. **No record id.** `NormalizedReading` does not keep Health Connect `metadata.id`, so
   `external_id` cannot be filled yet. Note that one skin-temperature record yields several
   readings, so a record id is not unique per reading. Consequence for storage: two genuinely
   separate observations with the same stream, times, value and detail have the same fingerprint
   and are stored once.
2. **No intraday heart-rate samples.** Mobile keeps only a sample count and the last sample, so the
   server cannot store the series the system map's volume estimate assumes.
3. **Daily steps aggregate is not ingestible.** Mobile daily steps come from a Health Connect
   aggregate across apps (`provenance: "aggregate"`), which would merge sources. Raw step records
   (with origin and device) are accepted instead.
4. **No measurement quality from the phone.** The mobile model has no quality field. Rows written
   by the API get `quality = 'unassessed'` (added by 0007); later processing assigns the real value.
5. **Provider.** Only `health_connect` exists. Adding a provider is a contract change.

## Database

### Architecture

```
POST /v1/health/readings/batch
  -> verify JWT (sub = owner)            app/core/security.py
  -> validate contract + policy          app/schemas, app/services
  -> PostgresReadingRepository           app/repositories/postgres.py
       one transaction, as role vitaliq_ingest, owner pinned:
         insert ingest_batches (user_id, batch_id, content_sha256, ...) on conflict do nothing
         -> already there: compare hash -> replayed (200) | conflict (409)
         -> new: insert readings (sorted by fingerprint) on conflict do nothing
       commit
```

The adapter uses psycopg 3 with a synchronous `psycopg_pool.ConnectionPool`, called from a worker
thread (`asyncio.to_thread`). psycopg's async mode cannot run on the Proactor event loop that
uvicorn and the test client use on Windows; the thread-pool design behaves the same everywhere. No
ORM is used. The pool:

- is opened in the FastAPI lifespan without waiting, so the app starts (and `/healthz` answers)
  while PostgreSQL is down, and recovers by itself when it comes back;
- checks each connection before lending it out, so connections broken by a restart are replaced;
- disables server-side prepared statements (`prepare_threshold=None`), which break behind
  transaction-mode poolers such as Supabase Supavisor.

`create_app()` builds the adapter from `VITALIQ_DATABASE_URL`. Tests still inject fakes:
`create_app(settings, repository=fake)` never touches a database.

### Migrations

Applied in filename order, after the existing ones:

| File | Status | Purpose |
|---|---|---|
| `supabase/migrations/0001_core.sql` ... `0006_grants.sql` | existing, **unchanged** | Accounts, health tables, sharing, notifications, retention, grants. |
| `supabase/migrations/0007_ingestion_reconcile.sql` | **new** | Reconciles `readings` with the contract (below). |
| `supabase/migrations/0008_ingestion_role.sql` | **new** | `vitaliq_ingest` role, grants and RLS policies for the API. |
| `supabase/migrations/0009_readings_partition_security.sql` | **new** | RLS on and client privileges off for every `readings` partition, now and in future. |
| `supabase/migrations/0010_readings_client_access.sql` | **new** | Revokes all client privileges on the `readings` parent. |
| `supabase/migrations/0011_readings_index_verification.sql` | **new** | Detects and removes any remaining stream-merging unique key; verifies the fingerprint index. |
| `supabase/migrations/0012_least_privilege_defaults.sql` | **new** | Removes structural client privileges that the hosted default ACLs grant (PostgreSQL 17+). |
| `supabase/migrations/0013_invitation_rpc_corrections.sql` | **new** | Fixes `issue_invite`/`redeem_invite`, makes failed redemptions count, cryptographic invite codes. |

The new files are forward-only and contain no `DROP TABLE`, `DELETE`, `UPDATE` or `TRUNCATE`.
They live with the other migrations because splitting the schema history across two folders
would be worse. Like the existing files they contain no `begin/commit`: the Supabase CLI and
`psql -1` wrap each file in a transaction. 0009-0013 are safe to re-apply.

**`supabase/run-all.sql` is deprecated** and now contains only a comment explaining why. It was a
hand-made concatenation of 0001-0006 that (a) cannot produce the current schema, (b) aborts on a
project that already has the tables, and (c) in its retention part reinstalls the original 0005
`downsample_old_readings()` and reschedules it, which would silently undo 0007 and resume merging
streams and deleting raw readings. Nothing in the repository ran it. The individual migration
files are the only supported path; the old text remains in git history only.

### Old schema conflicts and how 0007-0011 address them

Verified in the actual files before changing anything:

| Problem in 0001-0006 | Effect | Forward fix |
|---|---|---|
| `readings_dedup_idx` unique on `(user_id, metric, source, measured_at)` (0002) | Two devices, apps or skin locations recording the same metric at the same instant collide: one is dropped or the insert fails. | Replaced by `readings_fingerprint_uidx (user_id, fingerprint, measured_at)`. The old index is dropped; dropping an index loses no data. |
| No origin, device type/manufacturer/model, recording method, zone offset, location, detail, stream key on `readings` | The contract's stream identity cannot be stored. | NULLable columns added. Existing rows keep NULLs; nothing is back-filled or guessed. |
| No batch record | Idempotency would only exist in memory. | `ingest_batches`, primary key `(user_id, batch_id)`, content SHA-256, reading count. |
| `quality` has no "not assessed" value | API rows would have to claim `ok`. | Allowed set extended with `unassessed`. The old CHECK is found by its definition; the migration stops if it does not find exactly one. |
| `downsample_old_readings()` (0005) averages every metric per `(user, metric, source, hour)` and then deletes the originals; its `ON CONFLICT` names `readings_dedup_idx` | Merges devices and streams, averages sleep sessions, destroys raw data; would also fail once the index is gone. | Replaced with a function that changes nothing and returns 0 (cron keeps calling it). See "Retention" below. |
| RLS assumes the phone writes as `authenticated` | No safe identity for a server writer. | 0008: dedicated `vitaliq_ingest` role with owner-pinned policies. Existing policies unchanged. |

New constraints and indexes on `readings`:

- `readings_ingest_complete` (CHECK): a row with `ingest_schema` set must have `stream_key`, a
  32-byte `fingerprint`, `batch_id`, `detail`, provenance `wearable` or `unknown`, and quality
  `unassessed`. Rows without `ingest_schema` (legacy) are unaffected.
- `readings_batch_fk`: `(user_id, batch_id)` references `ingest_batches`, so a reading's batch
  always belongs to the same user (`on delete cascade`).
- `readings_fingerprint_uidx` (unique), `readings_user_stream_idx`, `readings_user_batch_idx`.

On `ingest_batches`: hex SHA-256 CHECK, `reading_count` between 1 and 500, RLS enabled, all
privileges revoked from `anon` and `authenticated`.

Can existing data violate the new constraints? No: every new column is NULL on existing rows, the
new CHECK only applies when `ingest_schema` is set, NULL fingerprints never collide, and the quality
set only grows. The integration tests write legacy-shaped rows between 0006 and 0007 and verify
they survive unchanged.

Other things that depended on the old index:

- **Mobile `src/sync/push.ts`** upserts with `onConflict: 'user_id,metric,source,measured_at'`. It
  is disabled by Task 06A and superseded by this API. Against the new schema it would fail with
  `42P10` instead of merging streams. Mobile code was not changed.
- **Mobile `src/lib/database.types.ts`** does not know the new columns, `ingest_batches` or the
  `unassessed` quality value. It was not changed; regenerate it when the mobile app next reads
  these tables.

### Reading identity and stream preservation

- `stream_key` is derived on the server (see "Stream identity" above) and stored per row.
- `fingerprint` = SHA-256 over a canonical JSON of fingerprint version, stream key, metric, unit,
  value, start and end (normalised to UTC), zone offset, recording method, external id and detail
  (`app/domain/readings.py`, `reading_fingerprint`). The service computes it from validated
  data; clients cannot send one. The owner is not part of it; the unique index is per user.
- Because the stream key is inside the fingerprint, readings from different devices, apps,
  provenance or skin locations never collide, whatever their values and times.
- The same instant written with different UTC offsets is the same reading; `-0.0` equals `0.0`.
- A reading already stored (same user + fingerprint) is not written again when a later batch
  repeats it; it keeps its original `batch_id`. A changed value is a new fingerprint and a new row
  (a measurement is a fact; corrections arrive as new rows, as 0002 intended).
- Limitation: without a Health Connect record id, identical observations from one stream are
  indistinguishable (Known gap 1).
- Rows are dated by `measured_at = end` and keep `started_at = start`, as in 0002.

### Batch idempotency

Enforced by the database, not by memory or locks:

| Case | Result |
|---|---|
| New `(user, batch_id)` | Batch row and every reading inserted in one transaction. 201. |
| Same user, same `batch_id`, same content hash | Nothing written. 200 `already_stored` with the original count. |
| Same user, same `batch_id`, different content | Nothing written. 409. |
| Different user, same `batch_id` | Independent batch. 201. |
| Any error during the insert | Whole transaction rolled back: no batch row, no readings. 503. The same `batch_id` can be retried. |
| Concurrent requests with the same key | The second waits on the primary key until the first commits, then sees it: exactly one `created`, the rest `replayed` or `conflict`. |
| Concurrent batches sharing readings | Readings are inserted in fingerprint order, so overlapping batches lock rows in the same order and cannot deadlock. |

### Security and ownership

- The owner is the verified JWT `sub`. The request has no owner field (unknown fields are
  rejected), and the adapter writes `batch.owner_id`, which only the service sets.
- Every transaction runs `set local role vitaliq_ingest` and pins `vitaliq.owner_id` with
  `set_config(..., true)`. Both are transaction-local, so nothing leaks to the next user of a
  pooled connection.
- `vitaliq_ingest` (NOLOGIN, NOBYPASSRLS) can only `SELECT` and `INSERT` on `readings` and
  `ingest_batches`. Its RLS policies allow only rows whose `user_id` equals the pinned owner; with
  no owner pinned it sees and writes nothing. It cannot `UPDATE` or `DELETE`, and has no access to
  profiles, sharing, findings or any other table.
- **Trust boundary.** These policies protect against adapter bugs, not against a compromised API
  process, which could pin any owner. The API's JWT verification remains the authority on
  identity. Because each transaction switches to `vitaliq_ingest`, RLS applies even if an operator
  connects with a more privileged login, but such a login could bypass all of this outside the
  adapter. That is why a dedicated low-privilege login is required (below). A Supabase `postgres`
  or service-role connection must not be used.
- `ingest_batches` is not reachable by the mobile client: RLS on, no policy for `anon` or
  `authenticated`, privileges revoked.
- **No direct client access to raw readings (0010).** 0006 had granted `authenticated` `SELECT`,
  `INSERT` and `DELETE` on `readings` for the phone's direct upload. That upload is disabled
  (Task 06A), no mobile code reads or deletes `readings` (charts and sharing use
  `daily_metrics`), and while the grant existed any signed-in client could write raw readings
  through the Supabase Data API, skipping every API rule. 0010 revokes all privileges on the parent
  from `PUBLIC`, `anon` and `authenticated`. The 0002 owner policies stay in place (they grant
  nothing without a privilege). The FastAPI ingestion API is now the only way readings get in.
  If the disabled `push.ts` path were ever switched back on it would fail with `42501`.
- Existing RLS policies were not changed or loosened.

### Partition security

`readings` is partitioned by month; each partition (`readings_2026_11`, ...) is an ordinary table
in `public`, and the Supabase Data API exposes every table in `public` by name. PostgreSQL treats
the two access paths differently:

| Access path | Privileges checked | RLS applied |
|---|---|---|
| Through the parent: `select ... from public.readings` | the parent's | the parent's policies |
| Naming a partition: `public.readings_2026_11`, `/rest/v1/readings_2026_11` | the partition's | the partition's own RLS, if enabled |

0002 enabled RLS on the parent only, and a project with Supabase's standard default privileges
gives `anon` and `authenticated` full rights on every table the migrating role creates, including
partitions; 0006 only revoked `anon`. In that (unverified) case every user's raw readings were
readable and writable through the partition names. 0009 closes this whatever the hosted defaults
are:

- Every existing partition gets RLS enabled with **no policies**, so any role subject to RLS sees
  and writes nothing through a partition (fail closed even if a privilege is granted later by
  mistake; a test grants one and still gets zero rows), and loses every privilege for `PUBLIC`,
  `anon`, `authenticated` and `vitaliq_ingest`. Partitions are found by catalog, not by name.
- `ensure_readings_partition()` (used by the 0005 maintenance job) applies the same protection in
  the same transaction that creates a partition, and re-applies it on every call, so it also
  repairs a partition created the old way. Naming and monthly bounds are unchanged; the partition
  is still owned by the function's owner. It now refuses a same-named table that is not a
  partition instead of silently skipping it. Explicit revokes after creation are enough: default
  privileges are only applied at creation time, and nothing is visible to other sessions before
  the transaction commits. Global default privileges were not changed.
- The helper `private.secure_readings_partition()` and `ensure_readings_partition()` are not
  executable by `PUBLIC`, `anon`, `authenticated` or `vitaliq_ingest`.
- RLS is not `FORCE`d, so the table owner (migrations, cron maintenance, `SECURITY DEFINER`
  functions, foreign-key cascades on account purge) is unaffected.
- `vitaliq_ingest` has no privilege on any partition; the API only uses the parent, where its
  owner-pinned policies apply. `service_role` is left as Supabase configures it (it bypasses RLS
  and is a server-only key that VITALIQ does not use for readings).

### Old index detection (0011)

0007 drops the old key by name (`drop index if exists public.readings_dedup_idx`). If a hosted
project carries the same key under another name, or as a `UNIQUE` constraint, that succeeds and
the key keeps merging streams. 0007 may already be applied somewhere, so it was not edited; 0011
inspects the catalog instead:

- Any unique index on `readings` or a partition whose plain key columns all come from
  `(user_id, metric, source, measured_at)` is a stream-merging key, whatever its name.
- If it has exactly those four columns (any order), no predicate, no expression and backs no
  constraint, it is dropped (partition-level copies too, unless attached to a parent index that is
  dropped anyway). Dropping an index loses no data.
- A constraint-backed, partial, expression or fewer-column key raises an error and nothing is
  changed: those need a human decision (a constraint may be referenced by foreign keys).
- Finally it requires exactly one valid, non-partial unique index on `readings` with key
  `(user_id, fingerprint, measured_at)` in that order (the API's `ON CONFLICT` target) and fails
  otherwise.
- No service-role key is used, stored or needed. Nothing database-related is added to the Expo
  app.
- Logs and responses carry only SQLSTATE codes and short problem codes, never SQL values, row data,
  server error text or the connection string. The `psycopg.pool` logger can name the host it
  failed to reach; it never includes the password.
- An owner with no `profiles` row (foreign key) gets 503 `storage_unavailable`; Supabase's
  `handle_new_user` trigger normally makes that impossible.

### Least-privilege defaults (0012)

Verified on the hosted project (read-only query Q18, PostgreSQL 17.12): migrations run as
`postgres`, and the default ACLs for objects `postgres` creates in `public` are

| Object | Default ACL |
|---|---|
| tables | `{postgres=arwdDxtm/postgres,anon=Dxtm/postgres,authenticated=Dxtm/postgres,service_role=Dxtm/postgres}` |
| sequences | `{postgres=rwU/postgres,anon=rwU/postgres,authenticated=rwU/postgres,service_role=rwU/postgres}` |
| functions | `{postgres=X/postgres}` |

So every VITALIQ table gave `anon`, `authenticated` and `service_role` TRUNCATE, REFERENCES,
TRIGGER and MAINTAIN (TRUNCATE is not subject to RLS), and both sequences gave them SELECT,
UPDATE and USAGE. These defaults never include SELECT/INSERT/UPDATE/DELETE: client CRUD comes only
from 0006's explicit grants. `supabase_admin` has broader defaults, but they apply only to objects
`supabase_admin` creates, never to these migrations; they and every other schema's defaults are
left alone.

0012 (requires PostgreSQL 17, must run as `postgres`, fails clearly otherwise):

- revokes those table and sequence privileges from `anon`, `authenticated`, `service_role` in the
  `postgres`/`public` default ACL, for future objects;
- revokes them from the 18 VITALIQ tables (named explicitly), every `readings` partition and the
  two sequences;
- touches no CRUD grant, policy, function, `PUBLIC` privilege or other creator/schema.

Sequences: `audit_log_id_seq` and `invite_attempts_id_seq` are only advanced by INSERTs inside
`SECURITY DEFINER` functions owned by `postgres`, so clients need no sequence privilege; the RPC
tests confirm those inserts still work.

Resulting privileges (hosted profile, checked with `has_table_privilege` and
`has_function_privilege`, so `PUBLIC` and role memberships are included; `postgres` owns
everything):

| Table | anon | authenticated | service_role | vitaliq_ingest | PUBLIC | RLS / policies |
|---|---|---|---|---|---|---|
| profiles | - | S,U | - | - | - | on / 2 |
| preferences | - | S,I,U | - | - | - | on / 3 |
| connections | - | S,I,U,D | - | - | - | on / 4 |
| subscriptions | - | S | - | - | - | on / 1 |
| readings (parent) | - | - | - | S,I | - | on / 5 |
| readings partitions | - | - | - | - | - | on / 0 |
| daily_metrics, baselines, findings | - | S,I,U | - | - | - | on / 3 |
| explanations | - | S,I | - | - | - | on / 2 |
| kb_chunks, invites, audit_log, deletion_requests | - | S | - | - | - | on / 1 |
| shares, notifications | - | S,U | - | - | - | on / 2 |
| push_tokens | - | S,I,U,D | - | - | - | on / 4 |
| invite_attempts | - | - | - | - | - | on / 0 |
| ingest_batches | - | - | - | S,I | - | on / 2 |
| both sequences | - | - | - | - | - | - |

A privilege only lets a statement start; the RLS policy then decides which rows it touches. Both
must allow an operation.

Functions: `authenticated` can execute exactly the eight RPCs the app calls (`issue_invite`,
`redeem_invite`, `revoke_invite`, `get_shared_daily_metrics`, `revoke_share`,
`request_account_deletion`, `cancel_account_deletion`, `enqueue_notification`); `vitaliq_ingest`
can execute `ingest_owner_id`; `anon` can execute nothing except the two trigger functions
(`touch_updated_at`, `handle_new_user`), which PostgreSQL refuses to call outside a trigger.

**PUBLIC EXECUTE on new functions is not removed.** Per PostgreSQL, per-schema default privileges
are added to the global ones and cannot revoke them. With no global entry, the built-in default
`{=X/postgres,postgres=X/postgres}` applies, so the `{postgres=X/postgres}` public entry does not
stop PUBLIC (and therefore `anon`) from executing a newly created function; a test demonstrates
it. Removing it needs a global `alter default privileges for role postgres revoke execute on
functions from public`, which would also affect every other schema `postgres` creates functions
in, including extension installs. That is a separate decision. Until then every new function
must revoke PUBLIC explicitly, as all VITALIQ functions do. Whether the hosted project has a global
entry for `postgres` was not reported and should be checked.

### Invitation RPC corrections (0013)

Exercising the real RPCs as `authenticated` (Task 06B-3C) showed that family-sharing invites
could not work on any PostgreSQL version. 0013 replaces three functions from 0003; 0003 itself is
unchanged and no row is deleted.

**Root causes**

1. `issue_invite()` failed on every call with `column reference "expires_at" is ambiguous`. Its
   `RETURNS TABLE (code text, expires_at timestamptz)` creates OUT parameters `code` and
   `expires_at`; the live-invite count query named `expires_at` unqualified, which could be that
   OUT parameter or `invites.expires_at`, and PL/pgSQL refuses to guess.
2. `redeem_invite()` failed for every valid code with `column reference "owner_id" is ambiguous`.
   `RETURNS TABLE (owner_id uuid, metrics ...)` creates OUT parameters `owner_id` and `metrics`,
   and the share upsert's `on conflict (owner_id, viewer_id)` named the columns unqualified.
3. Failed redemptions were never counted. The function inserted the failed attempt and then
   raised an exception. One PostgREST RPC call is one transaction, and an uncaught exception
   rolls the whole transaction back, including that insert. The 10-failures limit never saw a
   failure.

**Fix**

- Every table reference uses an alias and locals are prefixed `v_`/`c_`. No `#variable_conflict`
  directive is used. The share upsert updates the live share and inserts only if none exists
  (handling a concurrent insert explicitly) instead of `ON CONFLICT`.
- Expected redemption failures **return** instead of raising, so the transaction commits and the
  failed-attempt row persists. Unauthenticated calls and unexpected errors still raise, which
  rolls back everything: no attempt row, no half-redeemed invite (tested by forcing the share
  insert to fail).
- `generate_invite_code()` used `random()`, which is not a cryptographic generator. It now takes
  5 bytes from pgcrypto's `extensions.gen_random_bytes()` (installed in `extensions` on the
  hosted project) and maps each 5-bit group onto the same 32-symbol alphabet. The format is
  unchanged (8 characters, no 0/O/1/I) and there is no modulo bias. Existing codes still redeem.
  0013 refuses to run if that function is missing.

**RPC contract change (`redeem_invite`)**

| | Before | After 0013 |
|---|---|---|
| Result | `TABLE(owner_id uuid, metrics metric_key[])` | `TABLE(status text, owner_id uuid, metrics metric_key[])` |
| Success | one row, owner and metrics | `status = 'redeemed'`, owner and metrics |
| Unknown/expired/revoked/used/own code | exception `that code is not valid` | `status = 'invalid'`, owner and metrics NULL, attempt recorded |
| Too many failures | exception `too many attempts, try again later` | `status = 'rate_limited'`, nothing looked up or recorded |
| Not signed in, unexpected error | exception | exception (unchanged) |

Changing a result type needs `DROP FUNCTION` + `CREATE`. Nothing in the schema depends on the
function, and its grants are re-stated explicitly afterwards, because a new function is
executable by PUBLIC by default (see 0012). Every invalid reason gives the same answer, as
before, so codes cannot be probed. `issue_invite()` keeps its signature and result.

The only app change is in `src/sync/sharing.ts` (`redeemInvite`) and its type in
`src/lib/database.types.ts`: `'rate_limited'` now shows "Too many attempts. Try again in 15
minutes." and anything but `'redeemed'` shows "That code is not valid.". The screen
(`invite-sheet.tsx`) is unchanged. Older builds still treat the NULL `owner_id` of a failure as
"That code is not valid.", so they keep working.

**Rate limit (scope unchanged from 0003)**

- Identifier: the redeeming user (`invite_attempts.actor_id`); not per code or per owner.
- Threshold: 10 failed attempts in a rolling 15-minute window (`at > now() - 15 minutes`). With
  10 recorded, the next call returns `rate_limited`, even for a valid code. Refusals are not
  recorded, so they do not extend the lockout. Older attempts stay in the table but no longer
  count.
- `invite_attempts.attempted` now stores `sha256:<hex>` of the normalised code instead of the
  raw code. Rows from before 0013 are left as they were; nothing reads the column.

**Concurrency**

- Each redemption takes `pg_advisory_xact_lock` on the redeeming user before counting, and keeps
  it until its transaction ends. Concurrent calls by one user therefore count and record one at
  a time: 20 simultaneous invalid attempts give exactly 10 `invalid` and 10 `rate_limited`.
- The invite row is read `FOR UPDATE`, so a code is redeemed at most once. Concurrent
  redemptions by one user or by four different users produce exactly one `redeemed` and one
  share. No deadlocks were observed.
- `issue_invite()` takes a per-owner advisory lock as well, so two concurrent calls cannot both
  pass the existing 10-live-codes cap.
- Mutation checks: with the advisory lock removed, the threshold test fails; with `FOR UPDATE`
  also removed, both double-redemption tests fail.

### Supabase CLI (local configuration only)

**Status: configured locally, not linked, nothing applied.** No hosted project has been linked or
migrated, and no local Supabase stack has been started.

- **Version:** Supabase CLI `3.4.0` (npm `latest` at the time, published 2026-11-24), installed as
  an exact-version `devDependency` of the `vitaliqapp` npm project (`package.json`,
  `package-lock.json`). It is a developer tool only: it is not part of the Expo bundle and adds no
  runtime dependency. Run it from `vitaliqapp/` with `npx supabase <command>`; never install it
  globally.
- **Telemetry:** the CLI sends anonymous usage events (PostHog) and records consent in
  `~/.supabase/telemetry.json`, which defaults to enabled. To opt out, run
  `npx supabase telemetry disable` once, or set `DO_NOT_TRACK=1` /
  `SUPABASE_TELEMETRY_DISABLED=1` in the shell.
- **Configuration:** `supabase/config.jsonc`, the JSONC format that CLI 3.4.0 creates with
  `supabase init` (there is no `config.toml`; never keep both). It is the CLI's default, with two
  points that matter here:
  - `db.major_version` is `17`, matching the hosted server (PostgreSQL 17.12). The CLI uses it for
    the local database image, so local runs match the hosted major version.
  - `db.seed.enabled` is `false`: there is no `seed.sql`, and test data must never be seeded by
    default.

  It contains no credentials: the few secret-shaped settings are `env(...)` references or are
  commented out, and `project_id` is only a local container-name prefix, not a hosted project
  ref. `supabase/.gitignore` (also from `init`) keeps `.temp/` (CLI cache and, after a future
  `link`, the linked project ref), `.branches/` and local env files out of git; the root
  `.gitignore` already ignores every `.env`.
- **Validate:** `npx supabase config validate` (local only, no network, no database). Result:
  valid, 0 errors, 0 warnings; 7 values are deferred `env()` references (not resolved here).
- **Migrations:** the CLI discovers `supabase/migrations/*.sql` matching `^([0-9]+)_(.*)\.sql$`
  (checked in the 3.4.0 binary) and records the numeric prefix as the version in
  `supabase_migrations.schema_migrations`. All 13 files (`0001`-`0013`) match, are contiguous,
  have no duplicate versions, and sort the same lexically and numerically. New files made with
  `npx supabase migration new <name>` get 14-digit timestamp versions, which sort after `0013`.
  `supabase/run-all.sql` is outside the migrations directory, is never picked up, and is
  comment-only. Do not rename the existing files: their versions are what history will record.
  This checks file naming only. No migration has been executed by the CLI, because
  `migration list`, `db push` and `db reset` all need a database.
- **Why no local stack:** `supabase start` and `db reset` need Docker, which is not running here.
  The migrations are tested with the disposable-PostgreSQL harness described below instead.

#### Before the first push: required staging setup

The hosted project inspected so far is the intended VITALIQ project, **not** a confirmed staging
environment. Nothing may be pushed until all of the following are true:

1. An isolated staging target exists (a separate Supabase project or a preview branch) whose
   identity is confirmed, and it is PostgreSQL 17.
2. `pg_cron` is enabled on that target from the dashboard (Database -> Extensions), as a step
   separate from the migrations.
3. The read-only preflight (Task 06B-2A query pack and the full public-object inventory) shows no
   conflicting VITALIQ objects, and `public` schema USAGE is confirmed (see "What was and was not
   verified").
4. Someone has approved the push itself.

#### Future workflow (each step separately approved; none run yet)

From `vitaliqapp/`:

```sh
npx supabase login                         # browser sign-in by the developer; the CLI stores the token outside the repo
npx supabase link --project-ref <staging-ref>   # staging only; writes supabase/.temp (git-ignored)
npx supabase config validate
npx supabase migration list --remote       # confirm the target and that its history is empty
npx supabase db push --dry-run --remote    # preview: lists the migrations that would be applied
```

Review the dry-run list. It must be exactly the expected files (on an empty target, `0001`
through `0013`). Then obtain a separate, explicit approval and run
`npx supabase db push --remote` interactively. Never pass `--yes`, never set `SUPABASE_YES`, and
never use `--include-seed`, `--include-all` or `migration repair` without a specific, reviewed
reason. A dry run only lists pending files; it does not prove that every statement will succeed.
Validate after each phase as described in "Migrations" and "Partition security". Database
passwords are entered at the prompt or come from the shell environment of the person running the
command, never from the repository.

### Database roles (operator setup)

Run once per environment after 0008, as the project owner, with a generated password kept in the
server's secret store. **Not done against any real project in this task.**

```sql
create role vitaliq_api login noinherit nobypassrls password '<generated>';
grant vitaliq_ingest to vitaliq_api;
```

For a full environment (migrations 0001-0026) use `deploy/staging/02_roles.sql` instead: it creates
`vitaliq_api` and `vitaliq_worker_login` with exactly the memberships the code needs, and
`deploy/staging/03_verify.sql` checks the result. The staging runbook is `deploy/staging/README.md`.

`noinherit` means the login has no table access until the adapter switches role. On Supabase, the
pooler username is `vitaliq_api.<project-ref>`. Set `sslmode=verify-full` with Supabase's CA
certificate (`sslrootcert=...`), or at least `sslmode=require`.

### Running with PostgreSQL

```sh
export VITALIQ_DATABASE_URL='postgresql://vitaliq_api:<password>@<host>:5432/postgres?sslmode=verify-full&sslrootcert=<ca.crt>'
export VITALIQ_AUTH_MODE=jwks VITALIQ_SUPABASE_URL=https://<project-ref>.supabase.co
uvicorn app.main:create_app --factory
curl -s localhost:8000/readyz
```

### Partitions

`readings` is partitioned by month (0002), with partitions from three months before 0002 was run
to twelve months ahead, topped up by the 0005 cron job. A reading dated outside the existing
partitions fails with SQLSTATE 23514 and the batch is rolled back (503). The API role cannot
create partitions; an operator runs `select public.ensure_readings_partition('<month>')` if older
history must be accepted.

### Retention (product decision needed)

0007 suspends `downsample_old_readings()` because it destroys stream separation. **Do not restore
the 0005 version** (or rerun an old copy of `run-all.sql`): it groups by `(user, metric, source,
hour)`, so it averages different devices, apps and skin locations together, averages sleep
sessions, labels the result `unknown`, and then deletes the source readings.

Current state, still incomplete:

- Raw intraday readings have no automatic expiration or downsampling at all.
- The system map's policy (raw intraday readings for 90 days, then hourly downsampling; daily
  rollups for the life of the account) is not implemented.
- A future job must keep stream identity: group by `stream_key` (device, origin app, provenance,
  skin location) and measurement basis, never across metrics, and must not average non-intraday
  metrics such as sleep sessions.

This needs a product and privacy decision before it is built.

### Testing with a disposable PostgreSQL

The integration tests run only when `VITALIQ_TEST_DATABASE_URL` is set in the shell. They never
use `VITALIQ_DATABASE_URL`. Before writing anything they require a loopback host or socket, a
database name containing `test`, a target different from `VITALIQ_DATABASE_URL`, and a database
that is either empty (no tables in `public`, no `auth` schema, so a local Supabase stack is
refused) or was prepared earlier by the harness from the same migration files. They never drop or
reset a database; cleanup deletes only rows of the harness's own test users.

The server must be PostgreSQL 17 or later (0012 and the MAINTAIN checks need it), and a cluster
role named `postgres`, if one exists, must not be a superuser. On an empty database the harness,
as the connecting superuser, applies `tests/sql/supabase_shim.sql` (TEST-ONLY stand-ins: roles
`anon`, `authenticated`, `service_role` and a **non-superuser `postgres`** with the hosted
attributes CREATEROLE/LOGIN/BYPASSRLS; pgcrypto and uuid-ossp in schema `extensions` as on the
hosted project; a minimal `auth.users` and `auth.uid()`; a no-op `cron.schedule`) and one privilege
profile. It then switches to `postgres` and applies the real migration files in order, so ownership
and creator-specific defaults match the hosted project. The only edit is removing the
`create extension if not exists pg_cron` line of 0005. It also creates a NOINHERIT login role
`vitaliq_api_test` that holds only `vitaliq_ingest`, and connects as it.

Two labelled profiles, chosen with `VITALIQ_TEST_DB_PROFILE`:

| Profile | Default ACLs for objects `postgres` creates in `public` | Purpose |
|---|---|---|
| `hosted` (default) | exactly the hosted Q18 entries (`tests/sql/profile_hosted.sql`) | primary; exact final privileges are asserted here |
| `adversarial` | ALL on tables, sequences and functions for every client role (`tests/sql/profile_adversarial.sql`) | worst case; readings path, partitions and structural privileges must still be closed |

Under `adversarial`, client CRUD beyond 0006 remains (0012 only removes what Q18 verified), so a
few CRUD-exact assertions are skipped there with an explicit reason; RLS still stops every
cross-user row access, which the tests check.

The harness snapshots, in schema `vitaliq_test`, the initial default ACLs, client privileges on
`readings` and its partitions before 0009, and client privileges on every public table and
sequence before 0012, so tests can show each exposure existed and is gone. Privilege checks cover
all eight PostgreSQL 17 table privileges including MAINTAIN, for `PUBLIC`, `anon`,
`authenticated`, `service_role` and `vitaliq_ingest`. Security tests run as the real roles
(`authenticated` with `request.jwt.claims` set as PostgREST sets them), so PostgreSQL's own
privilege and RLS checks decide every outcome.

A throwaway cluster from the PostgreSQL binaries, without touching any existing server:

```sh
initdb -D /tmp/vitaliq-pg -U test_admin --auth=trust -E UTF8 --locale=C
pg_ctl -D /tmp/vitaliq-pg -o "-p 55433 -c listen_addresses=127.0.0.1" -l /tmp/vitaliq-pg.log -w start
psql -h 127.0.0.1 -p 55433 -U test_admin -d postgres -c "create database vitaliq_ingest_test"
VITALIQ_TEST_DATABASE_URL=postgresql://test_admin@127.0.0.1:55433/vitaliq_ingest_test python -m pytest
pg_ctl -D /tmp/vitaliq-pg -m fast stop    # then delete the directory
```

Or with Docker: `docker run --rm -p 55433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17`.
Use a new database each time the migration files change, and one per profile:

```sh
VITALIQ_TEST_DB_PROFILE=adversarial VITALIQ_TEST_DATABASE_URL=postgresql://test_admin@127.0.0.1:55433/vitaliq_adv_test python -m pytest tests/postgres
```

### What was and was not verified

Verified locally on PostgreSQL 18.3 (a disposable cluster, Windows), under both profiles, with
the migrations running as a non-superuser `postgres`:

- 0001-0012 apply in order on top of the TEST-ONLY shim; legacy rows survive 0007; 0009-0012
  can be re-applied without change; 0012 fails clearly on a missing role, missing table or wrong
  executing role.
- The hosted Q18 default ACLs are reproduced exactly; 0012 removes the structural table and
  sequence privileges for existing and future objects; final privileges match the matrix above;
  MAINTAIN is held by no client or ingestion role; `postgres` can still ANALYZE, REINDEX, LOCK and
  create partitions; PUBLIC EXECUTE on new functions remains (documented).
- Signup trigger, profile/preferences owner operations, daily_metrics isolation, and every app
  RPC (`issue_invite`, `redeem_invite`, `get_shared_daily_metrics`, `revoke_share`,
  `revoke_invite`, `request/cancel_account_deletion`, `enqueue_notification`) as `authenticated`.
- 0013: invitation issue and redemption, generic failures, durable failed attempts checked from
  a separate transaction, the exact 10/15-minute boundary, concurrent attempts and redemptions,
  rollback on unexpected errors, code format and uniqueness, contracts and privileges.
- Partition and parent privileges before and after 0009/0010; direct partition access denied to
  `anon` and `authenticated`; RLS default-deny on partitions; new and repaired partitions;
  0011 dropping equivalent keys and refusing ambiguous ones.
- Persistence of every contract field, stream separation, idempotency (sequential and concurrent),
  rollback on failure, RLS isolation and the API role's missing privileges, constraints.
- Readiness through a real outage and recovery, and a real uvicorn run against the database.

Not verified:

- **No Supabase project was connected and no migration was applied to one.** Whether 0001-0006
  are actually applied remotely, and whether any remote data differs from what they create, is
  unknown. Review the hosted schema (read-only audit queries from Task 06B-2A) before applying
  0007-0011. Whether the hosted project has Supabase's default privileges, and therefore whether
  partitions were actually exposed, is unknown.
- Supabase specifics: its real `auth` schema, pg_cron, default privileges, the Supavisor pooler
  (custom-role usernames, transaction mode), TLS with Supabase's CA, and whether the project's
  `postgres` role can create `vitaliq_ingest` and grant it (it normally can).
- Lock time of 0007 on a large `readings` table: the new CHECK and foreign key validate every
  partition, and the unique index is built on every partition, while holding locks. Apply in a
  quiet window. `CONCURRENTLY` cannot be used on a partitioned parent.
- **PostgreSQL 17 was not available locally** (no PostgreSQL 17 binaries; Docker daemon not
  running), so nothing was executed on 17.x. The hosted server is 17.12. The migrations use no
  feature newer than 17 and MAINTAIN exists in 17, but compatibility is unverified until the suite
  runs on 17 (for example the Docker command above).
- Whether the hosted project has a global default-ACL entry for `postgres`, and how the hosted
  `rls_auto_enable()` function (owned by postgres, SECURITY DEFINER, present in `public`) is wired;
  it is a Supabase object and was neither modelled nor changed.
- Schema usage grants: running as a non-owner `postgres`, 0006's `grant usage on schema public to
  authenticated` and 0008's `grant usage on schema public to vitaliq_ingest` grant nothing
  (PostgreSQL warns "no privileges were granted"); access works locally only because PUBLIC keeps
  USAGE on `public`. On the hosted project, check `select nspacl from pg_namespace where nspname =
  'public'`: if PUBLIC lacks USAGE and postgres cannot grant it, `vitaliq_ingest` cannot reach its
  tables.
- Production load or pool sizing.

## Not implemented (intentionally)

pgvector retrieval, the processing worker, daily aggregation, baselines (42-day mean/SD), deviation
and multi-metric detection, stream-aware retention, LLM / RAG, notifications, family sharing,
consent collection, real wearable provider integrations, watch communication, and any change to
the mobile app (including re-enabling its uploads or connecting it to this API).

## Nightly processing worker (deterministic, no AI)

`app/processing/` implements the System Map server algorithm, separate from the mobile engine:
per-stream daily values (streams never merged; low-confidence, synthetic, manual and implausible
readings dropped; gaps recorded, never filled), rolling 42-day mean / sample SD baselines with at
least 14 valid days, deviation when |z| >= 2.0, a three-consecutive-day persistence rule, and one
pattern finding when three or more distinct metrics persist together.

Engine rules (`app/processing/engine.py`, `EngineConfig`; rule version `ENGINE_VERSION` 1.1.0):

| Parameter | Value | Notes |
|---|---|---|
| `baseline_days` | 42 | The 42 days before the evaluated day; the day itself is never in its own baseline. |
| `min_valid_days` | 14 | Fewer valid days: the day is not judged ("still learning"). |
| `band_z` | 2.0 | **Provisional engineering threshold** (developer decision, 2026-12-01). The System Map says "outside the band" without a width. Not clinically validated; a deviation means "unusual against this person's own recent history" and never indicates a diagnosis or condition. Not to be lowered without evidence. |
| band rule | `abs(z) >= band_z` | Exactly 2.0 SD counts as outside the band, above or below. |
| SD convention | sample SD, divisor n - 1 | `statistics.stdev` over the valid daily values in the window; mean is the arithmetic mean; SD 0 is `unscorable_baseline`. z = (value - mean) / SD. |
| `persistence_days` | 3 | Consecutive days in the same direction; a missing day breaks the run. |
| `pattern_min_metrics` | 3 | Distinct metrics (two streams of one metric count once). Fewer give single-metric findings, which never alert. |

All thresholds live in one immutable `EngineConfig` (validated on construction). Every finding
stores the full parameter set with the engine name and rule version in `payload.parameters`, and
every run stores `engine_version` in `processing_runs`, so any stored finding can be reproduced
against the rules it was judged with. Boundary tests cover z just below, exactly at and just above
+-2.0 (`tests/test_processing.py`). Explanations are deterministic
templates that must pass a safety gate (boundary + escalation line, no diagnostic or treatment
language) or are withheld with a fixed safe text.

Alerts follow the System Map: a multi-metric pattern creates one pending `health_change`
notification when it is first found (no values or metric names). A single-metric persistent change
is stored and explained as a note on that metric's page and sends **no alert**. A finding ends
(`findings.ended_on`, migration 0023) on the first evaluated day it is not seen again: the readings
returned inside the band, a day was missing (also a gap), or the metrics were folded into a
pattern. Ending never notifies; findings written by the on-device engine are never touched.

Low-confidence readings are dropped by provenance, plausibility and the stored `quality` flag. No
current source reports wear state or sensor contact (Health Connect has no off-wrist field), so
"off wrist / poor contact" can only be applied once a source supplies it in `quality`.

```sh
python -m app.worker --once      # one pass; or omit --once to tick every 5 minutes
```

Runs each user once their local time passes 03:00 (`profiles.timezone`), evaluating the previous
complete local day; a missed night is caught up on the next tick. Connects with
`VITALIQ_WORKER_DATABASE_URL`, a NOINHERIT login granted `vitaliq_worker` (migration 0014):

```sql
create role vitaliq_worker_login login noinherit nobypassrls password '<generated>';
grant vitaliq_worker to vitaliq_worker_login;
grant vitaliq_notifier to vitaliq_worker_login;   -- 0016, push delivery
```

After each pass the worker sends pending notifications through the Expo push service
(`app/processing/push_delivery.py`): one message per registered device; `sent` when the service
accepts at least one, `skipped` (`no_device`) when the person has no device, `failed` with the
error code otherwise (retried for 24 hours). Tokens reported `DeviceNotRegistered` are deleted.
Set `VITALIQ_EXPO_PUSH_ACCESS_TOKEN` only if the Expo project enforces push security.

Receipts (0023): each accepted ticket id is stored with its token. From 15 minutes after sending
(Expo's recommendation) the worker fetches receipts from `getReceipts` (at most 1000 ids per
request), records the first receipt error on the notification (`receipt_missing` when Expo has no
receipt), and deletes tokens whose receipt says `DeviceNotRegistered`. Expo keeps receipts for 24
hours; an unchecked notification older than that is closed as `receipt_expired`. A receipt-service
outage leaves rows unchecked for the next pass. Verified only against a fake service.

Migrations (local only; **not applied to the hosted project**):

| File | Purpose |
|---|---|
| `0014_server_processing.sql` | `daily_stream_metrics`, `processing_runs`, `data_gaps`; engine columns on `baselines`/`findings`; owner-pinned `vitaliq_worker` role (no DELETE, no sharing/push/audit access). |
| `0017_source_consent.sql` | `source_consents` (one row per grant, purpose-text version, withdrawable, never rewritten by the client); the API refuses batches without an active grant and records `connections.last_sync_at`; the worker processes only users with an active grant. |
| `0018_export_and_deletion.sql` | `vitaliq_export` (owner-pinned SELECT on every personal table, push tokens without the token); `begin_export()` audits each export and allows 5 per account per 24 h; `request_account_deletion()` also withdraws every consent so nothing is uploaded or processed during the 30-day grace period. |
| `0019_shared_stream_metrics.sql` | `get_shared_stream_metrics(owner, from, to)`: a viewer's path to a family member's per-stream daily values; share re-checked every call, granted metrics only, window at most 91 days, every read audited; streams numbered with provenance only (no app or device identity). |
| `0020_vendor_connections.sql` | `oauth_states` (server-side state + PKCE verifier, 10 min, single use via `take_oauth_state()`), `vendor_tokens` (AES-GCM-encrypted access/refresh tokens); no client access at all; `vitaliq_vendor` owner-pinned role; worker may list connections without token columns. |
| `0021_google_health.sql` | Adds `google_health` to every provider check (by definition, not guessed names; `fitbit` kept for history), `vendor_tokens.link_state` (`pending`/`linked`/`account_not_linked`) and `signup_url` (https on google.com only); the worker may read `link_state`. |
| `0022_phone_step_source.sql` | Adds provenance `phone` (the phone's own step counter): the provenance check and the 0007 ingest check accept it, and `readings_phone_steps_only` keeps it to `metric = 'steps'`. No data changes. |
| `0023_finding_lifecycle_and_push_receipts.sql` | `findings.ended_on` (after `last_seen`), an open-findings index; `notifications.push_tickets` / `receipts_checked_at` / `receipt_error`, readable and writable by `vitaliq_notifier` only. No data changes. |
| `0024_results_read_role.sql` | `vitaliq_results`: owner-pinned SELECT on findings, explanations, processing_runs and notifications (without delivery columns), UPDATE of `notifications.read_at` only; nothing else. Operator step: `grant vitaliq_results to vitaliq_api;`. |
| `0025_results_daily_history.sql` | `vitaliq_results` may read the chart columns (`user_id, series_id, stream_key, metric, basis, day, value, unit`) of the owner's `daily_stream_metrics`; not `sample_count`/`computed_at`, nothing writable. The 0014 client policy stays for older builds. |
| `0026_account_operations.sql` | `vitaliq_account` and owner-pinned functions for consent (`grant_source_consent`, `withdraw_source_consent`: refused while a deletion is pending, Fitbit retired, audited, idempotent), account deletion (one shared implementation behind the old `auth.uid()` RPCs and new `*_owner()` functions: idempotent, cancel only within the grace period) and push tokens (`register_push_token` moves a token to the signed-in account, `remove_push_token` deletes only the caller's). Revokes the app's direct consent and push-token writes. Operator step: `grant vitaliq_account to vitaliq_api;`. |
| `0016_push_delivery.sql` | `vitaliq_notifier`: reads notifications and push tokens, updates only `sent_at`/`delivery`/`delivery_error`, deletes unregistered tokens. No access to any health table. |
| `0015_stream_aware_retention.sql` | Replaces the 0007 no-op `downsample_old_readings()`: intraday readings older than 90 days are reduced to hourly per `(user, stream_key, metric, quality, hour)`; steps summed, others averaged; sleep sessions, heart-rate series and rows without a stream key untouched; idempotent. Applying it to the hosted project re-activates the existing 0005 cron entry. |

Tests: `tests/test_processing.py` (engine), `tests/postgres/test_worker.py`,
`tests/postgres/test_retention.py`, `tests/postgres/test_push_delivery.py` (disposable PostgreSQL).

NFR-3 timing (`tests/postgres/test_worker_performance.py`, opt-in with `VITALIQ_PERF_USERS=<n>`,
run with `-s`): seeds a synthetic cohort shaped like a Health Connect account (~9,450 readings per
user over the worker's read window) and times one pass. Measured 2026-12-01 on a laptop with local
PostgreSQL 18: 200 users, 1.89 M readings, 29.7 s, about 149 ms per user, so about 48,000 users fit
the 2-hour window with one sequential worker. Not measured against the hosted database.

Not yet done: a deployed scheduler (the worker loops by itself with `--interval`, but nothing
hosts it), Garmin/Oura (need developer approval), and a run on real accounts.

## Vendor connections (Google Health; Garmin and Oura not implemented)

**The Fitbit Web API was turned off on 2 November 2026** (HTTP 410). Fitbit and Pixel Watch data
now comes through the **Google Health API** (`https://health.googleapis.com/v4`). The earlier
Fitbit adapter was removed; `fitbit` requests get 410 `provider_retired_use_google_health`.
Legacy Fitbit tokens cannot be migrated: people connect again with Google.

Code: `app/vendors/google_health.py`, `app/services/vendors.py`, `app/api/routes/connections.py`.
Tokens never reach the app.

| Endpoint | Purpose |
|---|---|
| `GET /v1/connections` | Safe status per vendor: `configured`, `status` (`not_connected`, `pending`, `connected`, `account_not_linked`), granted `metrics`, `signup_url` (only when not linked), `last_pull_at`, `last_sync_at`, `last_error`. Never a token. |
| `POST /v1/connections/{provider}/authorize` | Needs active consent for the provider (0017), else 403. Returns the Google authorisation URL (state + PKCE stored server-side, `access_type=offline`, `include_granted_scopes=true`, `prompt=consent` only when no refresh token is stored). |
| `GET /v1/connections/{provider}/callback` | Takes the state once; exchanges the code; **no health scope granted** -> tokens revoked, nothing stored, `status=scopes_missing`; then `GET /v4/users/me/identity`: success -> `connected`; 400 `FAILED_PRECONDITION` / `ACCOUNT_NOT_LINKED` -> tokens kept encrypted, `account_not_linked` with Google's linking URL. Redirects to `VITALIQ_APP_RETURN_URL?provider=..&status=..`; the app then re-reads `GET /v1/connections`. |
| `POST /v1/connections/{provider}/verify` | Repeat the identity check after the person linked a Google Health profile. |
| `POST /v1/connections/{provider}/pull` | Pull completed local days now (409 when not linked). The worker pulls linked accounts every 12 h. Access tokens are refreshed on demand inside that person's pull only, never in a batch. |
| `DELETE /v1/connections/{provider}` | Revoke at Google (best effort), delete tokens, mark the connection revoked. |

### Data mapping (stable v4 only; nothing from v4beta)

`list` with a civil-date `filter`, following `nextPageToken`. `reconcile` is deliberately not
used: it merges overlapping sources into one stream, and VITALIQ keeps sources apart. Each data
point's `dataSource` (platform, application package, device manufacturer and name) becomes part of
the stream key. `MANUAL` entries are dropped. Provenance is `unknown`: the API gives no device
evidence of the kind VITALIQ requires before it says `wearable`.

| VITALIQ metric | Data type (record type) | Field | Scope (`.../auth/googlehealth.` + ) |
|---|---|---|---|
| restingHeartRate | `daily-resting-heart-rate` (Daily) | `dailyRestingHeartRate.beatsPerMinute` (int64 string) | `health_metrics_and_measurements.readonly` |
| hrvRmssd | `heart-rate-variability` (Sample) | `heartRateVariability.rootMeanSquareOfSuccessiveDifferencesMilliseconds` | `health_metrics_and_measurements.readonly` |
| respiratoryRate | `daily-respiratory-rate` (Daily) | `dailyRespiratoryRate.breathsPerMinute` | `health_metrics_and_measurements.readonly` |
| skinTemperature | `daily-sleep-temperature-derivations` (Daily) | `nightlyTemperatureCelsius - baselineTemperatureCelsius` (missing if no baseline) | `health_metrics_and_measurements.readonly` |
| sleepSession | `sleep` (Session, page size 25) | interval length; `summary.minutesAsleep`; `type`; naps excluded | `sleep.readonly` |
| steps | `steps` (Interval) | `steps.count` (int64 string) | `activity_and_fitness.readonly` |

Daily types are stored at local noon of their `date` in the person's time zone and flagged as
daily totals; a revised value for the same data point (same `name`) replaces the earlier one.

Not used: `daily-heart-rate-variability` (its `averageHeartRateVariabilityMilliseconds` is not
documented as RMSSD), `heart-rate` (VITALIQ does not score heart-rate series), `active-minutes` and
`active-zone-minutes` (no VITALIQ metric yet), sleep consistency (no data type),
`skin-temperature-sensors` (v4beta only).

Partial consent: each metric needs one scope and is pulled only if that scope was granted.

### Configuration (server-side only)

| Variable | Meaning |
|---|---|
| `VITALIQ_VENDOR_TOKEN_KEY` | 32 random bytes, base64. Losing it means everyone reconnects. |
| `VITALIQ_PUBLIC_BASE_URL` | Public https URL of this API; redirect URI `<base>/v1/connections/google_health/callback`. |
| `VITALIQ_APP_RETURN_URL` | Default `vitaliqapp://connect`. |
| `VITALIQ_GOOGLE_HEALTH_CLIENT_ID`, `VITALIQ_GOOGLE_HEALTH_CLIENT_SECRET` | OAuth client of type "Web application" in the VITALIQ Google Cloud project. Unset: connections fail closed (503 `provider_not_configured`). |

Roles: grant `vitaliq_vendor` to the API login and to the worker login; the worker login also
needs `vitaliq_ingest` to store pulled readings.

### External Google requirements (not done)

1. A Google Cloud project per environment (there is no sandbox; all environments call the
   production API), with the **Google Health API** (`health.googleapis.com`) enabled.
2. OAuth consent screen (External), publishing status Testing, test users added (unverified apps
   are capped at 100 users; testing-mode refresh tokens expire after 7 days).
3. OAuth client "Web application" with the exact redirect URI above; the three read-only scopes
   added on the Data Access page.
4. OAuth app verification by Google (scope justifications, privacy policy, terms, branding).
   Google Health scopes are restricted: a **third-party security assessment (CASA)** is required,
   annually.
5. In-app disclosure of what is read and why, visible in normal use (the Connect screen's purpose
   text), and a privacy policy that matches it.
6. Before real users: verify every endpoint, field and the PKCE parameters against a real test
   account. Everything here is tested only against fixtures modelled on the documentation.

Garmin (partner-only Health API, push based) and Oura (needs a registered OAuth app and a v2
adapter) remain unimplemented.
