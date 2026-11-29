-- VITALIQ 0004 - notification delivery
--
-- FR-14: health-change notifications are delivered and CANNOT be switched off
-- or paywalled. NFR-29: nothing a subscription gates may be a safety feature.
-- Both are enforced structurally here, not by a comment:
--   * There is no per-user "health alerts off" flag anywhere (see 0001).
--   * enqueue_notification() never consults public.subscriptions.

-- Expo push tokens. One row per device, so a student with a phone and a tablet
-- gets both. Tokens are device identifiers, not secrets, but they are still
-- user-scoped and RLS-protected.
create table public.push_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  token       text not null unique,
  platform    text not null check (platform in ('ios', 'android', 'web')),
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

create index push_tokens_user_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

create policy "push: owner reads" on public.push_tokens
  for select to authenticated using (user_id = (select auth.uid()));

create policy "push: owner inserts" on public.push_tokens
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "push: owner updates" on public.push_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "push: owner deletes" on public.push_tokens
  for delete to authenticated using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------- notifications
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  finding_id  uuid references public.findings (id) on delete set null,
  kind        text not null check (kind in
                ('health_change', 'morning_summary', 'family', 'system')),
  title       text not null,
  body        text not null,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  read_at     timestamptz,
  -- Delivery bookkeeping, so a failed push is visible instead of silent.
  delivery    text not null default 'pending'
                check (delivery in ('pending', 'sent', 'failed', 'skipped')),
  delivery_error text
);

create index notifications_user_idx
  on public.notifications (user_id, created_at desc);

create index notifications_pending_idx
  on public.notifications (delivery, created_at)
  where delivery = 'pending';

alter table public.notifications enable row level security;

create policy "notifications: owner reads" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));

-- The owner may mark one read. They may NOT insert: a client that could insert
-- its own notifications could also fake a health alert.
create policy "notifications: owner marks read" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Called by the device after the on-device engine produces a finding, and by
-- any future server worker. SECURITY DEFINER so the insert policy above can
-- stay absent for clients.
--
-- It deliberately does not look at public.subscriptions. A health_change
-- notification is produced for a free account exactly as for a paid one.
create or replace function public.enqueue_notification(
  p_kind       text,
  p_title      text,
  p_body       text,
  p_finding_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_actor uuid := auth.uid();
  v_id    uuid;
  v_muted boolean;
begin
  if v_actor is null then
    raise exception 'not authenticated';
  end if;

  if p_kind not in ('health_change', 'morning_summary', 'family', 'system') then
    raise exception 'unknown notification kind';
  end if;

  -- A finding, if given, must belong to the caller. Without this check a caller
  -- could attach someone else's finding id to their own notification.
  if p_finding_id is not null
     and not exists (select 1 from public.findings f
                     where f.id = p_finding_id and f.user_id = v_actor) then
    raise exception 'unknown finding';
  end if;

  -- Only the optional kinds respect a preference. health_change and system
  -- are never muted - that is FR-14.
  if p_kind = 'morning_summary' then
    select not morning_summary into v_muted
    from public.preferences where user_id = v_actor;
    if coalesce(v_muted, false) then
      insert into public.notifications (user_id, finding_id, kind, title, body, delivery)
      values (v_actor, p_finding_id, p_kind, p_title, p_body, 'skipped')
      returning id into v_id;
      return v_id;
    end if;
  end if;

  insert into public.notifications (user_id, finding_id, kind, title, body)
  values (v_actor, p_finding_id, p_kind, p_title, p_body)
  returning id into v_id;

  return v_id;
end;
$fn$;

revoke all on function public.enqueue_notification(text, text, text, uuid) from public, anon;
grant execute on function public.enqueue_notification(text, text, text, uuid) to authenticated;
