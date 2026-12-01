-- VITALIQ staging - login roles and memberships (run once, after migrations 0001-0026).
--
-- Run as `postgres` in the STAGING project's SQL editor or with psql. Never against the existing
-- production-labelled project. Safe to run again: logins are created only when missing and
-- GRANT of an existing membership is a no-op.
--
-- Two login roles, both NOINHERIT and NOBYPASSRLS. A NOINHERIT login has no table access of its
-- own; the code switches to exactly one capability role per transaction with
-- `SET LOCAL ROLE <role>` and pins the owner with `set_config('vitaliq.owner_id', ..., true)`.
-- Both revert at the end of the transaction, so a pooled connection never keeps them.
--
--   vitaliq_api           (FastAPI, VITALIQ_DATABASE_URL)
--     vitaliq_ingest   POST /v1/health/readings/batch; vendor pull stores readings     (0008)
--     vitaliq_export   GET  /v1/me/export                                               (0018)
--     vitaliq_vendor   /v1/connections/* (OAuth state, encrypted vendor tokens)         (0020)
--     vitaliq_results  GET  /v1/me/findings, /v1/me/notifications, mark read            (0024)
--                      GET  /v1/me/history (chart columns of daily_stream_metrics)      (0025)
--     vitaliq_account  /v1/me/consents, /v1/me/deletion, /v1/me/devices, push tokens   (0026)
--
--   vitaliq_worker_login  (nightly worker, VITALIQ_WORKER_DATABASE_URL)
--     vitaliq_worker   processing, schedule, vendor-connection listing                  (0014)
--     vitaliq_notifier push delivery and receipts                                       (0016, 0023)
--     vitaliq_vendor   vendor pulls: token refresh                                      (0020)
--     vitaliq_ingest   vendor pulls: storing the pulled readings                        (0008)
--
-- Passwords are NOT set here. Set each one interactively right after this script, from a
-- password generator, and store it only in the hosting platform's secret store:
--   psql:          \password vitaliq_api
--                  \password vitaliq_worker_login
-- `\password` sends only a hash and keeps the password out of server logs and shell history.
-- Without a password neither login can connect, so running this script alone opens nothing.

begin;

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_api') then
    create role vitaliq_api login noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_worker_login') then
    create role vitaliq_worker_login login noinherit nobypassrls;
  end if;
end;
$roles$;

-- A login that already existed is brought back to NOINHERIT. New logins are created without
-- CREATEDB, CREATEROLE and BYPASSRLS by default; changing those attributes needs the executor to
-- hold them, so they are checked by 03_verify.sql instead of being altered here.
alter role vitaliq_api noinherit;
alter role vitaliq_worker_login noinherit;

grant vitaliq_ingest, vitaliq_export, vitaliq_vendor, vitaliq_results, vitaliq_account to vitaliq_api;
grant vitaliq_worker, vitaliq_notifier, vitaliq_vendor, vitaliq_ingest to vitaliq_worker_login;

-- Bound runaway statements; the worker's per-user transactions are short.
alter role vitaliq_api set statement_timeout = '15s';
alter role vitaliq_worker_login set statement_timeout = '120s';

commit;
