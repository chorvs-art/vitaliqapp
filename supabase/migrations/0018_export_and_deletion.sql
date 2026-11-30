-- VITALIQ 0018 - export of everything the server holds, and a quiet grace period (FR-19, NFR-13)
--
-- 1. Export role. GET /v1/me/export (FastAPI) runs as vitaliq_export with the owner pinned, like
--    ingestion (0008). It can read only that owner's rows, in every table that holds data about
--    them, and nothing else. It cannot write anything except through begin_export().
-- 2. begin_export(): records each export in audit_log and allows at most 5 per account in 24 hours
--    (NFR-11: export is rate-limited per account). Called first, in the export transaction.
-- 3. request_account_deletion() now also withdraws every active source consent (0017), so during
--    the 30-day grace period nothing new is uploaded or processed. Cancelling the request does not
--    restore consent; the person agrees again if they want uploads back. Everything else about the
--    request is unchanged (same signature, sharing stops, audit entry, 30 days).
--
-- Account purge (0005, purge_expired_accounts) deletes auth.users; every table with personal data
-- cascades from profiles (tests/postgres/test_export_deletion.py checks each one, including
-- readings partitions and the 0014/0017 tables). audit_log keeps anonymised rows (set null).
--
-- Forward-only. No data is changed by this migration.

-- ----------------------------------------------------------------- 1. export role
do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_export') then
    create role vitaliq_export nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_export;
grant execute on function public.ingest_owner_id() to vitaliq_export;

-- Tables keyed by user_id: whole rows, owner only.
do $t$
declare
  v_table text;
begin
  foreach v_table in array array[
    'preferences', 'connections', 'subscriptions', 'source_consents', 'readings', 'ingest_batches',
    'daily_metrics', 'daily_stream_metrics', 'baselines', 'findings', 'explanations', 'notifications',
    'processing_runs', 'data_gaps', 'deletion_requests'
  ] loop
    execute format('grant select on public.%I to vitaliq_export', v_table);
    execute format(
      'create policy %I on public.%I for select to vitaliq_export using (user_id = public.ingest_owner_id())',
      v_table || ': export reads owner', v_table);
  end loop;
end;
$t$;

grant select on public.profiles to vitaliq_export;
create policy "profiles: export reads owner" on public.profiles
  for select to vitaliq_export using (id = public.ingest_owner_id());

-- Device tokens are identifiers for push delivery; the export says which devices, not the token.
grant select (user_id, platform, created_at, last_seen) on public.push_tokens to vitaliq_export;
create policy "push: export reads owner" on public.push_tokens
  for select to vitaliq_export using (user_id = public.ingest_owner_id());

grant select on public.shares to vitaliq_export;
create policy "shares: export reads own" on public.shares
  for select to vitaliq_export
  using (owner_id = public.ingest_owner_id() or viewer_id = public.ingest_owner_id());

grant select (owner_id, metrics, label, created_at, expires_at, used_at, revoked_at) on public.invites
  to vitaliq_export;
create policy "invites: export reads own" on public.invites
  for select to vitaliq_export using (owner_id = public.ingest_owner_id());

grant select on public.audit_log to vitaliq_export;
create policy "audit_log: export reads own" on public.audit_log
  for select to vitaliq_export
  using (actor_id = public.ingest_owner_id() or subject_id = public.ingest_owner_id());

-- ----------------------------------------------------------------- 2. audited, rate-limited
create or replace function public.begin_export()
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  c_limit constant integer := 5;
  v_owner uuid := public.ingest_owner_id();
  v_recent integer;
begin
  if v_owner is null then
    raise exception 'no owner pinned';
  end if;
  -- One export at a time per owner, so concurrent calls cannot both pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('vitaliq.export.' || v_owner::text, 0));
  select count(*) into v_recent from public.audit_log a
  where a.actor_id = v_owner and a.action = 'account.exported' and a.at > now() - interval '24 hours';
  if v_recent >= c_limit then
    return false;
  end if;
  insert into public.audit_log (actor_id, subject_id, action)
  values (v_owner, v_owner, 'account.exported');
  return true;
end;
$fn$;

revoke all on function public.begin_export() from public, anon, authenticated;
grant execute on function public.begin_export() to vitaliq_export;

-- ----------------------------------------------------------------- 3. quiet grace period
create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_when  timestamptz := now() + interval '30 days';
  v_withdrawn integer;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  insert into public.deletion_requests (user_id, purge_after)
  values (v_actor, v_when)
  on conflict (user_id) do update
    set purge_after = v_when, requested_at = now(), cancelled_at = null;

  -- Sharing stops straight away (unchanged from 0003).
  update public.shares set revoked_at = now()
  where (owner_id = v_actor or viewer_id = v_actor) and revoked_at is null;

  -- 0018: no new uploads or nightly processing during the grace period.
  update public.source_consents set withdrawn_at = now()
  where user_id = v_actor and withdrawn_at is null;
  get diagnostics v_withdrawn = row_count;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, v_actor, 'account.deletion_requested',
          jsonb_build_object('purge_after', v_when, 'consents_withdrawn', v_withdrawn));

  return v_when;
end;
$fn$;

revoke all on function public.request_account_deletion() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;
