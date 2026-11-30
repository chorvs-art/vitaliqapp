-- VITALIQ 0013 - invitation RPC corrections
--
-- Forward-only. Replaces three functions from 0003; no table, column, policy or
-- row is changed or deleted, and existing invite codes and attempt history are
-- kept. Run as `postgres` (owner of the functions).
--
-- Defects fixed (all reproduced by backend/tests/postgres/ before this file):
--
-- A. issue_invite() failed on every call: "column reference "expires_at" is
--    ambiguous". RETURNS TABLE (code text, expires_at timestamptz) declares OUT
--    parameters named `code` and `expires_at`; the unqualified `expires_at` in
--    the live-invite count query could mean that OUT parameter or the
--    invites.expires_at column, and PL/pgSQL refuses to guess.
--
-- B. redeem_invite() failed for every valid code: "column reference "owner_id"
--    is ambiguous". RETURNS TABLE (owner_id uuid, metrics ...) declares OUT
--    parameters `owner_id` and `metrics`; `on conflict (owner_id, viewer_id)` in
--    the share upsert named the shares columns unqualified.
--
-- C. Failed redemptions were never counted. redeem_invite() inserted the
--    failed attempt and then raised an exception; an uncaught exception aborts
--    the caller's transaction (one PostgREST RPC call = one transaction), so the
--    attempt row was rolled back with it and the 10-failures-per-15-minutes
--    limit never saw a failure.
--
-- How they are fixed:
--
--   * Every table reference in the rewritten functions uses an alias, and local
--     variables are prefixed v_ / c_. No #variable_conflict directive is used.
--     The share upsert no longer uses ON CONFLICT: it updates the live share and
--     inserts only if there is none, handling a concurrent insert explicitly.
--
--   * Expected redemption failures no longer raise. redeem_invite() returns one
--     row with a `status` so the transaction COMMITS and the failed-attempt row
--     persists:
--         'redeemed'      owner_id and metrics set, share created/updated
--         'invalid'       unknown, expired, revoked, already used or own code -
--                         one generic answer, as before, so codes cannot be
--                         probed; the failed attempt is recorded
--         'rate_limited'  10 or more failures by this user in the last 15
--                         minutes; nothing is looked up or recorded
--     Unauthenticated calls and unexpected errors still raise and roll back
--     everything (no attempt row, no partial redemption).
--     Contract change: the result gains a leading `status` column, which needs
--     DROP + CREATE (a return type cannot be altered in place). On failure
--     owner_id is NULL, which the app already reported as "That code is not
--     valid.", so older app builds keep working.
--
--   * Rate-limit scope is unchanged from 0003: per redeeming user (actor_id),
--     10 failed attempts allowed in a rolling 15-minute window, the next one
--     refused. Concurrent calls by the same user are serialised with a
--     transaction-scoped advisory lock on that user, so they cannot all pass the
--     count check at once; the lock is released at commit/rollback. A valid code
--     is locked with SELECT ... FOR UPDATE, so it is redeemed at most once.
--
--   * invite_attempts.attempted now stores 'sha256:<hex>' of the normalised code
--     instead of the raw code (rows written before 0013 are left as they are).
--     Nothing reads the column; only the counts matter.
--
--   * generate_invite_code() used random(), which is not a cryptographic
--     generator. It now draws 5 bytes (40 bits) from pgcrypto's
--     extensions.gen_random_bytes() and maps each 5-bit group onto the same
--     32-symbol alphabet, so codes keep the established format (8 characters,
--     no 0/O/1/I) with no modulo bias. Existing codes are unaffected.
--
--   * issue_invite() also takes a transaction-scoped advisory lock on the owner
--     so two concurrent calls cannot both pass the existing 10-live-codes cap.
--
-- Privileges are re-stated explicitly: a newly created function is executable
-- by PUBLIC by default (see 0012), so redeem_invite must revoke it again.

do $guard$
declare
  v_missing text[];
begin
  if not pg_has_role(current_user, 'postgres', 'MEMBER') then
    raise exception '0013 must run as postgres (or a member of it); current user is %', current_user;
  end if;

  select array_agg(r) into v_missing
  from unnest(array['anon', 'authenticated']) as r
  where not exists (select 1 from pg_roles where rolname = r);
  if v_missing is not null then
    raise exception '0013: required roles are missing: %', v_missing;
  end if;

  select array_agg(c) into v_missing
  from unnest(array[
    'invites.code', 'invites.owner_id', 'invites.metrics', 'invites.label', 'invites.expires_at',
    'invites.used_at', 'invites.used_by', 'invites.revoked_at',
    'invite_attempts.actor_id', 'invite_attempts.attempted', 'invite_attempts.succeeded',
    'invite_attempts.at',
    'shares.owner_id', 'shares.viewer_id', 'shares.metrics', 'shares.revoked_at',
    'audit_log.actor_id', 'audit_log.subject_id', 'audit_log.action', 'audit_log.detail']) as c
  where not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = split_part(c, '.', 1)
      and column_name = split_part(c, '.', 2)
  );
  if v_missing is not null then
    raise exception '0013: expected columns are missing (apply 0001-0012 first): %', v_missing;
  end if;

  if to_regprocedure('extensions.gen_random_bytes(integer)') is null then
    raise exception '0013 needs pgcrypto''s gen_random_bytes in schema extensions (as on Supabase)';
  end if;
end;
$guard$;

-- ------------------------------------------------------------------ generate_invite_code
create or replace function public.generate_invite_code()
returns text
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $fn$
declare
  -- 32 symbols, so each symbol is exactly 5 random bits: no modulo bias.
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_random   bytea := extensions.gen_random_bytes(5);   -- 40 bits = 8 symbols
  v_bits     bigint := 0;
  v_code     text := '';
  v_i        int;
begin
  for v_i in 0 .. 4 loop
    v_bits := (v_bits << 8) | get_byte(v_random, v_i);
  end loop;
  for v_i in 0 .. 7 loop
    v_code := v_code || substr(c_alphabet, 1 + ((v_bits >> (5 * v_i)) & 31)::int, 1);
  end loop;
  return v_code;
end;
$fn$;

revoke all on function public.generate_invite_code() from public, anon, authenticated;

-- ------------------------------------------------------------------ issue_invite
-- Same signature, same result (code, expires_at); body rewritten without
-- ambiguous references.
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
  c_max_live   constant int := 10;
  v_owner_id   uuid := auth.uid();
  v_expires_at timestamptz := now() + p_ttl;
  v_code       text;
  v_live       int;
  v_tries      int := 0;
begin
  if v_owner_id is null then
    raise exception 'not authenticated';
  end if;

  -- One issuer at a time per owner, so concurrent calls cannot both pass the cap.
  perform pg_advisory_xact_lock(hashtextextended('vitaliq.issue_invite:' || v_owner_id::text, 0));

  select count(*) into v_live
  from public.invites as inv
  where inv.owner_id = v_owner_id
    and inv.used_at is null
    and inv.revoked_at is null
    and inv.expires_at > now();

  if v_live >= c_max_live then
    raise exception 'too many active invite codes';
  end if;

  if p_metrics is null or array_length(p_metrics, 1) is null then
    raise exception 'an invite must grant at least one metric';
  end if;

  loop
    v_code := public.generate_invite_code();
    v_tries := v_tries + 1;
    begin
      insert into public.invites as inv (code, owner_id, metrics, label, expires_at)
      values (v_code, v_owner_id, p_metrics, p_label, v_expires_at);
      exit;
    exception when unique_violation then
      if v_tries >= 5 then
        raise exception 'could not allocate an invite code';
      end if;
    end;
  end loop;

  insert into public.audit_log as al (actor_id, subject_id, action, detail)
  values (v_owner_id, v_owner_id, 'invite.issued', jsonb_build_object('metrics', p_metrics));

  code := v_code;
  expires_at := v_expires_at;
  return next;
end;
$fn$;

revoke all on function public.issue_invite(public.metric_key[], text, interval) from public, anon;
grant execute on function public.issue_invite(public.metric_key[], text, interval) to authenticated;

-- ------------------------------------------------------------------ redeem_invite
-- The result type changes (leading `status` column), which CREATE OR REPLACE
-- cannot do. Nothing in the schema depends on this function.
drop function if exists public.redeem_invite(text);

create function public.redeem_invite(p_code text)
returns table (status text, owner_id uuid, metrics public.metric_key[])
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  c_max_failures constant int := 10;
  c_window       constant interval := interval '15 minutes';
  v_actor_id     uuid := auth.uid();
  v_code         text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_code_hash    text;
  v_failures     int;
  v_invite       public.invites;
begin
  if v_actor_id is null then
    raise exception 'not authenticated';
  end if;

  v_code_hash := 'sha256:' || encode(sha256(convert_to(v_code, 'UTF8')), 'hex');

  -- Serialise this user's attempts: count and record happen under one lock,
  -- held until this transaction ends.
  perform pg_advisory_xact_lock(hashtextextended('vitaliq.redeem_invite:' || v_actor_id::text, 0));

  select count(*) into v_failures
  from public.invite_attempts as att
  where att.actor_id = v_actor_id
    and att.succeeded = false
    and att.at > now() - c_window;

  if v_failures >= c_max_failures then
    status := 'rate_limited';
    return next;
    return;
  end if;

  select inv.* into v_invite
  from public.invites as inv
  where inv.code = v_code
    and inv.used_at is null
    and inv.revoked_at is null
    and inv.expires_at > now()
  for update;

  if v_invite.code is null or v_invite.owner_id = v_actor_id then
    -- Recorded, and the function returns normally, so this row commits.
    insert into public.invite_attempts as att (actor_id, attempted, succeeded)
    values (v_actor_id, v_code_hash, false);
    status := 'invalid';
    return next;
    return;
  end if;

  update public.invites as inv
  set used_at = now(), used_by = v_actor_id
  where inv.code = v_invite.code;

  -- One live share per (owner, viewer): replace its metrics, or create it.
  update public.shares as sh
  set metrics = v_invite.metrics
  where sh.owner_id = v_invite.owner_id
    and sh.viewer_id = v_actor_id
    and sh.revoked_at is null;
  if not found then
    begin
      insert into public.shares as sh (owner_id, viewer_id, metrics)
      values (v_invite.owner_id, v_actor_id, v_invite.metrics);
    exception when unique_violation then
      -- Another transaction created the live share meanwhile.
      update public.shares as sh
      set metrics = v_invite.metrics
      where sh.owner_id = v_invite.owner_id
        and sh.viewer_id = v_actor_id
        and sh.revoked_at is null;
    end;
  end if;

  insert into public.invite_attempts as att (actor_id, attempted, succeeded)
  values (v_actor_id, v_code_hash, true);

  insert into public.audit_log as al (actor_id, subject_id, action, detail)
  values (v_actor_id, v_invite.owner_id, 'invite.redeemed',
          jsonb_build_object('metrics', v_invite.metrics));

  status := 'redeemed';
  owner_id := v_invite.owner_id;
  metrics := v_invite.metrics;
  return next;
end;
$fn$;

revoke all on function public.redeem_invite(text) from public, anon;
grant execute on function public.redeem_invite(text) to authenticated;
