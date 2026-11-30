-- VITALIQ 0008 - least-privilege database role for the FastAPI ingestion API
--
-- The API never connects as a role that bypasses RLS for ingestion. In every
-- transaction it runs
--
--   set local role vitaliq_ingest;
--   select set_config('vitaliq.owner_id', '<verified JWT sub>', true);
--
-- and the policies below confine that transaction to the one owner it named.
-- This is defence in depth against an adapter bug (writing or reading rows of a
-- different user than the one being served). It is NOT protection against a
-- compromised API process, which could name any owner: the verified JWT subject
-- in FastAPI remains the authority on who the owner is.
--
-- vitaliq_ingest is NOLOGIN. An operator creates a separate LOGIN role with its
-- own password and grants vitaliq_ingest to it (backend/README.md). No password
-- or secret appears in any migration.
--
-- What vitaliq_ingest can do: INSERT and SELECT on readings and ingest_batches,
-- for the current owner only. It cannot UPDATE or DELETE anything, and has no
-- access to profiles, sharing, notifications or any other table.

do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_ingest') then
    create role vitaliq_ingest nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_ingest;
grant select, insert on public.ingest_batches to vitaliq_ingest;
grant select, insert on public.readings to vitaliq_ingest;

-- NULL when unset, so a transaction that forgot to name an owner matches nothing.
create or replace function public.ingest_owner_id()
returns uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $fn$
  select nullif(current_setting('vitaliq.owner_id', true), '')::uuid
$fn$;

revoke all on function public.ingest_owner_id() from public, anon, authenticated;
grant execute on function public.ingest_owner_id() to vitaliq_ingest;

create policy "ingest_batches: api inserts for owner" on public.ingest_batches
  for insert to vitaliq_ingest with check (user_id = public.ingest_owner_id());

create policy "ingest_batches: api reads owner" on public.ingest_batches
  for select to vitaliq_ingest using (user_id = public.ingest_owner_id());

create policy "readings: api inserts for owner" on public.readings
  for insert to vitaliq_ingest with check (user_id = public.ingest_owner_id());

create policy "readings: api reads owner" on public.readings
  for select to vitaliq_ingest using (user_id = public.ingest_owner_id());

-- Existing policies for `authenticated` on readings (0002) are unchanged.
