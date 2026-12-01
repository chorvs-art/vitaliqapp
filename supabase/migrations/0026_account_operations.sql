-- VITALIQ 0026 - consent, account deletion and push tokens through the API
--
-- Why: these three operations were done by the app directly against PostgREST:
--   * consent: a plain INSERT / UPDATE of source_consents. The client chose the purpose version,
--     and nothing stopped a new grant while an account deletion was pending, so uploads could
--     resume during the 30-day grace period (0018 withdraws consents only once, at the request).
--   * deletion: request_account_deletion() / cancel_account_deletion() identify the caller with
--     auth.uid(), which only PostgREST sets; the API (its own login, owner pinned in
--     vitaliq.owner_id) could not call them. Cancel was also possible after the grace period and
--     was audited even when nothing was pending.
--   * push tokens: an upsert keyed on the token. A token still registered to the previous account
--     on a shared phone could not move (RLS refused the update, silently), so the previous
--     account's health alerts kept arriving on a phone someone else now uses.
--
-- What:
--   1. One implementation per operation, in SQL. The deletion logic of 0003/0018 moves into
--      internal functions (_account_deletion_request/_cancel) used by both the existing
--      auth.uid() wrappers (older app builds keep working) and new owner-pinned functions.
--   2. vitaliq_account: a NOLOGIN NOINHERIT role the API login switches to per transaction with
--      the owner pinned. It can read the owner's consents, sync times, deletion status and device
--      list (never a token), and change anything only through the functions below.
--   3. Consent grants refuse a pending deletion and the retired Fitbit Web API; both grant and
--      withdrawal are audited. Ingestion keeps checking active grants inside its write
--      transaction (0017), so a withdrawal applies to the very next upload.
--   4. A push token always belongs to the account signed in on that device: registering moves it
--      from any previous account (audited). Removal only ever deletes the caller's own token.
--   5. The app loses direct INSERT/UPDATE on source_consents and INSERT/UPDATE/DELETE on
--      push_tokens; it keeps read access. The API is the only writer.
--
-- Safety: no stored row is changed by this migration. Older builds that still write directly
-- get a permission error (consent changes and token registration then fail visibly / quietly as
-- before); health sync is off in every build. Local migration file only until a hosted
-- deployment is approved. Operator step: grant vitaliq_account to vitaliq_api.

-- ----------------------------------------------------------------- 1. deletion, one implementation
create or replace function public._account_deletion_request(p_user uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_pending timestamptz;
  v_when    timestamptz := now() + interval '30 days';
  v_withdrawn integer;
begin
  if p_user is null then
    raise exception 'not authenticated';
  end if;
  -- One request at a time per person, so a double tap cannot race.
  perform pg_advisory_xact_lock(hashtextextended('vitaliq.deletion.' || p_user::text, 0));

  -- Already pending: nothing changes and the original date stands (asking twice never extends
  -- or shortens the grace period).
  select purge_after into v_pending from public.deletion_requests
   where user_id = p_user and cancelled_at is null;
  if v_pending is not null then
    return v_pending;
  end if;

  insert into public.deletion_requests (user_id, purge_after)
  values (p_user, v_when)
  on conflict (user_id) do update
    set purge_after = v_when, requested_at = now(), cancelled_at = null;

  -- Sharing stops straight away (0003).
  update public.shares set revoked_at = now()
  where (owner_id = p_user or viewer_id = p_user) and revoked_at is null;

  -- No new uploads or nightly processing during the grace period (0018).
  update public.source_consents set withdrawn_at = now()
  where user_id = p_user and withdrawn_at is null;
  get diagnostics v_withdrawn = row_count;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (p_user, p_user, 'account.deletion_requested',
          jsonb_build_object('purge_after', v_when, 'consents_withdrawn', v_withdrawn));
  return v_when;
end;
$fn$;

create or replace function public._account_deletion_cancel(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_done integer;
begin
  if p_user is null then
    raise exception 'not authenticated';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('vitaliq.deletion.' || p_user::text, 0));
  -- Only within the grace period. Cancelling does not restore consent: the person agrees again.
  update public.deletion_requests set cancelled_at = now()
   where user_id = p_user and cancelled_at is null and purge_after > now();
  get diagnostics v_done = row_count;
  if v_done > 0 then
    insert into public.audit_log (actor_id, subject_id, action)
    values (p_user, p_user, 'account.deletion_cancelled');
  end if;
  return v_done > 0;
end;
$fn$;

revoke all on function public._account_deletion_request(uuid) from public, anon, authenticated;
revoke all on function public._account_deletion_cancel(uuid) from public, anon, authenticated;

-- The existing PostgREST entry points keep their signatures and now share the implementation.
create or replace function public.request_account_deletion()
returns timestamptz
language sql
security definer
set search_path = public, pg_temp
as $fn$ select public._account_deletion_request(auth.uid()) $fn$;

create or replace function public.cancel_account_deletion()
returns void
language sql
security definer
set search_path = public, pg_temp
as $fn$ select public._account_deletion_cancel(auth.uid()); $fn$;

revoke all on function public.request_account_deletion() from public, anon;
revoke all on function public.cancel_account_deletion() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;
grant execute on function public.cancel_account_deletion() to authenticated;

-- ----------------------------------------------------------------- 2. the API's account role
do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_account') then
    create role vitaliq_account nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_account;
grant execute on function public.ingest_owner_id() to vitaliq_account;

grant select (id, user_id, provider, metrics, purpose_version, granted_at, withdrawn_at)
  on public.source_consents to vitaliq_account;
create policy "consents: account reads owner" on public.source_consents
  for select to vitaliq_account using (user_id = public.ingest_owner_id());

grant select (user_id, provider, last_sync_at) on public.connections to vitaliq_account;
create policy "connections: account reads owner" on public.connections
  for select to vitaliq_account using (user_id = public.ingest_owner_id());

grant select (user_id, requested_at, purge_after, cancelled_at) on public.deletion_requests to vitaliq_account;
create policy "deletion: account reads owner" on public.deletion_requests
  for select to vitaliq_account using (user_id = public.ingest_owner_id());

-- Devices, never the token itself.
grant select (id, user_id, platform, created_at, last_seen) on public.push_tokens to vitaliq_account;
create policy "push: account reads owner" on public.push_tokens
  for select to vitaliq_account using (user_id = public.ingest_owner_id());

-- ----------------------------------------------------------------- 3. consent
create or replace function public.grant_source_consent(
  p_provider text, p_metrics public.metric_key[], p_purpose_version text
)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := public.ingest_owner_id();
  v_active record;
  v_replaced boolean := false;
  v_at timestamptz;
begin
  if v_owner is null then
    raise exception 'no owner pinned';
  end if;
  if p_provider = 'fitbit' then
    raise exception 'provider_retired' using errcode = 'P0001';
  end if;
  if p_metrics is null or cardinality(p_metrics) = 0 then
    raise exception 'metrics_required' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('vitaliq.consent.' || v_owner::text, 0));
  -- Nothing new may be agreed while the account is waiting to be erased.
  if exists (select 1 from public.deletion_requests where user_id = v_owner and cancelled_at is null) then
    raise exception 'deletion_pending' using errcode = 'P0001';
  end if;

  select id, metrics, purpose_version, granted_at into v_active from public.source_consents
   where user_id = v_owner and provider = p_provider and withdrawn_at is null;
  if found then
    -- The same agreement again changes nothing.
    if v_active.purpose_version = p_purpose_version
       and v_active.metrics @> p_metrics and v_active.metrics <@ p_metrics then
      return v_active.granted_at;
    end if;
    -- New wording or new metrics: the old grant ends and a new one is recorded.
    update public.source_consents set withdrawn_at = now() where id = v_active.id;
    v_replaced := true;
  end if;

  insert into public.source_consents (user_id, provider, metrics, purpose_version)
  values (v_owner, p_provider, p_metrics, p_purpose_version)
  returning granted_at into v_at;
  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_owner, v_owner, 'consent.granted',
          jsonb_build_object('provider', p_provider, 'metrics', p_metrics, 'purpose_version', p_purpose_version,
                             'replaced_previous', v_replaced));
  return v_at;
end;
$fn$;

create or replace function public.withdraw_source_consent(p_provider text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := public.ingest_owner_id();
  v_done integer;
begin
  if v_owner is null then
    raise exception 'no owner pinned';
  end if;
  update public.source_consents set withdrawn_at = now()
   where user_id = v_owner and provider = p_provider and withdrawn_at is null;
  get diagnostics v_done = row_count;
  if v_done > 0 then
    insert into public.audit_log (actor_id, subject_id, action, detail)
    values (v_owner, v_owner, 'consent.withdrawn', jsonb_build_object('provider', p_provider));
  end if;
  return v_done > 0;
end;
$fn$;

-- ----------------------------------------------------------------- 4. deletion through the API
create or replace function public.request_account_deletion_owner()
returns timestamptz
language sql
security definer
set search_path = public, pg_temp
as $fn$ select public._account_deletion_request(public.ingest_owner_id()) $fn$;

create or replace function public.cancel_account_deletion_owner()
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $fn$ select public._account_deletion_cancel(public.ingest_owner_id()) $fn$;

-- ----------------------------------------------------------------- 5. push tokens
create or replace function public.register_push_token(p_token text, p_platform text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := public.ingest_owner_id();
  v_previous uuid;
  v_id uuid;
begin
  if v_owner is null then
    raise exception 'no owner pinned';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'invalid_platform' using errcode = 'P0001';
  end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$' then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;

  select user_id into v_previous from public.push_tokens where token = p_token for update;
  insert into public.push_tokens (user_id, token, platform, last_seen)
  values (v_owner, p_token, p_platform, now())
  on conflict (token) do update
    set user_id = v_owner, platform = excluded.platform, last_seen = now()
  returning id into v_id;

  -- The device changed hands: the previous account no longer receives alerts on it.
  if v_previous is not null and v_previous <> v_owner then
    insert into public.audit_log (actor_id, subject_id, action)
    values (v_owner, v_previous, 'push_token.moved');
  end if;
  return v_id;
end;
$fn$;

create or replace function public.remove_push_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := public.ingest_owner_id();
  v_done integer;
begin
  if v_owner is null then
    raise exception 'no owner pinned';
  end if;
  delete from public.push_tokens where token = p_token and user_id = v_owner;
  get diagnostics v_done = row_count;
  return v_done > 0;
end;
$fn$;

do $g$
declare
  f text;
begin
  foreach f in array array[
    'public.grant_source_consent(text, public.metric_key[], text)',
    'public.withdraw_source_consent(text)',
    'public.request_account_deletion_owner()',
    'public.cancel_account_deletion_owner()',
    'public.register_push_token(text, text)',
    'public.remove_push_token(text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to vitaliq_account', f);
  end loop;
end;
$g$;

-- ----------------------------------------------------------------- 6. the app stops writing directly
revoke insert, update on public.source_consents from authenticated;
drop policy if exists "consents: owner grants" on public.source_consents;
drop policy if exists "consents: owner withdraws" on public.source_consents;

revoke insert, update, delete on public.push_tokens from authenticated;
drop policy if exists "push: owner inserts" on public.push_tokens;
drop policy if exists "push: owner updates" on public.push_tokens;
drop policy if exists "push: owner deletes" on public.push_tokens;
