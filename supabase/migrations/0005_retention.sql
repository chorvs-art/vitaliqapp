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
