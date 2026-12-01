# VITALIQ hosted staging - runbook

Status: **prepared, not executed.** Nothing in this folder has been run against any hosted project.
Every hosted step below needs the developer's explicit approval at the time it is run.

Rehearsed locally on 2026-12-01 against PostgreSQL **17.12** (the hosted project's version) in the
exact order below: migrations file by file, `02_roles.sql` twice, `03_verify.sql` (0 problems), API
and worker started as the real logins with `VITALIQ_ENVIRONMENT=production`, smoke test 17/17
plus the cross-account-by-id check, and two workers started at once (one skipped on the pass lock).

## 0. Ground rules

- Staging is a **new, separate Supabase project**. The existing production-labelled project is not
  staging and is not touched by any step here.
- First deployment: `HEALTH_SYNC_ENABLED = false` in the app, **no readings, no synthetic data**,
  two TEST accounts only. Real-device ingestion is a later, separately approved step (after the
  consent text is reviewed).
- No secret goes into the repository, a chat, a shell history or a log. Passwords are generated
  and pasted straight into the hosting platform's secret store.

## 1. Prerequisites (developer decisions)

1. Approval to create the staging Supabase project (owner account, region close to the users).
2. A host for two processes: the API (HTTPS) and the worker (always-on, or a scheduled job).
3. Supabase staging project settings, checked in its dashboard:
   - **Auth -> JWT signing keys: asymmetric (ES256 or RS256)**, so the API runs in `jwks` mode and
     needs no shared secret. (Not verified for a new project; confirm before step 4.)
   - Auth: email OTP enabled (the app signs in by email code).
   - Database -> Extensions: `pg_cron` available (0005 runs `create extension if not exists pg_cron`).
4. Two TEST email addresses for accounts A and B.

## 2. Migrations 0001-0026 (in order, each exactly once)

The Supabase CLI in this repo is **not linked**. Link it to the **staging** project only:

```sh
cd vitaliqapp
npx supabase link --project-ref <staging project ref>     # staging, never the existing project
npx supabase db push --dry-run                             # must list exactly 0001 ... 0026
npx supabase db push                                       # only after reviewing the list; no --yes
```

Each file is applied once and tracked; if one fails, it is rolled back on its own and nothing after
it runs. Locally verified: every file applies in order on PostgreSQL 17.12 and 18; the upgrade path
(0001-0013 with existing data, then 0014-0026 one per transaction) keeps every existing row
unchanged; only 0015, 0019 and 0021 can be re-run, the others must not be applied twice
(`backend/tests/postgres/test_migration_upgrade.py` pins this).

Data-changing behaviour to know about:

| File | Effect on existing data |
|---|---|
| 0007 | Reconciles legacy readings; suspends the old merging downsample. |
| 0015 | **Turns retention on**: the existing 0005 cron job then reduces intraday readings older than 90 days to hourly per stream (steps summed, others averaged, sleep sessions and heart-rate series untouched). Harmless on an empty staging project; a product decision before production. |
| 0018 | `request_account_deletion()` withdraws consents and revokes shares, only when a user calls it. |
| 0020 | `take_oauth_state()` deletes expired OAuth states. |
| 0021, 0022 | Drop and re-add CHECK constraints (validated against existing rows; no rows changed). |
| 0026 | Rewrites the deletion functions onto one shared implementation (same behaviour, now idempotent and limited to the grace period); revokes the app's direct INSERT/UPDATE on `source_consents` and INSERT/UPDATE/DELETE on `push_tokens` (the API becomes the only writer). No rows changed. |
| others | Additive (tables, columns, roles, grants, policies, functions). 0025 only grants `vitaliq_results` the chart columns of `daily_stream_metrics`. |

## 3. Roles and logins

Run `02_roles.sql` as `postgres` (SQL editor or psql). It creates two logins and grants exactly:

```sql
grant vitaliq_ingest, vitaliq_export, vitaliq_vendor, vitaliq_results, vitaliq_account to vitaliq_api;
grant vitaliq_worker, vitaliq_notifier, vitaliq_vendor, vitaliq_ingest to vitaliq_worker_login;
```

Then set both passwords interactively and store them only in the host's secret store:

```text
\password vitaliq_api
\password vitaliq_worker_login
```

Then run `03_verify.sql`; **every query must return 0 rows** (schema present, capability roles
NOLOGIN/NOINHERIT/NOBYPASSRLS, logins NOINHERIT without CREATEROLE/CREATEDB/BYPASSRLS, exactly the
intended memberships with the SET option, the results role unable to reach raw or delivery data,
and no readings or consents yet).

Why these memberships (from the code, `set local role ...`):

| Login | Role | Used by |
|---|---|---|
| `vitaliq_api` | `vitaliq_ingest` | `POST /v1/health/readings/batch`; storing readings of a vendor pull |
| | `vitaliq_export` | `GET /v1/me/export` |
| | `vitaliq_vendor` | `/v1/connections/*` (OAuth state, encrypted tokens) |
| | `vitaliq_results` | `GET /v1/me/findings`, `GET /v1/me/notifications`, mark read, `GET /v1/me/history` |
| | `vitaliq_account` | `/v1/me/consents`, `/v1/me/deletion`, `/v1/me/devices`, `/v1/me/push-tokens` (writes only through the 0026 functions) |
| `vitaliq_worker_login` | `vitaliq_worker` | nightly processing, schedule, listing vendor connections |
| | `vitaliq_notifier` | push delivery and receipts |
| | `vitaliq_vendor`, `vitaliq_ingest` | scheduled vendor pulls (only when a vendor key is set) |

Both logins are NOINHERIT: they can do nothing until a transaction runs `SET LOCAL ROLE`. The
role and the owner pin (`set_config('vitaliq.owner_id', ..., true)`) end with the transaction,
also on error, so a pooled connection is never reused with a role or owner (tested:
`test_pooled_connections_never_keep_a_role_or_owner`).

## 4. API

```sh
uvicorn app.main:create_app --factory --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips '<proxy address>'
```

- Python 3.12+, in `backend/`: `python -m pip install -r requirements.lock` then `python -m pip install -e . --no-deps`.
- TLS terminates at the host's HTTPS front end; the API itself serves plain HTTP behind it.
- `VITALIQ_ENVIRONMENT=production` (there is no separate "staging" value; production is the
  strict setting: database TLS required, https issuer required, no `/docs` or `/openapi.json`).
- Database: Supabase **transaction pooler** is fine for the API (no prepared statements, all
  settings transaction-local). Username `vitaliq_api.<staging project ref>`,
  `sslmode=verify-full` with Supabase's CA certificate (or at least `sslmode=require`).
- Health: `GET /healthz` (liveness, no database), `GET /readyz` (auth configured, `select 1`, ingestion
  schema usable; never prints hosts or secrets).
- CORS: not needed for the Android/iOS app (native requests send no Origin). Leave
  `VITALIQ_CORS_ALLOW_ORIGINS` unset unless a browser client exists.
- Logs: no tokens, bodies or health values; validation errors are not echoed back.
- One instance is enough for staging; the pool is `VITALIQ_DATABASE_POOL_MAX_SIZE` (default 5).

## 5. Worker

```sh
python -m app.worker                # long-running: one pass every 300 s (--interval to change)
python -m app.worker --once         # or: one pass per run, from a scheduler every 5-15 minutes
```

- Separate process and login; it does not need the API to be running.
- Each user is processed after 03:00 in their own `profiles.timezone` (default Asia/Manila),
  for the previous complete local day; a missed night is picked up on the next pass.
- Only users with an active consent are processed (none on a first deploy, so passes are empty).
- One pass at a time across all instances: a session advisory lock; a second instance logs
  "pass skipped: another worker holds the pass lock". This needs a **session** connection:
  the direct connection or the Supabase **session** pooler, **not** the transaction pooler.
- Interruption: each user's run is one transaction (rolled back, recorded `failed`, retried next
  pass). Findings and notifications are idempotent (unique keys; a notification only for a newly
  inserted pattern). Push delivery is at-least-once: a crash between sending and recording can
  resend within 24 h.
- Failure surfacing: process logs (`pass failed (sqlstate=...)`, per-user `run failed`),
  `processing_runs.status = 'failed'` with `error_code`, `notifications.delivery_error` and
  `receipt_error`. Set a log alert on `pass failed` and on no `pass complete` line for 30 minutes.

## 6. Configuration (names only; values live in the host's secret store)

| Variable | API | Worker | Notes |
|---|---|---|---|
| `VITALIQ_ENVIRONMENT` | yes | yes | `production` |
| `VITALIQ_AUTH_MODE` | yes | - | `jwks` |
| `VITALIQ_SUPABASE_URL` | yes | - | `https://<staging ref>.supabase.co` (issuer and JWKS derive from it) |
| `VITALIQ_DATABASE_URL` | **secret** | - | `vitaliq_api` login, TLS |
| `VITALIQ_WORKER_DATABASE_URL` | - | **secret** | `vitaliq_worker_login`, session connection, TLS |
| `VITALIQ_DATABASE_POOL_MAX_SIZE`, `VITALIQ_DATABASE_CONNECT_TIMEOUT_SECONDS` | optional | optional | defaults 5 / 5 s |
| `VITALIQ_EXPO_PUSH_ACCESS_TOKEN` | - | optional secret | only if Expo push security is on |
| `VITALIQ_VENDOR_TOKEN_KEY` | leave unset | leave unset | unset = vendor connections off (first deploy) |
| `VITALIQ_PUBLIC_BASE_URL`, `VITALIQ_GOOGLE_HEALTH_CLIENT_ID`, `VITALIQ_GOOGLE_HEALTH_CLIENT_SECRET` | leave unset | leave unset | Google Health is a later step |
| `VITALIQ_AUTH_JWT_SECRET` | **must be unset** | - | only for legacy `hs256` mode |
| `VITALIQ_CORS_ALLOW_ORIGINS` | unset | - | native app needs none |

App build for staging (EAS environment, not committed): `EXPO_PUBLIC_SUPABASE_URL`,
`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (staging project), `EXPO_PUBLIC_VITALIQ_API_URL` (the
staging API's https URL). `HEALTH_SYNC_ENABLED` stays `false` in code.

## 7. Smoke tests (after deploy)

1. `curl -s https://<staging api>/healthz` -> 200; `/readyz` -> 200 `ready`.
2. Sign in on a staging app build as test account A, then B (creates both profiles).
3. Run the API checks with the two accounts' access tokens (from the signed-in app's session or
   Supabase Auth; held in the shell only):

   ```sh
   cd backend
   VITALIQ_SMOKE_API_URL=https://<staging api> VITALIQ_SMOKE_TOKEN_A=... VITALIQ_SMOKE_TOKEN_B=... \
     python scripts/staging_smoke.py
   ```

   Expected: all PASS (readiness, production strictness, docs hidden, 401 without or with a bad
   token, both accounts 200 with the contract keys and empty, no shared findings, 404 for an unknown
   or another account's notification). It prints no token, body or value.
4. Worker: start it; within one interval the log shows `pass complete: 0 users processed ...`.
   Start a second instance briefly: it logs `pass skipped: another worker holds the pass lock`.
5. `03_verify.sql` again: still 0 rows.

## 8. Rollback and recovery

- Migrations are forward-only. Staging is disposable: the rollback for a broken schema is to delete
  the staging project and repeat from step 2. Never "repair" migration history on a shared project.
- API/worker: redeploy the previous build; stopping the worker only delays processing (the next
  pass catches up the previous local day).
- Credentials: rotate a login with `\password <login>` and update the secret; rotate the Expo
  token in Expo.
- Production (later) is a different plan: backup/PITR first, decide on 0015 retention, then the
  same order with its own approval.

## 9. Remaining direct database access from the app

Charts (0025), consent, account deletion and push tokens (0026) go through the API. Still direct to
Supabase under owner-only RLS policies: family sharing (shares, invites, the audited
`get_shared_stream_metrics` function, the access log) and profile/preferences. The app keeps read
access to `source_consents`, `push_tokens` and `deletion_requests` for older builds; the old
`request_account_deletion()`/`cancel_account_deletion()` RPCs remain callable and share the new
implementation. The 0014 client SELECT policy on `daily_stream_metrics` is kept for older
builds and can be dropped once none read the table directly.
