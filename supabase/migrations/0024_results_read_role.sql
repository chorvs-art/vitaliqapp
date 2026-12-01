-- VITALIQ 0024 - the API's read path for server results
--
-- Why: the worker stores findings, explanations, notifications and runs (0014, 0016, 0023), but
-- the only way the app could read them was directly through PostgREST. The System Map puts reads
-- behind the API ("API - FastAPI: auth, reads, settings"), where the owner comes from the verified
-- JWT and nothing is addressable by id alone (NFR-8).
--
-- What: `vitaliq_results`, a NOLOGIN NOINHERIT role the API login switches to per transaction
-- with the owner pinned in `vitaliq.owner_id` (same pattern as 0008 / 0018 / 0020).
--   * SELECT on findings, explanations and processing_runs: owner rows only.
--   * SELECT on notifications without delivery bookkeeping (no push tickets, no error codes).
--   * UPDATE of notifications.read_at only: owner rows only. Nothing else is writable.
--   * No access to readings, daily values, tokens, sharing, consent or audit tables.
--
-- Operator step after applying (hosted): grant vitaliq_results to vitaliq_api;
--
-- Safety: additive; no data changes; existing client RLS policies are untouched. Local migration
-- file only until the developer approves a hosted deployment.

do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_results') then
    create role vitaliq_results nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_results;
grant execute on function public.ingest_owner_id() to vitaliq_results;

grant select on public.findings to vitaliq_results;
create policy "findings: results reads owner" on public.findings
  for select to vitaliq_results using (user_id = public.ingest_owner_id());

grant select on public.explanations to vitaliq_results;
create policy "explanations: results reads owner" on public.explanations
  for select to vitaliq_results using (user_id = public.ingest_owner_id());

grant select on public.processing_runs to vitaliq_results;
create policy "processing_runs: results reads owner" on public.processing_runs
  for select to vitaliq_results using (user_id = public.ingest_owner_id());

grant select (id, user_id, finding_id, kind, title, body, created_at, read_at)
  on public.notifications to vitaliq_results;
grant update (read_at) on public.notifications to vitaliq_results;
create policy "notifications: results reads owner" on public.notifications
  for select to vitaliq_results using (user_id = public.ingest_owner_id());
create policy "notifications: results marks owner read" on public.notifications
  for update to vitaliq_results
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());
