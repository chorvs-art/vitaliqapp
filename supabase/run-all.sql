-- VITALIQ - all migrations, concatenated in order.
--
-- Convenience script. The authoritative files are the individual migrations
-- in supabase/migrations/. Edit those, then regenerate this.
--
-- PART 1 (schema + grants) is transactional: all of it applies or none does.
-- PART 2 (retention jobs) is separate because it needs pg_cron. Skip it if
-- pg_cron is unavailable - the app works without it.
--
-- ALREADY RUN 0001-0004? Then run 0006_grants.sql ON ITS OWN. Without it
-- every table answers 42501 "permission denied", because RLS policies and
-- table GRANTs are separate layers and 0001-0004 only set up the policies.

-- ######################### PART 1: SCHEMA + GRANTS #########################

begin;

-- ========================================================================
-- 0001_core.sql
-- ========================================================================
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

-- ========================================================================
-- 0002_health_data.sql
-- ========================================================================
-- VITALIQ 0002 - health data store
--
-- Volume note from docs/system-map.html: intraday heart rate is the driver,
-- ~105,000 rows per student per year against ~2,900 for the daily summaries.
-- So `readings` is partitioned by month and nothing in the app reads from it
-- directly. Charts read `daily_metrics`. That single rule is what keeps a
-- 90-day trend cheap at any size (FR-12).
--
-- Metric keys are stored EXACTLY as the app's HealthMetricKey union spells them
-- (src/health/health-data.types.ts). camelCase in SQL is unusual, but a
-- translation layer between the engine and the store is a silent-mismatch bug
-- waiting to happen, and HEALTH_METRICS is the single source of truth.

create domain public.metric_key as text
  check (value in (
    'restingHeartRate',
    'heartRate',
    'hrvRmssd',
    'respiratoryRate',
    'skinTemperature',
    'sleepSession',
    'steps'
  ));

-- ----------------------------------------------------------------- readings
-- The hot table. Partitioned by month on measured_at.

create table public.readings (
  id           uuid not null default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  metric       public.metric_key not null,
  value        double precision,          -- NULL means missing. Never 0, never interpolated (FR-4).
  unit         text not null,
  -- The engine's NormalizedReading carries start AND end. An instantaneous
  -- reading has start === end, but a sleep session spans hours, so dropping
  -- `start` would lose the duration. measured_at is the end instant, which is
  -- what the reading is dated by.
  measured_at  timestamptz not null,
  started_at   timestamptz,
  source       text not null,             -- provider that supplied it
  device       text,                      -- recording device, when known
  provenance   text not null default 'unknown'
                 check (provenance in ('wearable', 'manual', 'unknown')),
  quality      text not null default 'ok'
                 check (quality in ('ok', 'implausible', 'synthetic', 'manual', 'off_wrist')),
  external_id  text,                      -- vendor record id, for de-duplication (FR-22)
  created_at   timestamptz not null default now(),
  primary key (id, measured_at)
) partition by range (measured_at);

-- FR-22: backfilled readings must not duplicate. The same metric from the same
-- source at the same instant is one reading. Unique keys on a partitioned table
-- must contain the partition column, and measured_at is in it.
create unique index readings_dedup_idx
  on public.readings (user_id, metric, source, measured_at);

create index readings_user_metric_idx
  on public.readings (user_id, metric, measured_at desc);

alter table public.readings enable row level security;

create policy "readings: owner reads" on public.readings
  for select to authenticated using (user_id = (select auth.uid()));

create policy "readings: owner inserts" on public.readings
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "readings: owner deletes" on public.readings
  for delete to authenticated using (user_id = (select auth.uid()));

-- No UPDATE policy: a measurement is a fact. Corrections arrive as a new row
-- from the source, and the dedup index decides which one wins.

-- Partition management. Creating a month is idempotent so the cron job in 0006
-- and a manual call cannot collide.
create or replace function public.ensure_readings_partition(p_month date)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_name  text := format('readings_%s', to_char(v_start, 'YYYY_MM'));
begin
  if not exists (select 1 from pg_class where relname = v_name) then
    execute format(
      'create table public.%I partition of public.readings for values from (%L) to (%L)',
      v_name, v_start, v_end
    );
  end if;
end;
$fn$;

-- Pre-create the current month plus twelve ahead, and three behind for backfill.
do $seed$
declare
  i int;
begin
  for i in -3 .. 12 loop
    perform public.ensure_readings_partition((date_trunc('month', now()) + (i || ' month')::interval)::date);
  end loop;
end;
$seed$;

-- ----------------------------------------------------------------- daily_metrics
-- One row per metric per day, already rolled up. EVERY chart reads this.
-- Written by the device after the on-device engine runs (architecture decision:
-- engine stays on-device), which is why there is an owner INSERT/UPDATE policy
-- here but not on readings.

create table public.daily_metrics (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  metric        public.metric_key not null,
  day           date not null,
  value         double precision,        -- NULL = no data that day. Stays a gap (FR-4).
  unit          text not null,
  sample_count  integer not null default 0,
  quality       text not null default 'ok',
  updated_at    timestamptz not null default now(),
  primary key (user_id, metric, day)
);

create index daily_metrics_user_day_idx
  on public.daily_metrics (user_id, day desc);

create trigger daily_metrics_touch before update on public.daily_metrics
  for each row execute function public.touch_updated_at();

alter table public.daily_metrics enable row level security;

create policy "daily: owner reads" on public.daily_metrics
  for select to authenticated using (user_id = (select auth.uid()));

create policy "daily: owner inserts" on public.daily_metrics
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "daily: owner updates" on public.daily_metrics
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- baselines
-- Mirrors the engine's BaselineResult (src/health/intelligence/). The app's
-- method is median/MAD over a 21-day window with >=14 valid days, which differs
-- from the System Map's mean/SD over 42 days. Both are stored so the difference
-- stays visible instead of being flattened (see alignment doc section 4).

-- Keyed on stream_id, NOT on metric. The engine can produce several streams for
-- one metric - sleep has two measurement bases, and two devices recording the
-- same metric are two streams that are never merged into a shared baseline.
-- Keying on (user_id, metric) would silently discard all but one of them.
create table public.baselines (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  stream_id      text not null,
  metric         public.metric_key not null,
  basis          text not null,
  unit           text not null,
  -- Exactly the engine's BaselineStatus union (src/health/intelligence/types.ts).
  status         text not null check (status in
                   ('baseline_ready', 'insufficient_data',
                    'unscorable_baseline', 'not_baseline_eligible')),
  median         double precision,
  mad            double precision,
  valid_days     integer not null default 0,
  required_days  integer not null,
  window_start   date,
  window_end     date,
  reason         text,
  computed_at    timestamptz not null default now(),
  primary key (user_id, stream_id)
);

create index baselines_user_metric_idx on public.baselines (user_id, metric);

alter table public.baselines enable row level security;

create policy "baselines: owner reads" on public.baselines
  for select to authenticated using (user_id = (select auth.uid()));

create policy "baselines: owner writes" on public.baselines
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "baselines: owner updates" on public.baselines
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- findings
-- A detected deviation or pattern (FR-7, FR-8). Produced on-device.

create table public.findings (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         text not null check (kind in
                 ('deviation', 'co_occurrence', 'persistence', 'no_findings')),
  metrics      public.metric_key[] not null default '{}',
  direction    text check (direction in ('above', 'below', 'mixed')),
  magnitude    double precision,
  first_seen   date not null,
  last_seen    date not null,
  persistence  text,
  -- The engine's IntelligenceReport item, kept verbatim so derivedFrom links
  -- survive the round trip and nothing has to be recomputed to display it.
  payload      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  unique (user_id, kind, metrics, first_seen)
);

create index findings_user_seen_idx
  on public.findings (user_id, last_seen desc);

alter table public.findings enable row level security;

create policy "findings: owner reads" on public.findings
  for select to authenticated using (user_id = (select auth.uid()));

create policy "findings: owner writes" on public.findings
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "findings: owner updates" on public.findings
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- explanations
-- "Cache the explanation, not the prompt" (system-map.html). One per finding,
-- versioned, with the safety-gate verdict (FR-10, NFR-20).

create table public.explanations (
  finding_id      uuid primary key references public.findings (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  text            text not null,
  engine          text not null default 'deterministic',
  engine_version  text not null,
  prompt_version  text,
  gate_verdict    text not null check (gate_verdict in ('passed', 'withheld')),
  reference_ids   text[] not null default '{}',
  created_at      timestamptz not null default now()
);

alter table public.explanations enable row level security;

create policy "explanations: owner reads" on public.explanations
  for select to authenticated using (user_id = (select auth.uid()));

create policy "explanations: owner writes" on public.explanations
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- kb_chunks
-- Curated reference text (R01-R07 and future additions). Shared, not per user:
-- the only table in this schema that is not user-scoped.

create table public.kb_chunks (
  id          uuid primary key default gen_random_uuid(),
  source_ref  text not null,
  title       text not null,
  text        text not null,
  url         text,
  created_at  timestamptz not null default now()
);

alter table public.kb_chunks enable row level security;

-- Readable by any signed-in user, writable by no one (curation is a migration
-- or a service_role job, never a client).
create policy "kb: signed-in reads" on public.kb_chunks
  for select to authenticated using (true);

-- ========================================================================
-- 0003_sharing.sql
-- ========================================================================
-- VITALIQ 0003 - family sharing, invites, audit log
--
-- This is the security-critical migration. Three rules shape it:
--
--  1. NFR-27: invite codes are issued and checked SERVER-SIDE. The client never
--     generates a code and never validates one. Today's app does both in
--     src/components/invite-sheet.tsx, which is why FR-26 is UI-only.
--  2. NFR-12: every access to another person's health data is logged. A viewer
--     therefore gets NO direct select policy on the owner's data. Reads go
--     through SECURITY DEFINER RPCs that write audit_log in the same
--     transaction, so the read and its log entry cannot come apart.
--  3. FR-16 / NFR-14: sharing is opt-in per metric and revocable at any time.
--     Revocation is immediate because every RPC re-checks the share.

-- ----------------------------------------------------------------- shares
-- Joins users to users: the same row decides what your family sees of you.

create table public.shares (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  viewer_id   uuid not null references public.profiles (id) on delete cascade,
  metrics     public.metric_key[] not null default '{}',
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  constraint shares_no_self check (owner_id <> viewer_id)
);

-- One live share per pair. A revoked one can coexist with a new grant.
create unique index shares_live_pair_idx
  on public.shares (owner_id, viewer_id)
  where revoked_at is null;

create index shares_viewer_idx on public.shares (viewer_id) where revoked_at is null;

alter table public.shares enable row level security;

-- Both sides may SEE the grant exists - the viewer has to be able to list whose
-- data they can open, and the owner has to be able to audit who can see theirs.
-- Seeing the row is not seeing the health data.
create policy "shares: owner or viewer reads" on public.shares
  for select to authenticated
  using (owner_id = (select auth.uid()) or viewer_id = (select auth.uid()));

-- Only the OWNER changes a share, and only to narrow or revoke it. There is no
-- insert policy: shares are created by redeem_invite() alone, so a client
-- cannot grant itself access to someone else's data by inserting a row.
create policy "shares: owner updates" on public.shares
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- ----------------------------------------------------------------- invites
-- FR-25, FR-26: a short code, single-use, expiring, cancellable.

create table public.invites (
  code        text primary key,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  metrics     public.metric_key[] not null default '{}',
  label       text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references public.profiles (id) on delete set null,
  revoked_at  timestamptz
);

create index invites_owner_idx on public.invites (owner_id, created_at desc);

alter table public.invites enable row level security;

-- The OWNER can read their own codes (to show them in the UI). Nobody else can
-- read this table at all - a viewer must not be able to enumerate live codes.
-- Redemption happens inside a SECURITY DEFINER function, which bypasses RLS.
create policy "invites: owner reads" on public.invites
  for select to authenticated using (owner_id = (select auth.uid()));

-- No insert/update/delete policies: issue_invite() and revoke_invite() own them.

-- Brute-force protection for code redemption. Codes are short enough to be
-- typed by a person, so they are short enough to be guessed by a script.
create table public.invite_attempts (
  id          bigserial primary key,
  actor_id    uuid not null references public.profiles (id) on delete cascade,
  attempted   text not null,
  succeeded   boolean not null,
  at          timestamptz not null default now()
);

create index invite_attempts_actor_idx on public.invite_attempts (actor_id, at desc);

alter table public.invite_attempts enable row level security;
-- No policies: written only by redeem_invite(), read only by service_role.

-- ----------------------------------------------------------------- audit_log
-- NFR-12. Append only: no update or delete policy exists, for anyone.
-- Survives account deletion in anonymised form (retention table, 0006).

create table public.audit_log (
  id          bigserial primary key,
  actor_id    uuid references public.profiles (id) on delete set null,
  subject_id  uuid references public.profiles (id) on delete set null,
  action      text not null,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);

create index audit_log_subject_idx on public.audit_log (subject_id, at desc);
create index audit_log_actor_idx   on public.audit_log (actor_id, at desc);

alter table public.audit_log enable row level security;

-- A student can read the log of who looked at THEIR data. That is the point of
-- keeping it. They cannot read logs about other people, and cannot write at all.
create policy "audit: subject reads" on public.audit_log
  for select to authenticated using (subject_id = (select auth.uid()));

-- ----------------------------------------------------------------- RPCs

-- Codes avoid I, O, 0 and 1 so a student reading one aloud is not ambiguous.
-- 8 chars from a 32-symbol alphabet is ~1.1e12 combinations, and every code
-- also expires, is single-use and is revocable.
create or replace function public.generate_invite_code()
returns text
language plpgsql
as $fn$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  out_code text := '';
  i int;
begin
  for i in 1 .. 8 loop
    out_code := out_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return out_code;
end;
$fn$;

-- Issue a code. Returns the code so the owner can hand it over.
create or replace function public.issue_invite(
  p_metrics public.metric_key[],
  p_label   text default null,
  p_ttl     interval default interval '7 days'
)
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := auth.uid();
  v_code  text;
  v_live  int;
  v_tries int := 0;
begin
  if v_owner is null then
    raise exception 'not authenticated';
  end if;

  -- Cap live codes per owner. Without this, one account can mint codes forever.
  select count(*) into v_live
  from public.invites
  where owner_id = v_owner
    and used_at is null
    and revoked_at is null
    and expires_at > now();

  if v_live >= 10 then
    raise exception 'too many active invite codes';
  end if;

  -- An invite that grants nothing is a UX trap, not a feature.
  if p_metrics is null or array_length(p_metrics, 1) is null then
    raise exception 'an invite must grant at least one metric';
  end if;

  loop
    v_code := public.generate_invite_code();
    v_tries := v_tries + 1;
    begin
      insert into public.invites (code, owner_id, metrics, label, expires_at)
      values (v_code, v_owner, p_metrics, p_label, now() + p_ttl);
      exit;
    exception when unique_violation then
      if v_tries >= 5 then
        raise exception 'could not allocate an invite code';
      end if;
    end;
  end loop;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_owner, v_owner, 'invite.issued', jsonb_build_object('metrics', p_metrics));

  return query select v_code, (now() + p_ttl);
end;
$fn$;

-- Redeem a code. Creates the share. Single-use and rate limited.
create or replace function public.redeem_invite(p_code text)
returns table (owner_id uuid, metrics public.metric_key[])
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor  uuid := auth.uid();
  v_code   text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_recent int;
  v_inv    public.invites;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  -- Rate limit: 10 failed attempts in 15 minutes stops this account trying more.
  select count(*) into v_recent
  from public.invite_attempts
  where actor_id = v_actor
    and succeeded = false
    and at > now() - interval '15 minutes';

  if v_recent >= 10 then
    raise exception 'too many attempts, try again later';
  end if;

  select * into v_inv
  from public.invites
  where code = v_code
    and used_at is null
    and revoked_at is null
    and expires_at > now()
  for update;

  -- One generic failure for every reason, so a caller cannot use the error text
  -- to tell "no such code" from "expired" and map out which codes exist.
  if v_inv.code is null or v_inv.owner_id = v_actor then
    insert into public.invite_attempts (actor_id, attempted, succeeded)
    values (v_actor, v_code, false);
    raise exception 'that code is not valid';
  end if;

  update public.invites
  set used_at = now(), used_by = v_actor
  where code = v_inv.code;

  insert into public.shares (owner_id, viewer_id, metrics)
  values (v_inv.owner_id, v_actor, v_inv.metrics)
  on conflict (owner_id, viewer_id) where revoked_at is null
  do update set metrics = excluded.metrics;

  insert into public.invite_attempts (actor_id, attempted, succeeded)
  values (v_actor, v_code, true);

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, v_inv.owner_id, 'invite.redeemed',
          jsonb_build_object('metrics', v_inv.metrics));

  return query select v_inv.owner_id, v_inv.metrics;
end;
$fn$;

create or replace function public.revoke_invite(p_code text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception 'not authenticated';
  end if;

  update public.invites
  set revoked_at = now()
  where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
    and owner_id = v_owner
    and revoked_at is null;

  insert into public.audit_log (actor_id, subject_id, action)
  values (v_owner, v_owner, 'invite.revoked');
end;
$fn$;

-- The audited read path. A viewer calls this instead of selecting the owner's
-- rows, because there is no policy that would let them select those rows.
create or replace function public.get_shared_daily_metrics(
  p_owner uuid,
  p_from  date default (current_date - 90),
  p_to    date default current_date
)
returns table (metric public.metric_key, day date, value double precision, unit text)
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor   uuid := auth.uid();
  v_metrics public.metric_key[];
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  -- Re-checked on every call, so a revoke takes effect immediately (NFR-14).
  select s.metrics into v_metrics
  from public.shares s
  where s.owner_id = p_owner
    and s.viewer_id = v_actor
    and s.revoked_at is null;

  if v_metrics is null then
    raise exception 'no active share';
  end if;

  -- The log is written in the same transaction as the read. If the read happens,
  -- the log entry happens. (NFR-12)
  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, p_owner, 'shared.daily_metrics.read',
          jsonb_build_object('from', p_from, 'to', p_to, 'metrics', v_metrics));

  return query
    select d.metric, d.day, d.value, d.unit
    from public.daily_metrics d
    where d.user_id = p_owner
      and d.metric = any (v_metrics)   -- only the metrics actually granted
      and d.day between p_from and p_to
    order by d.day desc;
end;
$fn$;

create or replace function public.revoke_share(p_share_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_owner uuid;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  -- Either side may walk away from a share.
  update public.shares
  set revoked_at = now()
  where id = p_share_id
    and revoked_at is null
    and (owner_id = v_actor or viewer_id = v_actor)
  returning owner_id into v_owner;

  if v_owner is null then
    raise exception 'no such share';
  end if;

  insert into public.audit_log (actor_id, subject_id, action)
  values (v_actor, v_owner, 'share.revoked');
end;
$fn$;

-- FR-19: delete my account, with the documented 30-day grace period.
create table public.deletion_requests (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  requested_at timestamptz not null default now(),
  purge_after  timestamptz not null,
  cancelled_at timestamptz
);

alter table public.deletion_requests enable row level security;

create policy "deletion: owner reads" on public.deletion_requests
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_when  timestamptz := now() + interval '30 days';
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  insert into public.deletion_requests (user_id, purge_after)
  values (v_actor, v_when)
  on conflict (user_id) do update
    set purge_after = v_when, requested_at = now(), cancelled_at = null;

  -- Revoke every share immediately. Waiting 30 days to stop family seeing your
  -- data after you asked to be deleted would be the wrong way round.
  update public.shares set revoked_at = now()
  where (owner_id = v_actor or viewer_id = v_actor) and revoked_at is null;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, v_actor, 'account.deletion_requested',
          jsonb_build_object('purge_after', v_when));

  return v_when;
end;
$fn$;

create or replace function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  update public.deletion_requests
  set cancelled_at = now()
  where user_id = v_actor and cancelled_at is null;

  insert into public.audit_log (actor_id, subject_id, action)
  values (v_actor, v_actor, 'account.deletion_cancelled');
end;
$fn$;

-- Lock down execution: only signed-in users may call these, never anon.
revoke all on function public.issue_invite(public.metric_key[], text, interval) from public, anon;
revoke all on function public.redeem_invite(text) from public, anon;
revoke all on function public.revoke_invite(text) from public, anon;
revoke all on function public.get_shared_daily_metrics(uuid, date, date) from public, anon;
revoke all on function public.revoke_share(uuid) from public, anon;
revoke all on function public.request_account_deletion() from public, anon;
revoke all on function public.cancel_account_deletion() from public, anon;

grant execute on function public.issue_invite(public.metric_key[], text, interval) to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;
grant execute on function public.revoke_invite(text) to authenticated;
grant execute on function public.get_shared_daily_metrics(uuid, date, date) to authenticated;
grant execute on function public.revoke_share(uuid) to authenticated;
grant execute on function public.request_account_deletion() to authenticated;
grant execute on function public.cancel_account_deletion() to authenticated;

-- generate_invite_code is an internal helper. No client ever calls it directly;
-- a client that could would be able to mint codes outside issue_invite's caps.
revoke all on function public.generate_invite_code() from public, anon, authenticated;

-- ========================================================================
-- 0004_notifications.sql
-- ========================================================================
-- VITALIQ 0004 - notification delivery
--
-- FR-14: health-change notifications are delivered and CANNOT be switched off
-- or paywalled. NFR-29: nothing a subscription gates may be a safety feature.
-- Both are enforced structurally here, not by a comment:
--   * There is no per-user "health alerts off" flag anywhere (see 0001).
--   * enqueue_notification() never consults public.subscriptions.

-- Expo push tokens. One row per device, so a student with a phone and a tablet
-- gets both. Tokens are device identifiers, not secrets, but they are still
-- user-scoped and RLS-protected.
create table public.push_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  token       text not null unique,
  platform    text not null check (platform in ('ios', 'android', 'web')),
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

create index push_tokens_user_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

create policy "push: owner reads" on public.push_tokens
  for select to authenticated using (user_id = (select auth.uid()));

create policy "push: owner inserts" on public.push_tokens
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "push: owner updates" on public.push_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "push: owner deletes" on public.push_tokens
  for delete to authenticated using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- notifications
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  finding_id  uuid references public.findings (id) on delete set null,
  kind        text not null check (kind in
                ('health_change', 'morning_summary', 'family', 'system')),
  title       text not null,
  body        text not null,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  read_at     timestamptz,
  -- Delivery bookkeeping, so a failed push is visible instead of silent.
  delivery    text not null default 'pending'
                check (delivery in ('pending', 'sent', 'failed', 'skipped')),
  delivery_error text
);

create index notifications_user_idx
  on public.notifications (user_id, created_at desc);

create index notifications_pending_idx
  on public.notifications (delivery, created_at)
  where delivery = 'pending';

alter table public.notifications enable row level security;

create policy "notifications: owner reads" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));

-- The owner may mark one read. They may NOT insert: a client that could insert
-- its own notifications could also fake a health alert.
create policy "notifications: owner marks read" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Called by the device after the on-device engine produces a finding, and by
-- any future server worker. SECURITY DEFINER so the insert policy above can
-- stay absent for clients.
--
-- It deliberately does not look at public.subscriptions. A health_change
-- notification is produced for a free account exactly as for a paid one.
create or replace function public.enqueue_notification(
  p_kind       text,
  p_title      text,
  p_body       text,
  p_finding_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_id    uuid;
  v_muted boolean;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  if p_kind not in ('health_change', 'morning_summary', 'family', 'system') then
    raise exception 'unknown notification kind';
  end if;

  -- A finding, if given, must belong to the caller. Without this check a caller
  -- could attach someone else's finding id to their own notification.
  if p_finding_id is not null
     and not exists (select 1 from public.findings f
                     where f.id = p_finding_id and f.user_id = v_actor) then
    raise exception 'unknown finding';
  end if;

  -- Only the optional kinds respect a preference. health_change and system
  -- are never muted - that is FR-14.
  if p_kind = 'morning_summary' then
    select not morning_summary into v_muted
    from public.preferences where user_id = v_actor;
    if coalesce(v_muted, false) then
      insert into public.notifications (user_id, finding_id, kind, title, body, delivery)
      values (v_actor, p_finding_id, p_kind, p_title, p_body, 'skipped')
      returning id into v_id;
      return v_id;
    end if;
  end if;

  insert into public.notifications (user_id, finding_id, kind, title, body)
  values (v_actor, p_finding_id, p_kind, p_title, p_body)
  returning id into v_id;

  return v_id;
end;
$fn$;

revoke all on function public.enqueue_notification(text, text, text, uuid) from public, anon;
grant execute on function public.enqueue_notification(text, text, text, uuid) to authenticated;

-- ========================================================================
-- 0006_grants.sql
-- ========================================================================
-- VITALIQ 0006 - table privileges
--
-- Why this migration exists: RLS and GRANTs are two independent layers, and
-- 0001-0004 only set up the first one.
--
--   GRANT decides whether a role may attempt an operation at all.
--   RLS decides which rows that operation may touch.
--
-- Without a GRANT, Postgres rejects the statement with 42501 before any policy
-- is consulted. That is what happened on the first run of these migrations:
-- every table returned "permission denied", because this project does not carry
-- the blanket ALTER DEFAULT PRIVILEGES that older Supabase templates applied.
--
-- Fixing it with a blanket "grant all on all tables to anon, authenticated"
-- would work and would be wrong. Each grant below is the narrowest set that the
-- matching RLS policies in 0001-0004 can actually use, so a bug in a policy
-- cannot be widened by an over-broad grant (checklist C2, least privilege).
--
-- `anon` is granted NOTHING. There is no anonymous access to any table in this
-- app: a student who has not signed in uses the on-device engine, which never
-- touches the network.

-- Schema access. Without USAGE, the grants below are unreachable.
grant usage on schema public to authenticated;

-- Belt and braces: make sure nothing anonymous is readable, whatever a future
-- migration or a dashboard click might add.
revoke all on all tables in schema public from anon;

-- ----------------------------------------------------------------- account
-- profiles: read and update own row. No insert (the handle_new_user trigger
-- owns that), no delete (request_account_deletion() owns that).
grant select, update                         on public.profiles           to authenticated;

grant select, insert, update                 on public.preferences        to authenticated;

grant select, insert, update, delete         on public.connections        to authenticated;

-- ----------------------------------------------------------------- health data
-- readings: no UPDATE. A measurement is a fact; corrections arrive as a new row
-- and the dedup index decides which wins. The policy set in 0002 matches.
grant select, insert, delete                 on public.readings           to authenticated;

grant select, insert, update                 on public.daily_metrics      to authenticated;
grant select, insert, update                 on public.baselines          to authenticated;
grant select, insert, update                 on public.findings           to authenticated;

-- explanations: insert-once, never rewritten (NFR-20 reproducibility).
grant select, insert                         on public.explanations       to authenticated;

-- kb_chunks: shared reference text. Read-only to everyone signed in; curation
-- is a migration or a service_role job.
grant select                                 on public.kb_chunks          to authenticated;

-- ----------------------------------------------------------------- sharing
-- shares: SELECT so both sides can see the grant exists, UPDATE so the owner
-- can narrow or revoke it. No INSERT - only redeem_invite() creates a share,
-- which is what stops a client granting itself access to someone else's data.
grant select, update                         on public.shares             to authenticated;

-- invites: SELECT only, and the policy limits it to the owner's own codes.
-- Issuing and revoking go through the RPCs so the caps and audit entries
-- cannot be bypassed (NFR-27).
grant select                                 on public.invites            to authenticated;

-- audit_log: SELECT only, and the policy limits it to rows where the student is
-- the subject. Append-only for everyone - there is no INSERT grant even for the
-- owner, because entries are written by SECURITY DEFINER functions (NFR-12).
grant select                                 on public.audit_log          to authenticated;

-- invite_attempts: deliberately NO grant. It is written only by redeem_invite()
-- running as its owner. A client that could read it could see which codes have
-- been tried; a client that could write it could clear its own rate limit.

-- ----------------------------------------------------------------- notifications
-- notifications: SELECT plus UPDATE (to mark one read). No INSERT: a client
-- that could insert could fake a health alert (FR-14).
grant select, update                         on public.notifications      to authenticated;

grant select, insert, update, delete         on public.push_tokens        to authenticated;

-- ----------------------------------------------------------------- billing / account closure
-- Both read-only. Writes belong to the billing webhook and to the deletion
-- RPCs, all of which run with elevated rights.
grant select                                 on public.subscriptions      to authenticated;
grant select                                 on public.deletion_requests  to authenticated;

-- ----------------------------------------------------------------- sequences
-- audit_log and invite_attempts use bigserial, but authenticated never inserts
-- into them directly, so their sequences stay ungranted on purpose. The
-- SECURITY DEFINER functions that do insert run as the owner.

-- ----------------------------------------------------------------- verification
-- After running this, the following should return no rows. Anything it lists is
-- a table an anonymous caller can reach, which should never happen here.
--
--   select table_name, privilege_type
--   from information_schema.role_table_grants
--   where grantee = 'anon' and table_schema = 'public';
--
-- And this lists any public table still without RLS - also expected to be empty:
--
--   select tablename from pg_tables
--   where schemaname = 'public' and not rowsecurity;

commit;

-- ##################### PART 2: RETENTION (pg_cron) #####################
-- Run only after PART 1 has committed.

-- ========================================================================
-- 0005_retention.sql
-- ========================================================================
-- VITALIQ 0005 - retention and scheduled maintenance
--
-- Implements the retention table from docs/system-map.html:
--
--   Intraday readings   90 days   downsampled to hourly, originals dropped
--   Daily rollups       account lifetime
--   Findings/expl.      account lifetime, deleted with the account
--   Audit log           2 years, survives deletion in anonymised form
--   Deleted account     30-day grace, then purged
--
-- pg_cron must be enabled on the project (Supabase: Database > Extensions).
-- Every job is idempotent, so a missed run is caught up by the next one.

create extension if not exists pg_cron;

-- ---------------------------------------------------- 90-day downsample (FR-4 safe)
-- Intraday rows older than 90 days collapse to one row per metric per hour.
-- The hourly row keeps a real measured value - nothing is interpolated and a
-- gap stays a gap, because an hour with no samples produces no row at all.
create or replace function public.downsample_old_readings()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_cutoff timestamptz := now() - interval '90 days';
  v_rows   integer := 0;
begin
  with hourly as (
    select
      user_id,
      metric,
      source,
      date_trunc('hour', measured_at)         as hour_at,
      avg(value) filter (where value is not null) as avg_value,
      min(unit)                                as unit,
      count(*) filter (where value is not null) as n
    from public.readings
    where measured_at < v_cutoff
      and measured_at <> date_trunc('hour', measured_at)  -- already-hourly rows are left alone
    group by user_id, metric, source, date_trunc('hour', measured_at)
    having count(*) filter (where value is not null) > 0
  ),
  inserted as (
    insert into public.readings
      (user_id, metric, value, unit, measured_at, source, provenance, quality)
    select user_id, metric, avg_value, unit, hour_at, source, 'unknown', 'ok'
    from hourly
    on conflict (user_id, metric, source, measured_at) do nothing
    returning 1
  )
  select count(*) into v_rows from inserted;

  -- Drop the fine-grained originals only after their hourly replacement exists.
  delete from public.readings
  where measured_at < v_cutoff
    and measured_at <> date_trunc('hour', measured_at);

  return v_rows;
end;
$fn$;

-- ---------------------------------------------------- audit log, 2 years
-- The entry survives, the identities do not. Anonymised, not deleted, so a
-- pattern of access stays auditable without naming anyone (NFR-12).
create or replace function public.anonymise_old_audit()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_rows integer;
begin
  update public.audit_log
  set actor_id = null, subject_id = null, detail = '{}'::jsonb
  where at < now() - interval '2 years'
    and (actor_id is not null or subject_id is not null);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$fn$;

-- ---------------------------------------------------- purge deleted accounts
-- FR-19: 30-day grace, then purged. Deleting the auth user cascades through
-- profiles into every user-scoped table. audit_log uses ON DELETE SET NULL, so
-- the log survives anonymised, exactly as the retention table requires.
create or replace function public.purge_expired_accounts()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_rows integer := 0;
  r record;
begin
  for r in
    select user_id from public.deletion_requests
    where cancelled_at is null and purge_after < now()
  loop
    insert into public.audit_log (actor_id, subject_id, action)
    values (null, null, 'account.purged');

    delete from auth.users where id = r.user_id;
    v_rows := v_rows + 1;
  end loop;
  return v_rows;
end;
$fn$;

-- ---------------------------------------------------- partition upkeep
create or replace function public.maintain_readings_partitions()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  i int;
begin
  -- Always keep three months of headroom ahead of today.
  for i in 0 .. 3 loop
    perform public.ensure_readings_partition(
      (date_trunc('month', now()) + (i || ' month')::interval)::date);
  end loop;
end;
$fn$;

-- ---------------------------------------------------- schedule
-- Times are UTC. 18:00-19:00 UTC is 02:00-03:00 Asia/Manila, which is the
-- quiet window for a Philippine student cohort.
select cron.schedule('vitaliq-downsample',   '0 18 * * *', 'select public.downsample_old_readings();');
select cron.schedule('vitaliq-audit-anon',   '30 18 * * 0', 'select public.anonymise_old_audit();');
select cron.schedule('vitaliq-purge',        '0 19 * * *',  'select public.purge_expired_accounts();');
select cron.schedule('vitaliq-partitions',   '0 17 28 * *', 'select public.maintain_readings_partitions();');

revoke all on function public.downsample_old_readings()     from public, anon, authenticated;
revoke all on function public.anonymise_old_audit()         from public, anon, authenticated;
revoke all on function public.purge_expired_accounts()      from public, anon, authenticated;
revoke all on function public.maintain_readings_partitions() from public, anon, authenticated;
revoke all on function public.ensure_readings_partition(date) from public, anon, authenticated;
