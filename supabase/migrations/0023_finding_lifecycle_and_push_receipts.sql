-- VITALIQ 0023 - findings that end, and push receipts
--
-- 1. Findings end. Until now a server finding only ever extended `last_seen`, so a change that had
--    settled still looked current. The worker now sets `ended_on` to the first evaluated day on
--    which the finding was no longer present (the run broke, or the reading returned inside the
--    band, or its metrics were folded into a multi-metric pattern). A later run with a new start
--    day is a new finding; only the same uninterrupted run (same kind, metrics and start day,
--    e.g. after a pattern falls back to fewer metrics) re-opens its row. Rows written by the
--    on-device engine (`engine` other than
--    'server_mean_sd_42d') are never touched.
--
-- 2. Push receipts (Expo push service, docs.expo.dev "Sending notifications"). A ticket with
--    status "ok" only means Expo accepted the message; the receipt, available about 15 minutes
--    later and for 24 hours, says whether it reached the platform. The notifier stores each
--    accepted ticket id with the token it was sent to, later fetches the receipts, records the
--    first receipt error, and deletes tokens whose receipt says `DeviceNotRegistered`.
--
-- Safety: forward-only, additive columns, no data changes. The notifier gains column-level
-- access to its own bookkeeping columns only; the worker's existing UPDATE on findings covers
-- `ended_on`. Local migration file only until the developer approves a hosted deployment.

-- ----------------------------------------------------------------- 1. finding lifecycle
alter table public.findings
  add column if not exists ended_on date;

alter table public.findings
  add constraint findings_ended_after_seen check (ended_on is null or ended_on > last_seen);

create index if not exists findings_user_open_idx
  on public.findings (user_id) where ended_on is null;

-- ----------------------------------------------------------------- 2. push receipts
alter table public.notifications
  -- [{"id": "<expo ticket id>", "token_id": "<push_tokens.id>"}], accepted tickets only.
  add column if not exists push_tickets jsonb not null default '[]'::jsonb,
  add column if not exists receipts_checked_at timestamptz,
  add column if not exists receipt_error text;

alter table public.notifications
  add constraint notifications_push_tickets_array check (jsonb_typeof(push_tickets) = 'array');

grant select (push_tickets, receipts_checked_at, receipt_error) on public.notifications to vitaliq_notifier;
grant update (push_tickets, receipts_checked_at, receipt_error) on public.notifications to vitaliq_notifier;
