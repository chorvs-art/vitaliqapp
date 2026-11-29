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
