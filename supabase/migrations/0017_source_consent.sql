-- VITALIQ 0017 - per-source consent, enforced by the server (NFR-13, FR-1, FR-23)
--
-- Health data is sensitive personal information (RA 10173). Readings from a source may only be
-- stored after the person has agreed, for that source, to a stated purpose. This migration:
--
-- 1. source_consents: one row per grant. A grant records the provider, the metrics it covers and
--    the version of the purpose text the person was shown. Withdrawing sets withdrawn_at; rows
--    are never edited otherwise and never deleted by the client, so the consent history is kept
--    for the life of the account (cascade on account deletion). At most one active grant per
--    provider.
-- 2. The ingestion role (vitaliq_ingest) can read the owner's active grants. The API refuses a
--    batch (403 consent_required) unless every source in it has an active grant, inside the same
--    transaction that would store it.
-- 3. The ingestion role records the sync time on connections (FR-23): status and last_sync_at
--    only, for the pinned owner.
-- 4. The nightly worker (vitaliq_worker) can see which users have any active grant, and only
--    processes those.
--
-- Withdrawing consent stops new uploads and nightly processing. It does not delete stored data;
-- that is what export and account deletion are for, and the app says so.
--
-- Forward-only. No existing data is changed.

create table if not exists public.source_consents (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  provider         text not null check (provider in (
                     'health_connect', 'healthkit', 'fitbit', 'garmin', 'oura')),
  metrics          public.metric_key[] not null check (cardinality(metrics) > 0),
  purpose_version  text not null check (length(purpose_version) between 1 and 64),
  granted_at       timestamptz not null default now(),
  withdrawn_at     timestamptz,
  check (withdrawn_at is null or withdrawn_at >= granted_at)
);

create unique index if not exists source_consents_one_active_idx
  on public.source_consents (user_id, provider) where withdrawn_at is null;

alter table public.source_consents enable row level security;
revoke all on table public.source_consents from public, anon, authenticated;

-- The person grants (insert) and withdraws (update of withdrawn_at only). granted_at is set by
-- the database default; a client cannot backdate it because it has no update right on it and
-- the insert policy requires it to be now().
grant select, insert on table public.source_consents to authenticated;
grant update (withdrawn_at) on table public.source_consents to authenticated;

create policy "consents: owner reads" on public.source_consents
  for select to authenticated using (user_id = (select auth.uid()));

create policy "consents: owner grants" on public.source_consents
  for insert to authenticated
  with check (user_id = (select auth.uid()) and withdrawn_at is null
              and granted_at between now() - interval '1 minute' and now() + interval '1 minute');

create policy "consents: owner withdraws" on public.source_consents
  for update to authenticated
  using (user_id = (select auth.uid()) and withdrawn_at is null)
  with check (user_id = (select auth.uid()) and withdrawn_at is not null);

-- Ingestion: read the owner's grants.
grant select on table public.source_consents to vitaliq_ingest;
create policy "consents: api reads owner" on public.source_consents
  for select to vitaliq_ingest using (user_id = public.ingest_owner_id());

-- Ingestion: record the last sync per provider.
grant select (user_id, provider, status, last_sync_at) on table public.connections to vitaliq_ingest;
grant insert (user_id, provider, status, last_sync_at) on table public.connections to vitaliq_ingest;
grant update (status, last_sync_at, last_error) on table public.connections to vitaliq_ingest;
create policy "connections: api reads owner" on public.connections
  for select to vitaliq_ingest using (user_id = public.ingest_owner_id());
create policy "connections: api inserts owner" on public.connections
  for insert to vitaliq_ingest with check (user_id = public.ingest_owner_id());
create policy "connections: api updates owner" on public.connections
  for update to vitaliq_ingest
  using (user_id = public.ingest_owner_id()) with check (user_id = public.ingest_owner_id());

-- Worker: who has any active grant (no metrics, no versions).
grant select (user_id, withdrawn_at) on table public.source_consents to vitaliq_worker;
create policy "consents: worker lists active" on public.source_consents
  for select to vitaliq_worker using (withdrawn_at is null);
