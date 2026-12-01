-- VITALIQ 0009 - direct-access protection for every `readings` partition
--
-- Forward-only. Changes privileges and RLS flags only; no row is read, moved
-- or deleted.
--
-- Why: 0002 enables RLS on the partitioned parent `public.readings` only. Its
-- monthly partitions (readings_YYYY_MM) are ordinary tables in `public`:
--
--   * Through the parent (select/insert on public.readings) PostgreSQL checks
--     the PARENT's privileges and applies the PARENT's policies. Partition
--     RLS and partition grants are not consulted.
--   * Naming a partition directly (public.readings_2026_11, or
--     /rest/v1/readings_2026_11 through the Supabase Data API) checks the
--     PARTITION's privileges and the PARTITION's RLS. With RLS off there, the
--     parent's owner-only policies do not apply at all.
--
-- 0001-0008 never grant on partitions, but a project with Supabase's standard
-- default privileges (ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES TO anon,
-- authenticated) gives every new partition full client access, and 0006 only
-- revoked `anon`. Hosted state is unverified, so this migration assumes the
-- worst case.
--
-- Model after this migration:
--   * Every partition has RLS enabled and NO policies, so any role that is
--     subject to RLS sees and writes nothing through a partition (fail closed,
--     even if a privilege is granted later by mistake).
--   * PUBLIC, anon, authenticated and vitaliq_ingest hold no privileges on any
--     partition. Nobody needs direct partition access: the API uses the parent.
--   * RLS is not FORCEd, so the table owner (migrations, cron maintenance,
--     SECURITY DEFINER functions, FK cascades on account purge) is unaffected.
--   * service_role is left as Supabase configures it (it bypasses RLS and is a
--     server-only key; nothing in VITALIQ uses it for readings).
--   * Future partitions get the same treatment inside ensure_readings_partition,
--     in the same transaction that creates them.

do $guard$
begin
  if not exists (
    select 1 from pg_partitioned_table where partrelid = to_regclass('public.readings')
  ) then
    raise exception '0009: public.readings is missing or not partitioned; refusing to continue';
  end if;
end;
$guard$;

-- Applies the partition protections to one partition. Idempotent. Lives in the
-- `private` schema (0001: no usage for anon/authenticated) and is not executable
-- by PUBLIC, so it is not reachable through the Data API.
create or replace function private.secure_readings_partition(p_partition regclass)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $fn$
begin
  if not exists (
    select 1 from pg_inherits
    where inhrelid = p_partition and inhparent = 'public.readings'::regclass
  ) then
    raise exception 'secure_readings_partition: % is not a partition of public.readings', p_partition;
  end if;

  execute format('alter table %s enable row level security', p_partition);
  execute format('revoke all on table %s from public, anon, authenticated, vitaliq_ingest', p_partition);
end;
$fn$;

revoke all on function private.secure_readings_partition(regclass) from public, anon, authenticated;

-- Same name, monthly bounds and owner as 0002 (SECURITY DEFINER: the function
-- owner creates and owns the partition). Two changes:
--   1. The existence check is schema-qualified, and a same-named object that is
--      not a partition of readings is an error instead of a silent skip.
--   2. Every call, new or existing partition, applies the protections, so the
--      function also repairs a partition created before 0009.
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
  v_rel   regclass;
begin
  v_rel := to_regclass(format('public.%I', v_name));
  if v_rel is null then
    execute format(
      'create table public.%I partition of public.readings for values from (%L) to (%L)',
      v_name, v_start, v_end
    );
    v_rel := to_regclass(format('public.%I', v_name));
  end if;

  perform private.secure_readings_partition(v_rel);
end;
$fn$;

revoke all on function public.ensure_readings_partition(date) from public, anon, authenticated;

-- Existing partitions, whatever their names.
do $existing$
declare
  r record;
begin
  for r in
    select inhrelid::regclass as part
    from pg_inherits
    where inhparent = 'public.readings'::regclass
    order by 1
  loop
    perform private.secure_readings_partition(r.part);
  end loop;
end;
$existing$;
