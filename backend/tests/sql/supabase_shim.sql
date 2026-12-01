-- TEST-ONLY stand-ins for the Supabase objects that supabase/migrations/ reference.
--
-- Applied only by the PostgreSQL integration tests, only to a disposable local database, by a
-- local superuser, before the migrations. It makes the real migration files loadable on plain
-- PostgreSQL. It is NOT Supabase: passing tests on top of it says nothing about Supabase's own
-- auth schema, pg_cron, connection pooler or internal roles. See backend/README.md "What was and
-- was not verified".
--
-- Default privileges are NOT set here. They come from one of two labelled profiles applied
-- after this file: tests/sql/profile_hosted.sql (the verified hosted Q18 defaults, the primary
-- profile) or tests/sql/profile_adversarial.sql (a deliberately over-privileged worst case).

-- Supabase roles. `postgres` mirrors the hosted attributes verified in Task 06B-3C
-- (not superuser; CREATEROLE, LOGIN, BYPASSRLS). The migrations run as this role, so object
-- ownership and the creator-specific default ACLs match the hosted project.
do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'postgres') then
    create role postgres login createrole bypassrls nosuperuser;
  end if;
end;
$roles$;

-- Extensions as installed on the hosted project (Q02): pgcrypto and uuid-ossp in `extensions`.
-- 0001's `create extension if not exists "pgcrypto"` therefore finds it and skips, as it will
-- on Supabase.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
grant usage on schema extensions to postgres, anon, authenticated, service_role;

-- Minimal Supabase Auth: auth.users and auth.uid().
create schema if not exists auth;

create table if not exists auth.users (
  id     uuid primary key,
  email  text
);

-- Supabase's auth.uid() reads the request's JWT claims set by PostgREST.
create or replace function auth.uid()
returns uuid
language sql
stable
as $fn$
  select nullif(
    coalesce(
      current_setting('request.jwt.claim.sub', true),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid
$fn$;

grant usage on schema auth to postgres, anon, authenticated, service_role;
grant execute on function auth.uid() to postgres, anon, authenticated, service_role;
-- What the migrations need from auth.users as postgres: the FK (0001), the signup trigger
-- (0001), account purge (0005), and test users created by the harness.
grant select, insert, delete, references, trigger on auth.users to postgres;

-- pg_cron is not installed locally. The harness removes only the CREATE EXTENSION line from
-- 0005; its cron.schedule() calls land on this no-op. Real scheduling is NOT tested.
create schema if not exists cron;

create or replace function cron.schedule(job_name text, schedule text, command text)
returns bigint
language sql
as $fn$ select 0::bigint $fn$;

grant usage on schema cron to postgres;
