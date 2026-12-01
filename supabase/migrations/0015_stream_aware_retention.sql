-- VITALIQ 0015 - stream-aware retention of raw intraday readings
--
-- System Map: intraday readings are kept for 90 days, then downsampled to hourly and the
-- originals dropped; daily rollups (daily_stream_metrics, 0014) are kept for the life of the
-- account. 0007 suspended the 0005 job because it grouped by (user, metric, source, hour), which
-- averaged different devices, apps and skin locations together, averaged sleep sessions and
-- relabelled everything 'unknown'. This version fixes each of those:
--
-- * Grouping is (user, stream_key, metric, quality, hour). stream_key already encodes provider,
--   provenance, origin app, device and skin location, so two streams are never combined, and
--   readings of different quality are never combined either.
-- * Only intraday metrics are touched: restingHeartRate, hrvRmssd, respiratoryRate,
--   skinTemperature and steps. Sleep sessions are whole-night records and heart-rate series
--   records carry no value; both are left exactly as they are.
-- * Steps are summed (a count); every other metric is averaged. Missing values stay missing.
-- * Rows without a stream_key (written before the ingestion API, no stream identity) are never
--   touched: they cannot be grouped safely.
-- * Hours with a single reading are already hourly and are left alone.
-- * Provenance, origin, device and location are copied, never relabelled. The new row's detail
--   records {"downsampled": true, "aggregate": "sum"|"mean", "sample_count": n,
--   "value_count": m}, and its fingerprint is a deterministic hash of the group, so a re-run can
--   never insert the same hour twice (readings_fingerprint_uidx) and already-downsampled rows are
--   skipped.
-- * The nightly worker reads at most 89 days back (backend READ_DAYS), so it never reads
--   downsampled hours; its daily values for those days are already stored.
--
-- The originals of each group are deleted and the hourly row inserted in one statement, so a
-- failure leaves both untouched. Each call handles at most 50,000 groups; the 0005 cron entry
-- keeps calling it nightly with no arguments, as before.

create or replace function public.downsample_old_readings()
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  c_cutoff     constant timestamptz := now() - interval '90 days';
  c_max_groups constant integer := 50000;
  v_inserted   integer;
begin
  with groups as (
    select r.user_id, r.stream_key, r.metric, r.quality, date_trunc('hour', r.measured_at) as hour
    from public.readings r
    where r.measured_at < c_cutoff
      and r.stream_key is not null
      and r.metric in ('restingHeartRate', 'hrvRmssd', 'respiratoryRate', 'skinTemperature', 'steps')
      and coalesce(r.detail ->> 'downsampled', 'false') <> 'true'
    group by 1, 2, 3, 4, 5
    having count(*) > 1
    order by 5
    limit c_max_groups
  ),
  doomed as (
    delete from public.readings r
    using groups g
    where r.measured_at < c_cutoff
      and r.user_id = g.user_id
      and r.stream_key = g.stream_key
      and r.metric = g.metric
      and r.quality = g.quality
      and date_trunc('hour', r.measured_at) = g.hour
      and coalesce(r.detail ->> 'downsampled', 'false') <> 'true'
    returning r.*
  ),
  inserted as (
    insert into public.readings
      (user_id, metric, value, unit, measured_at, started_at, source, device, provenance, quality,
       external_id, origin, device_type, device_manufacturer, device_model, recording_method,
       zone_offset_seconds, measurement_location, detail, stream_key, fingerprint)
    select
      d.user_id,
      d.metric,
      case when d.metric = 'steps' then sum(d.value) else avg(d.value) end,
      min(d.unit),
      max(d.measured_at),
      min(coalesce(d.started_at, d.measured_at)),
      min(d.source),
      min(d.device),
      min(d.provenance),
      d.quality,
      null,
      min(d.origin),
      min(d.device_type),
      min(d.device_manufacturer),
      min(d.device_model),
      case when count(distinct d.recording_method) = 1 then min(d.recording_method) end,
      case when count(distinct d.zone_offset_seconds) = 1 then min(d.zone_offset_seconds) end,
      min(d.measurement_location),
      jsonb_build_object(
        'downsampled', true,
        'aggregate', case when d.metric = 'steps' then 'sum' else 'mean' end,
        'sample_count', count(*),
        'value_count', count(d.value)
      ),
      d.stream_key,
      extensions.digest(
        convert_to(
          'downsample-v1|' || d.user_id::text || '|' || d.stream_key || '|' || d.quality || '|'
            || to_char(date_trunc('hour', d.measured_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24'),
          'UTF8'
        ),
        'sha256'
      )
    from doomed d
    group by d.user_id, d.stream_key, d.metric, d.quality, date_trunc('hour', d.measured_at)
    returning 1
  )
  select count(*) into v_inserted from inserted;

  return v_inserted;
end;
$fn$;

revoke all on function public.downsample_old_readings() from public, anon, authenticated;
