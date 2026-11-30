-- VITALIQ 0012 - remove structural client privileges granted by Supabase defaults
--
-- Forward-only. Privileges only: no table, column, policy, function body or row
-- is changed. Requires PostgreSQL 17+ (MAINTAIN). Run as `postgres` (the role
-- that creates every VITALIQ object), as the Supabase CLI does.
--
-- Evidence (hosted VITALIQ project, read-only query Q18, PostgreSQL 17.12):
-- default ACLs for objects that `postgres` creates in schema `public` are
--
--   tables     {postgres=arwdDxtm/postgres, anon=Dxtm/postgres,
--               authenticated=Dxtm/postgres, service_role=Dxtm/postgres}
--   sequences  {postgres=rwU/postgres, anon=rwU/postgres,
--               authenticated=rwU/postgres, service_role=rwU/postgres}
--   functions  {postgres=X/postgres}
--
-- So every table 0001-0011 creates hands anon, authenticated and service_role
-- TRUNCATE (D), REFERENCES (x), TRIGGER (t) and MAINTAIN (m), and every
-- sequence hands them SELECT, UPDATE and USAGE. No VITALIQ feature uses any of
-- these, and TRUNCATE is not subject to RLS. (The defaults do not include
-- SELECT/INSERT/UPDATE/DELETE: client CRUD comes only from 0006's explicit
-- grants, which this migration leaves exactly as they are.)
--
-- What this migration changes:
--   1. Future objects: the postgres/public default ACL no longer grants those
--      table and sequence privileges to anon, authenticated, service_role.
--   2. Existing objects: the same privileges are revoked from those roles on
--      the VITALIQ tables (named explicitly), on every readings partition, and
--      on the two VITALIQ sequences.
--
-- What it deliberately does NOT change:
--   * Defaults of supabase_admin or any other creator, and defaults of any other
--     schema (extensions, auth, storage, graphql, realtime, ...).
--   * Function defaults. Per PostgreSQL, per-schema default privileges are added
--     to the global ones and cannot revoke them; with no global entry the
--     built-in default gives PUBLIC EXECUTE on new functions, so the Q18
--     public/functions entry above does NOT stop PUBLIC from executing new
--     functions. Removing that needs a database-wide (global) default change
--     affecting every schema postgres creates functions in, including extension
--     installs. That is a separate decision. Every VITALIQ function that must
--     not be client-callable already revokes PUBLIC explicitly (0003-0009).
--   * Client CRUD from 0006, the ingestion role's grants from 0008, RLS and
--     policies.
--
-- Sequence decision: audit_log_id_seq and invite_attempts_id_seq are only used
-- by INSERTs inside SECURITY DEFINER functions owned by postgres (issue_invite,
-- redeem_invite, revoke_invite, get_shared_daily_metrics, revoke_share,
-- request/cancel_account_deletion, purge/anonymise jobs). Those run with the
-- owner's privileges, so clients need no sequence privilege at all.

do $guard$
declare
  v_missing text[];
begin
  if current_setting('server_version_num')::int < 170000 then
    raise exception '0012 requires PostgreSQL 17 or later (MAINTAIN privilege); this server is %',
      current_setting('server_version');
  end if;

  select array_agg(r) into v_missing
  from unnest(array['postgres', 'anon', 'authenticated', 'service_role', 'vitaliq_ingest']) as r
  where not exists (select 1 from pg_roles where rolname = r);
  if v_missing is not null then
    raise exception '0012: required roles are missing: %', v_missing;
  end if;

  if not pg_has_role(current_user, 'postgres', 'MEMBER') then
    raise exception '0012 must run as postgres (or a member of it); current user is %', current_user;
  end if;

  select array_agg(t) into v_missing
  from unnest(array[
    'public.profiles', 'public.preferences', 'public.connections', 'public.subscriptions',
    'public.readings', 'public.daily_metrics', 'public.baselines', 'public.findings',
    'public.explanations', 'public.kb_chunks', 'public.shares', 'public.invites',
    'public.invite_attempts', 'public.audit_log', 'public.deletion_requests',
    'public.push_tokens', 'public.notifications', 'public.ingest_batches',
    'public.audit_log_id_seq', 'public.invite_attempts_id_seq']) as t
  where to_regclass(t) is null;
  if v_missing is not null then
    raise exception '0012: expected objects are missing (apply 0001-0011 first): %', v_missing;
  end if;
end;
$guard$;

-- 1. Future objects created by postgres in public -------------------------------
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke select, update, usage on sequences from anon, authenticated, service_role;

-- 2. Existing VITALIQ tables ------------------------------------------------------
-- CRUD privileges from 0006 are not named here and are therefore untouched.
revoke truncate, references, trigger, maintain on table
  public.profiles, public.preferences, public.connections, public.subscriptions,
  public.readings, public.daily_metrics, public.baselines, public.findings,
  public.explanations, public.kb_chunks, public.shares, public.invites,
  public.invite_attempts, public.audit_log, public.deletion_requests,
  public.push_tokens, public.notifications, public.ingest_batches
from anon, authenticated, service_role;

-- Every readings partition (0009 already removed anon/authenticated access;
-- service_role keeps whatever CRUD Supabase gives it, but not these).
do $partitions$
declare
  r record;
begin
  for r in
    select inhrelid::regclass as part
    from pg_inherits
    where inhparent = 'public.readings'::regclass
    order by 1
  loop
    execute format(
      'revoke truncate, references, trigger, maintain on table %s from anon, authenticated, service_role',
      r.part);
  end loop;
end;
$partitions$;

-- 3. Existing VITALIQ sequences ---------------------------------------------------
revoke select, update, usage on sequence public.audit_log_id_seq, public.invite_attempts_id_seq
  from anon, authenticated, service_role;
