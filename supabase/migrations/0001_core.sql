-- VITALIQ 0001 - core account tables
-- Design source: docs/system-map.html "Core tables" + Figure 3 ERD.
-- Architecture decision: the on-device engine stays the computer of record
-- (Task 03/04). Supabase is a sync, history and sharing STORE. Nothing here
-- recomputes baselines or findings.
--
-- Rules enforced in this file:
--   * RLS on every table. A table with RLS on and no policy denies everything,
--     which is the safe default.
--   * Every row is scoped to one user; every policy filters on auth.uid() first.
--   * Cross-user reads never go through a bare table policy. They go through the
--     audited RPCs in 0003 so NFR-12 (log every access to another person's data)
--     cannot be bypassed.

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------- helpers

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $fn$
begin
  new.updated_at := now();
  return new;
end;
$fn$;

-- ----------------------------------------------------------------- profiles
-- Mirrors auth.users. `id` IS auth.uid(); there is no second user id anywhere.

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  timezone    text not null default 'Asia/Manila',
  locale      text not null default 'en',
  units       text not null default 'metric' check (units in ('metric', 'imperial')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

alter table public.profiles enable row level security;

create policy "profile: owner reads" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy "profile: owner updates" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- No INSERT policy: rows are created by the handle_new_user trigger, not clients.
-- No DELETE policy: account deletion goes through request_account_deletion() in
-- 0003 so the 30-day grace period and audit trail cannot be bypassed (FR-19).

-- ----------------------------------------------------------------- preferences
-- FR-24 appearance, plus language and the notification toggles.
-- `onboarded` replaces the in-memory flag in src/state/app-state.tsx, which is
-- currently lost on every app restart.

create table public.preferences (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  appearance         text not null default 'system'
                       check (appearance in ('light', 'dark', 'system')),
  language           text not null default 'en',
  onboarded          boolean not null default false,
  exam_mode          boolean not null default true,
  morning_summary    boolean not null default true,
  research           boolean not null default false,
  family_monitoring  boolean not null default true,
  -- NFR-29: health-change alerts are deliberately NOT a column here. They
  -- cannot be switched off or paywalled, so there is no toggle to store.
  updated_at         timestamptz not null default now()
);

create trigger preferences_touch before update on public.preferences
  for each row execute function public.touch_updated_at();

alter table public.preferences enable row level security;

create policy "prefs: owner reads" on public.preferences
  for select to authenticated using (user_id = (select auth.uid()));

create policy "prefs: owner inserts" on public.preferences
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "prefs: owner updates" on public.preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- connections
-- One row per data source (FR-1, FR-23).
-- Vendor OAuth tokens are NOT stored in this table. A client can read its own
-- rows, so a refresh token here would be readable by the app bundle. They live
-- in private.vendor_tokens, which has RLS on and no policies at all.

create table public.connections (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  provider      text not null check (provider in (
                  'health_connect', 'healthkit', 'fitbit', 'garmin', 'oura',
                  'vitaliq_watch', 'pedometer')),
  scopes        text[] not null default '{}',
  status        text not null default 'connected'
                  check (status in ('connected', 'revoked', 'error')),
  last_sync_at  timestamptz,
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, provider)
);

create index connections_user_idx on public.connections (user_id);

create trigger connections_touch before update on public.connections
  for each row execute function public.touch_updated_at();

alter table public.connections enable row level security;

create policy "connections: owner reads" on public.connections
  for select to authenticated using (user_id = (select auth.uid()));

create policy "connections: owner inserts" on public.connections
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "connections: owner updates" on public.connections
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "connections: owner deletes" on public.connections
  for delete to authenticated using (user_id = (select auth.uid()));

-- Vendor OAuth tokens, server-side only.
create schema if not exists private;
revoke all on schema private from anon, authenticated;

create table private.vendor_tokens (
  connection_id  uuid primary key references public.connections (id) on delete cascade,
  refresh_token  text not null,
  access_token   text,
  expires_at     timestamptz,
  updated_at     timestamptz not null default now()
);

alter table private.vendor_tokens enable row level security;
-- Intentionally no policies: only service_role (which bypasses RLS) can touch it.

-- ----------------------------------------------------------------- subscriptions
-- FR-27. NFR-29: nothing in this table may gate a safety notification.

create table public.subscriptions (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  plan        text not null default 'free'
                check (plan in ('free', 'plus', 'institutional')),
  period      text check (period in ('monthly', 'yearly')),
  status      text not null default 'active'
                check (status in ('active', 'past_due', 'cancelled', 'trialing')),
  renews_at   timestamptz,
  updated_at  timestamptz not null default now()
);

create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function public.touch_updated_at();

alter table public.subscriptions enable row level security;

-- Read-only to the client on purpose. A client that could write its own plan
-- could grant itself a paid tier, so writes belong to the billing webhook
-- running as service_role.
create policy "subs: owner reads" on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- bootstrap
-- A new auth user gets a profile, preferences and a free subscription in one go.
-- SECURITY DEFINER because the new user has no policy on these tables yet.
-- search_path is pinned so a hostile object in another schema cannot be injected.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
    on conflict (id) do nothing;
  insert into public.preferences (user_id) values (new.id)
    on conflict (user_id) do nothing;
  insert into public.subscriptions (user_id) values (new.id)
    on conflict (user_id) do nothing;
  return new;
end;
$fn$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
