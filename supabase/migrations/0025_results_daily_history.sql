-- VITALIQ 0025 - daily history through the API
--
-- Why: the Metrics charts were the last product read that went straight to PostgREST (the 0014
-- owner-only client policy on daily_stream_metrics). `GET /v1/me/history` serves them through the
-- API instead, as `vitaliq_results` (0024) with the owner pinned from the verified JWT.
--
-- What: owner-pinned SELECT on exactly the columns a chart needs. Not sample_count or computed_at,
-- not raw readings, baselines or gaps, and nothing writable.
--
-- The 0014 client policy ("daily_stream: owner reads") is left in place so an older app build keeps
-- working; dropping it is a later, separate change once no build reads the table directly.
--
-- Safety: additive; no data changes. Local migration file only until a hosted deployment is
-- approved. No new role, so deploy/staging/02_roles.sql is unchanged.

grant select (user_id, series_id, stream_key, metric, basis, day, value, unit)
  on public.daily_stream_metrics to vitaliq_results;

create policy "daily_stream: results reads owner" on public.daily_stream_metrics
  for select to vitaliq_results using (user_id = public.ingest_owner_id());
