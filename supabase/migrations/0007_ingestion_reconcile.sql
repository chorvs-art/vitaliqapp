-- VITALIQ 0007 - reconcile `readings` with the FastAPI ingestion contract
--
-- Forward-only. 0001-0006 may already be applied to a real project, so nothing
-- here edits them, drops a table, or deletes or rewrites a row. Contract:
-- backend/app/schemas/ingestion.py (vitaliq.health-readings.v1); rationale in
-- backend/README.md "Database".
--
-- What 0002 got wrong for server ingestion, and what this file does about it:
--
-- 1. readings_dedup_idx is unique on (user_id, metric, source, measured_at).
--    Two devices, two origin apps, or two skin-temperature locations recording
--    the same metric at the same instant collide on it, so one of them would be
--    silently dropped (ON CONFLICT DO NOTHING) or the batch would fail. It is
--    replaced by a per-user fingerprint unique index. Dropping an index loses
--    no data.
-- 2. `readings` cannot hold the contract's stream identity: origin package,
--    device type/manufacturer/model, recording method, zone offset, skin
--    location, metric detail. New NULLable columns are added; rows written
--    before this migration keep NULLs there. Nothing is back-filled or guessed.
-- 3. There is no batch record, so idempotency cannot live in the database.
--    `ingest_batches` is added, keyed (user_id, batch_id).
-- 4. `quality` has no "not assessed yet" value, and the API does not assess
--    quality. 'unassessed' is added to the allowed set.
-- 5. downsample_old_readings() (0005) averages every metric per
--    (user, metric, source, hour), which merges devices and streams, and then
--    DELETES the originals. It also names readings_dedup_idx in its
--    ON CONFLICT clause, so it would fail once (1) is applied. It is replaced
--    by a version that changes nothing and returns 0. See the note at the end.
--
-- Known dependants of readings_dedup_idx outside SQL: the mobile direct upload
-- in src/sync/push.ts upserts with onConflict 'user_id,metric,source,measured_at'.
-- That path is disabled (src/sync/health-sync-policy.ts) and is superseded by
-- the API; if it were ever re-enabled against this schema it would fail with
-- 42P10 rather than merge streams.

-- ----------------------------------------------------------------- 4. quality
-- Find the existing quality CHECK by its definition rather than assume its
-- generated name. Stop, rather than guess, if the shape is not the expected one.
do $q$
declare
  v_names text[];
begin
  select array_agg(c.conname order by c.conname) into v_names
  from pg_constraint c
  where c.conrelid = 'public.readings'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%quality%';

  if v_names is null or array_length(v_names, 1) <> 1 then
    raise exception '0007: expected exactly one CHECK on readings.quality, found %', coalesce(v_names::text, 'none');
  end if;

  execute format('alter table public.readings drop constraint %I', v_names[1]);
end;
$q$;

alter table public.readings
  add constraint readings_quality_check
  check (quality in ('ok', 'implausible', 'synthetic', 'manual', 'off_wrist', 'unassessed'));

-- ----------------------------------------------------------------- 3. ingest_batches
create table public.ingest_batches (
  user_id         uuid not null references public.profiles (id) on delete cascade,
  batch_id        uuid not null,
  schema_version  text not null,
  -- SHA-256 (hex) of the validated, canonical batch. Same id + same hash is a
  -- replay; same id + different hash is a conflict.
  content_sha256  text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  reading_count   integer not null check (reading_count between 1 and 500),
  received_at     timestamptz not null,
  created_at      timestamptz not null default now(),
  -- Idempotency is per user: two users may pick the same UUID independently.
  primary key (user_id, batch_id)
);

-- RLS on, and no policy for anon/authenticated: the mobile client has no access.
-- The API's own role gets narrow policies in 0008.
alter table public.ingest_batches enable row level security;
-- In case the project carries Supabase's default grants on new public tables.
revoke all on public.ingest_batches from anon, authenticated;

-- ----------------------------------------------------------------- 2. stream columns
alter table public.readings
  add column origin               text,
  add column device_type          smallint check (device_type between 0 and 255),
  add column device_manufacturer  text,
  add column device_model         text,
  add column recording_method     smallint check (recording_method between 0 and 3),
  add column zone_offset_seconds  integer check (zone_offset_seconds between -64800 and 64800),
  add column measurement_location text,
  add column detail               jsonb,
  -- Server-derived; see backend/app/domain/readings.py stream_key().
  add column stream_key           text,
  -- Server-derived SHA-256 of the canonical reading incl. stream_key. Never client-supplied.
  add column fingerprint          bytea,
  add column batch_id             uuid,
  add column ingest_schema        text;

-- A reading written through the API must carry its full identity. Rows from
-- before this migration (ingest_schema NULL) are not touched by this rule.
alter table public.readings
  add constraint readings_ingest_complete check (
    ingest_schema is null
    or (
      stream_key is not null
      and fingerprint is not null and octet_length(fingerprint) = 32
      and batch_id is not null
      and detail is not null
      and provenance in ('wearable', 'unknown')
      and quality = 'unassessed'
    )
  );

-- A reading's batch must belong to the same user.
alter table public.readings
  add constraint readings_batch_fk
  foreign key (user_id, batch_id) references public.ingest_batches (user_id, batch_id)
  on delete cascade;

-- ----------------------------------------------------------------- 1. identity
-- Fingerprint uniqueness is per user. Unique indexes on a partitioned table
-- must include the partition key; measured_at is part of the fingerprint
-- anyway, so this adds no extra merging. Legacy rows have NULL fingerprints
-- and NULLs never collide, so this index cannot fail on existing data.
create unique index readings_fingerprint_uidx
  on public.readings (user_id, fingerprint, measured_at);

create index readings_user_stream_idx
  on public.readings (user_id, stream_key, measured_at desc)
  where stream_key is not null;

create index readings_user_batch_idx
  on public.readings (user_id, batch_id)
  where batch_id is not null;

drop index if exists public.readings_dedup_idx;

-- ----------------------------------------------------------------- 5. retention
-- Suspended, not redesigned. Retention of intraday readings must become
-- stream-aware (group by stream_key, never across devices or metrics) and must
-- not average sleep sessions or non-intraday metrics. That belongs with the
-- server processing work. Until then raw readings are kept, which is longer
-- than the 90 days in docs/system-map.html: a product/privacy decision that is
-- recorded in backend/README.md. The cron schedule from 0005 keeps calling this
-- and gets 0.
create or replace function public.downsample_old_readings()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  raise notice 'downsample_old_readings: suspended by 0007 (not stream-aware); no rows changed';
  return 0;
end;
$fn$;

revoke all on function public.downsample_old_readings() from public, anon, authenticated;
