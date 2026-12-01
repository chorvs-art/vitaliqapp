-- VITALIQ 0020 - vendor connections (Fitbit, Garmin, Oura): OAuth state and encrypted tokens
--
-- Vendor APIs are pulled by the server (System Map: "OAuth, server pulls the vendor API; tokens
-- live server-side only"). This migration stores what that needs and nothing more:
--
-- 1. oauth_states: one row per started authorisation. The random state and the PKCE verifier are
--    kept on the server, expire after 10 minutes and are used once (deleted on the callback).
-- 2. vendor_tokens: one row per person and vendor. Access and refresh tokens are encrypted by the
--    API before they reach the database (AES-256-GCM, key outside the database, bound to the row's
--    user and provider), so a database dump alone does not reveal them (NFR-9).
-- 3. Neither table is reachable by anon or authenticated in any way. vitaliq_vendor (the API and
--    the worker) works on them with the owner pinned, like the other server roles. The callback
--    comes from a browser without a VITALIQ session, so it looks the state up by its random value
--    through take_oauth_state(), which returns and deletes it in one step.
--
-- Pulled readings are stored through the ingestion path (vitaliq_ingest): consent per provider
-- (0017), stream identity, fingerprint idempotency and the sync time on connections all apply.
--
-- Forward-only. No data is changed by this migration.

create table if not exists public.oauth_states (
  state          text primary key check (length(state) between 32 and 128),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  provider       text not null check (provider in ('fitbit', 'garmin', 'oura')),
  code_verifier  text not null check (length(code_verifier) between 43 and 128),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '10 minutes'
);

create index if not exists oauth_states_user_idx on public.oauth_states (user_id);

create table if not exists public.vendor_tokens (
  user_id            uuid not null references public.profiles (id) on delete cascade,
  provider           text not null check (provider in ('fitbit', 'garmin', 'oura')),
  access_token_enc   bytea not null,
  refresh_token_enc  bytea,
  expires_at         timestamptz,
  scopes             text[] not null default '{}',
  external_user_id   text,
  last_pull_at       timestamptz,
  last_error         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (user_id, provider)
);

alter table public.oauth_states enable row level security;
alter table public.vendor_tokens enable row level security;
revoke all on table public.oauth_states, public.vendor_tokens from public, anon, authenticated;

do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_vendor') then
    create role vitaliq_vendor nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_vendor;
grant execute on function public.ingest_owner_id() to vitaliq_vendor;

grant select, insert, delete on public.oauth_states to vitaliq_vendor;
create policy "oauth_states: vendor owner" on public.oauth_states
  for all to vitaliq_vendor
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

grant select, insert, update, delete on public.vendor_tokens to vitaliq_vendor;
create policy "vendor_tokens: vendor owner" on public.vendor_tokens
  for all to vitaliq_vendor
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

-- The worker lists who has a vendor connection (no token columns).
grant select (user_id, provider, last_pull_at) on public.vendor_tokens to vitaliq_worker;
create policy "vendor_tokens: worker lists" on public.vendor_tokens
  for select to vitaliq_worker using (true);

-- Callback without a session: find the state by its secret value, once, and only if unexpired.
create or replace function public.take_oauth_state(p_state text)
returns table (user_id uuid, provider text, code_verifier text)
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  delete from public.oauth_states s where s.expires_at < now();
  return query
    delete from public.oauth_states s
    where s.state = p_state and s.expires_at >= now()
    returning s.user_id, s.provider, s.code_verifier;
end;
$fn$;

revoke all on function public.take_oauth_state(text) from public, anon, authenticated;
grant execute on function public.take_oauth_state(text) to vitaliq_vendor;
