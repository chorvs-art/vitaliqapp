-- VITALIQ 0014 - server-side nightly processing (deterministic, no AI)
--
-- Storage and a least-privilege role for the nightly worker (backend/app/processing,
-- backend/app/worker.py): per-stream daily values, 42-day mean/SD baselines, findings,
-- deterministic explanations, health-change notifications, run bookkeeping and data gaps.
--
-- 1. daily_stream_metrics: one value per user, stream, measurement basis and local day. The
--    existing daily_metrics table is keyed by (user, metric, day), which would merge streams from
--    different devices or apps, so it is left as it is (mobile sharing still reads it) and the
--    server writes here instead. Rows are kept for the life of the account (cascade on delete).
-- 2. baselines / findings gain columns saying which engine wrote them, so the server's mean/SD
--    results are never confused with the mobile median/MAD ones.
-- 3. processing_runs and data_gaps: one row per user and evaluated day; a day with no reading on
--    a stream is recorded as a gap, never filled (FR-4).
-- 4. vitaliq_worker: NOLOGIN, NOINHERIT, NOBYPASSRLS. Like vitaliq_ingest, every per-user
--    transaction pins the owner with set_config('vitaliq.owner_id', ..., true) and the policies
--    below confine it to that owner. Without an owner it can only list user ids and time zones
--    (to schedule 03:00 local) and earlier run days. It cannot delete anything and has no access
--    to sharing, invites, preferences, push tokens or audit data.
--
-- Forward-only. No DROP TABLE, DELETE, UPDATE or TRUNCATE of existing data.

-- ----------------------------------------------------------------- 1. per-stream daily values
create table if not exists public.daily_stream_metrics (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  series_id     text not null,
  stream_key    text not null,
  metric        public.metric_key not null,
  basis         text not null,
  day           date not null,
  value         double precision not null check (value not in ('NaN', 'Infinity', '-Infinity')),
  unit          text not null,
  sample_count  integer not null check (sample_count > 0),
  computed_at   timestamptz not null default now(),
  primary key (user_id, series_id, day)
);

create index if not exists daily_stream_metrics_user_metric_day_idx
  on public.daily_stream_metrics (user_id, metric, day desc);

alter table public.daily_stream_metrics enable row level security;
revoke all on table public.daily_stream_metrics from public, anon, authenticated;
grant select on table public.daily_stream_metrics to authenticated;

create policy "daily_stream: owner reads" on public.daily_stream_metrics
  for select to authenticated using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- 2. engine attribution
alter table public.baselines
  add column if not exists method text not null default 'mobile_median_mad',
  add column if not exists mean   double precision,
  add column if not exists sd     double precision;

alter table public.findings
  add column if not exists engine text not null default 'mobile_median_mad';

-- ----------------------------------------------------------------- 3. runs and gaps
create table if not exists public.processing_runs (
  user_id         uuid not null references public.profiles (id) on delete cascade,
  run_day         date not null,
  status          text not null check (status in ('succeeded', 'failed')),
  engine_version  text not null,
  findings_count  integer not null default 0,
  gaps_count      integer not null default 0,
  error_code      text,
  started_at      timestamptz not null,
  finished_at     timestamptz not null default now(),
  primary key (user_id, run_day)
);

alter table public.processing_runs enable row level security;
revoke all on table public.processing_runs from public, anon, authenticated;
grant select on table public.processing_runs to authenticated;

create policy "processing_runs: owner reads" on public.processing_runs
  for select to authenticated using (user_id = (select auth.uid()));

create table if not exists public.data_gaps (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  series_id   text not null,
  metric      public.metric_key not null,
  day         date not null,
  recorded_at timestamptz not null default now(),
  primary key (user_id, series_id, day)
);

alter table public.data_gaps enable row level security;
revoke all on table public.data_gaps from public, anon, authenticated;
grant select on table public.data_gaps to authenticated;

create policy "data_gaps: owner reads" on public.data_gaps
  for select to authenticated using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- 4. worker role
do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_worker') then
    create role vitaliq_worker nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_worker;
-- Same owner pin as the ingestion role (0008): NULL when unset, so nothing matches.
grant execute on function public.ingest_owner_id() to vitaliq_worker;

-- Scheduling: user id and time zone only.
grant select (id, timezone) on public.profiles to vitaliq_worker;
create policy "profiles: worker lists schedule" on public.profiles
  for select to vitaliq_worker using (true);

grant select on public.readings to vitaliq_worker;
create policy "readings: worker reads owner" on public.readings
  for select to vitaliq_worker using (user_id = public.ingest_owner_id());

grant select, insert, update on public.daily_stream_metrics to vitaliq_worker;
create policy "daily_stream: worker owner" on public.daily_stream_metrics
  for all to vitaliq_worker
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

grant select, insert, update on public.baselines to vitaliq_worker;
create policy "baselines: worker owner" on public.baselines
  for all to vitaliq_worker
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

grant select, insert, update on public.findings to vitaliq_worker;
create policy "findings: worker owner" on public.findings
  for all to vitaliq_worker
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

grant select, insert, update on public.explanations to vitaliq_worker;
create policy "explanations: worker owner" on public.explanations
  for all to vitaliq_worker
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

grant select, insert on public.notifications to vitaliq_worker;
create policy "notifications: worker inserts owner" on public.notifications
  for insert to vitaliq_worker with check (user_id = public.ingest_owner_id());
create policy "notifications: worker reads owner" on public.notifications
  for select to vitaliq_worker using (user_id = public.ingest_owner_id());

-- Run history is operational metadata (no health values); readable across users so the
-- scheduler can find who is due. Writes stay owner-pinned.
grant select, insert, update on public.processing_runs to vitaliq_worker;
create policy "processing_runs: worker reads all" on public.processing_runs
  for select to vitaliq_worker using (true);
create policy "processing_runs: worker writes owner" on public.processing_runs
  for insert to vitaliq_worker with check (user_id = public.ingest_owner_id());
create policy "processing_runs: worker updates owner" on public.processing_runs
  for update to vitaliq_worker
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

grant select, insert on public.data_gaps to vitaliq_worker;
create policy "data_gaps: worker owner" on public.data_gaps
  for all to vitaliq_worker
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());
