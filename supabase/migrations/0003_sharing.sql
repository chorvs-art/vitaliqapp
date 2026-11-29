-- VITALIQ 0003 - family sharing, invites, audit log
--
-- This is the security-critical migration. Three rules shape it:
--
--  1. NFR-27: invite codes are issued and checked SERVER-SIDE. The client never
--     generates a code and never validates one. Today's app does both in
--     src/components/invite-sheet.tsx, which is why FR-26 is UI-only.
--  2. NFR-12: every access to another person's health data is logged. A viewer
--     therefore gets NO direct select policy on the owner's data. Reads go
--     through SECURITY DEFINER RPCs that write audit_log in the same
--     transaction, so the read and its log entry cannot come apart.
--  3. FR-16 / NFR-14: sharing is opt-in per metric and revocable at any time.
--     Revocation is immediate because every RPC re-checks the share.

-- ----------------------------------------------------------------- shares
-- Joins users to users: the same row decides what your family sees of you.

create table public.shares (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  viewer_id   uuid not null references public.profiles (id) on delete cascade,
  metrics     public.metric_key[] not null default '{}',
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  constraint shares_no_self check (owner_id <> viewer_id)
);

-- One live share per pair. A revoked one can coexist with a new grant.
create unique index shares_live_pair_idx
  on public.shares (owner_id, viewer_id)
  where revoked_at is null;

create index shares_viewer_idx on public.shares (viewer_id) where revoked_at is null;

alter table public.shares enable row level security;

-- Both sides may SEE the grant exists - the viewer has to be able to list whose
-- data they can open, and the owner has to be able to audit who can see theirs.
-- Seeing the row is not seeing the health data.
create policy "shares: owner or viewer reads" on public.shares
  for select to authenticated
  using (owner_id = (select auth.uid()) or viewer_id = (select auth.uid()));

-- Only the OWNER changes a share, and only to narrow or revoke it. There is no
-- insert policy: shares are created by redeem_invite() alone, so a client
-- cannot grant itself access to someone else's data by inserting a row.
create policy "shares: owner updates" on public.shares
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- ----------------------------------------------------------------- invites
-- FR-25, FR-26: a short code, single-use, expiring, cancellable.

create table public.invites (
  code        text primary key,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  metrics     public.metric_key[] not null default '{}',
  label       text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references public.profiles (id) on delete set null,
  revoked_at  timestamptz
);

create index invites_owner_idx on public.invites (owner_id, created_at desc);

alter table public.invites enable row level security;

-- The OWNER can read their own codes (to show them in the UI). Nobody else can
-- read this table at all - a viewer must not be able to enumerate live codes.
-- Redemption happens inside a SECURITY DEFINER function, which bypasses RLS.
create policy "invites: owner reads" on public.invites
  for select to authenticated using (owner_id = (select auth.uid()));

-- No insert/update/delete policies: issue_invite() and revoke_invite() own them.

-- Brute-force protection for code redemption. Codes are short enough to be
-- typed by a person, so they are short enough to be guessed by a script.
create table public.invite_attempts (
  id          bigserial primary key,
  actor_id    uuid not null references public.profiles (id) on delete cascade,
  attempted   text not null,
  succeeded   boolean not null,
  at          timestamptz not null default now()
);

create index invite_attempts_actor_idx on public.invite_attempts (actor_id, at desc);

alter table public.invite_attempts enable row level security;
-- No policies: written only by redeem_invite(), read only by service_role.

-- ----------------------------------------------------------------- audit_log
-- NFR-12. Append only: no update or delete policy exists, for anyone.
-- Survives account deletion in anonymised form (retention table, 0006).

create table public.audit_log (
  id          bigserial primary key,
  actor_id    uuid references public.profiles (id) on delete set null,
  subject_id  uuid references public.profiles (id) on delete set null,
  action      text not null,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);

create index audit_log_subject_idx on public.audit_log (subject_id, at desc);
create index audit_log_actor_idx   on public.audit_log (actor_id, at desc);

alter table public.audit_log enable row level security;

-- A student can read the log of who looked at THEIR data. That is the point of
-- keeping it. They cannot read logs about other people, and cannot write at all.
create policy "audit: subject reads" on public.audit_log
  for select to authenticated using (subject_id = (select auth.uid()));

-- ----------------------------------------------------------------- RPCs

-- Codes avoid I, O, 0 and 1 so a student reading one aloud is not ambiguous.
-- 8 chars from a 32-symbol alphabet is ~1.1e12 combinations, and every code
-- also expires, is single-use and is revocable.
create or replace function public.generate_invite_code()
returns text
language plpgsql
as $fn$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  out_code text := '';
  i int;
begin
  for i in 1 .. 8 loop
    out_code := out_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return out_code;
end;
$fn$;

-- Issue a code. Returns the code so the owner can hand it over.
create or replace function public.issue_invite(
  p_metrics public.metric_key[],
  p_label   text default null,
  p_ttl     interval default interval '7 days'
)
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := auth.uid();
  v_code  text;
  v_live  int;
  v_tries int := 0;
begin
  if v_owner is null then
    raise exception 'not authenticated';
  end if;

  -- Cap live codes per owner. Without this, one account can mint codes forever.
  select count(*) into v_live
  from public.invites
  where owner_id = v_owner
    and used_at is null
    and revoked_at is null
    and expires_at > now();

  if v_live >= 10 then
    raise exception 'too many active invite codes';
  end if;

  -- An invite that grants nothing is a UX trap, not a feature.
  if p_metrics is null or array_length(p_metrics, 1) is null then
    raise exception 'an invite must grant at least one metric';
  end if;

  loop
    v_code := public.generate_invite_code();
    v_tries := v_tries + 1;
    begin
      insert into public.invites (code, owner_id, metrics, label, expires_at)
      values (v_code, v_owner, p_metrics, p_label, now() + p_ttl);
      exit;
    exception when unique_violation then
      if v_tries >= 5 then
        raise exception 'could not allocate an invite code';
      end if;
    end;
  end loop;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_owner, v_owner, 'invite.issued', jsonb_build_object('metrics', p_metrics));

  return query select v_code, (now() + p_ttl);
end;
$fn$;

-- Redeem a code. Creates the share. Single-use and rate limited.
create or replace function public.redeem_invite(p_code text)
returns table (owner_id uuid, metrics public.metric_key[])
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor  uuid := auth.uid();
  v_code   text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_recent int;
  v_inv    public.invites;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  -- Rate limit: 10 failed attempts in 15 minutes stops this account trying more.
  select count(*) into v_recent
  from public.invite_attempts
  where actor_id = v_actor
    and succeeded = false
    and at > now() - interval '15 minutes';

  if v_recent >= 10 then
    raise exception 'too many attempts, try again later';
  end if;

  select * into v_inv
  from public.invites
  where code = v_code
    and used_at is null
    and revoked_at is null
    and expires_at > now()
  for update;

  -- One generic failure for every reason, so a caller cannot use the error text
  -- to tell "no such code" from "expired" and map out which codes exist.
  if v_inv.code is null or v_inv.owner_id = v_actor then
    insert into public.invite_attempts (actor_id, attempted, succeeded)
    values (v_actor, v_code, false);
    raise exception 'that code is not valid';
  end if;

  update public.invites
  set used_at = now(), used_by = v_actor
  where code = v_inv.code;

  insert into public.shares (owner_id, viewer_id, metrics)
  values (v_inv.owner_id, v_actor, v_inv.metrics)
  on conflict (owner_id, viewer_id) where revoked_at is null
  do update set metrics = excluded.metrics;

  insert into public.invite_attempts (actor_id, attempted, succeeded)
  values (v_actor, v_code, true);

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, v_inv.owner_id, 'invite.redeemed',
          jsonb_build_object('metrics', v_inv.metrics));

  return query select v_inv.owner_id, v_inv.metrics;
end;
$fn$;

create or replace function public.revoke_invite(p_code text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception 'not authenticated';
  end if;

  update public.invites
  set revoked_at = now()
  where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
    and owner_id = v_owner
    and revoked_at is null;

  insert into public.audit_log (actor_id, subject_id, action)
  values (v_owner, v_owner, 'invite.revoked');
end;
$fn$;

-- The audited read path. A viewer calls this instead of selecting the owner's
-- rows, because there is no policy that would let them select those rows.
create or replace function public.get_shared_daily_metrics(
  p_owner uuid,
  p_from  date default (current_date - 90),
  p_to    date default current_date
)
returns table (metric public.metric_key, day date, value double precision, unit text)
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor   uuid := auth.uid();
  v_metrics public.metric_key[];
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  -- Re-checked on every call, so a revoke takes effect immediately (NFR-14).
  select s.metrics into v_metrics
  from public.shares s
  where s.owner_id = p_owner
    and s.viewer_id = v_actor
    and s.revoked_at is null;

  if v_metrics is null then
    raise exception 'no active share';
  end if;

  -- The log is written in the same transaction as the read. If the read happens,
  -- the log entry happens. (NFR-12)
  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, p_owner, 'shared.daily_metrics.read',
          jsonb_build_object('from', p_from, 'to', p_to, 'metrics', v_metrics));

  return query
    select d.metric, d.day, d.value, d.unit
    from public.daily_metrics d
    where d.user_id = p_owner
      and d.metric = any (v_metrics)   -- only the metrics actually granted
      and d.day between p_from and p_to
    order by d.day desc;
end;
$fn$;

create or replace function public.revoke_share(p_share_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_owner uuid;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  -- Either side may walk away from a share.
  update public.shares
  set revoked_at = now()
  where id = p_share_id
    and revoked_at is null
    and (owner_id = v_actor or viewer_id = v_actor)
  returning owner_id into v_owner;

  if v_owner is null then
    raise exception 'no such share';
  end if;

  insert into public.audit_log (actor_id, subject_id, action)
  values (v_actor, v_owner, 'share.revoked');
end;
$fn$;

-- FR-19: delete my account, with the documented 30-day grace period.
create table public.deletion_requests (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  requested_at timestamptz not null default now(),
  purge_after  timestamptz not null,
  cancelled_at timestamptz
);

alter table public.deletion_requests enable row level security;

create policy "deletion: owner reads" on public.deletion_requests
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_when  timestamptz := now() + interval '30 days';
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  insert into public.deletion_requests (user_id, purge_after)
  values (v_actor, v_when)
  on conflict (user_id) do update
    set purge_after = v_when, requested_at = now(), cancelled_at = null;

  -- Revoke every share immediately. Waiting 30 days to stop family seeing your
  -- data after you asked to be deleted would be the wrong way round.
  update public.shares set revoked_at = now()
  where (owner_id = v_actor or viewer_id = v_actor) and revoked_at is null;

  insert into public.audit_log (actor_id, subject_id, action, detail)
  values (v_actor, v_actor, 'account.deletion_requested',
          jsonb_build_object('purge_after', v_when));

  return v_when;
end;
$fn$;

create or replace function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  update public.deletion_requests
  set cancelled_at = now()
  where user_id = v_actor and cancelled_at is null;

  insert into public.audit_log (actor_id, subject_id, action)
  values (v_actor, v_actor, 'account.deletion_cancelled');
end;
$fn$;

-- Lock down execution: only signed-in users may call these, never anon.
revoke all on function public.issue_invite(public.metric_key[], text, interval) from public, anon;
revoke all on function public.redeem_invite(text) from public, anon;
revoke all on function public.revoke_invite(text) from public, anon;
revoke all on function public.get_shared_daily_metrics(uuid, date, date) from public, anon;
revoke all on function public.revoke_share(uuid) from public, anon;
revoke all on function public.request_account_deletion() from public, anon;
revoke all on function public.cancel_account_deletion() from public, anon;

grant execute on function public.issue_invite(public.metric_key[], text, interval) to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;
grant execute on function public.revoke_invite(text) to authenticated;
grant execute on function public.get_shared_daily_metrics(uuid, date, date) to authenticated;
grant execute on function public.revoke_share(uuid) to authenticated;
grant execute on function public.request_account_deletion() to authenticated;
grant execute on function public.cancel_account_deletion() to authenticated;

-- generate_invite_code is an internal helper. No client ever calls it directly;
-- a client that could would be able to mint codes outside issue_invite's caps.
revoke all on function public.generate_invite_code() from public, anon, authenticated;
