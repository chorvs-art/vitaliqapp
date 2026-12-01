-- VITALIQ 0016 - least-privilege role for push delivery
--
-- The nightly worker (0014) writes notifications with delivery = 'pending'. A delivery step
-- (backend/app/processing/push_delivery.py) sends them through the Expo push service and records
-- the outcome. It runs as vitaliq_notifier, which can:
--
--   * read notifications and update only their delivery bookkeeping (sent_at, delivery,
--     delivery_error) - never title, body, kind, read_at or the owner;
--   * read push tokens (user_id, token) and delete a token the push service reports as no
--     longer registered.
--
-- Notification text written by the worker never contains values or metric names, because it can
-- appear on a lock screen. The role has no access to readings, daily values, baselines,
-- findings, explanations, sharing or profiles. It works across users (it is a system sender), so
-- its policies are not owner-pinned; its column grants are what keep it narrow.
--
-- Forward-only. No data is changed by this migration.

do $r$
begin
  if not exists (select 1 from pg_roles where rolname = 'vitaliq_notifier') then
    create role vitaliq_notifier nologin noinherit nobypassrls;
  end if;
end;
$r$;

grant usage on schema public to vitaliq_notifier;

grant select (id, user_id, kind, title, body, created_at, sent_at, delivery) on public.notifications
  to vitaliq_notifier;
grant update (sent_at, delivery, delivery_error) on public.notifications to vitaliq_notifier;

create policy "notifications: notifier reads" on public.notifications
  for select to vitaliq_notifier using (true);
create policy "notifications: notifier records delivery" on public.notifications
  for update to vitaliq_notifier using (true) with check (true);

grant select (id, user_id, token, platform) on public.push_tokens to vitaliq_notifier;
grant delete on public.push_tokens to vitaliq_notifier;

create policy "push: notifier reads" on public.push_tokens
  for select to vitaliq_notifier using (true);
create policy "push: notifier prunes unregistered" on public.push_tokens
  for delete to vitaliq_notifier using (true);
