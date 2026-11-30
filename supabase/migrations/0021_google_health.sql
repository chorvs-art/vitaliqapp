-- VITALIQ 0021 - Google Health API replaces the retired Fitbit Web API
--
-- The legacy Fitbit Web API was turned off on 2 November 2026 (HTTP 410). Fitbit and Pixel Watch
-- data is now reached through the Google Health API (health.googleapis.com/v4) with Google OAuth.
-- Legacy Fitbit tokens cannot be migrated; people connect again.
--
-- 1. 'google_health' becomes a provider wherever providers are listed: source_consents (0017),
--    connections (0001), oauth_states and vendor_tokens (0020). 'fitbit' stays allowed in those
--    checks so existing rows and history remain valid; the API refuses new Fitbit connections.
-- 2. vendor_tokens records the verification state of a connection. A Google sign-in is not a
--    linked Google Health account: link_state is 'linked' only after
--    GET /v4/users/me/identity succeeded; 'account_not_linked' keeps the encrypted tokens so the
--    person can link their Google Health profile and verify again without signing in again, and
--    signup_url is the linking address Google returned (validated https on a google.com host).
-- 3. The worker can read link_state (to pull only linked accounts), still no token columns.
--
-- Forward-only. Constraints are replaced by definition, not by guessed names, and the migration
-- stops if a constraint it expects is not found exactly once.

do $c$
declare
  r record;
  v_names text[];
begin
  for r in
    select * from (values
      ('public.source_consents'::regclass, $$provider in ('health_connect', 'healthkit', 'fitbit', 'garmin', 'oura', 'google_health')$$),
      ('public.connections'::regclass, $$provider in ('health_connect', 'healthkit', 'fitbit', 'garmin', 'oura', 'vitaliq_watch', 'pedometer', 'google_health')$$),
      ('public.oauth_states'::regclass, $$provider in ('fitbit', 'garmin', 'oura', 'google_health')$$),
      ('public.vendor_tokens'::regclass, $$provider in ('fitbit', 'garmin', 'oura', 'google_health')$$)
    ) as t(rel, new_check)
  loop
    select array_agg(c.conname) into v_names
    from pg_constraint c
    where c.conrelid = r.rel and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%provider%'
      and pg_get_constraintdef(c.oid) like '%fitbit%';
    if v_names is null or array_length(v_names, 1) <> 1 then
      raise exception '0021: expected exactly one provider check on %, found %', r.rel, coalesce(v_names, '{}');
    end if;
    execute format('alter table %s drop constraint %I', r.rel, v_names[1]);
    execute format('alter table %s add constraint %I check (%s)', r.rel, v_names[1], r.new_check);
  end loop;
end;
$c$;

alter table public.vendor_tokens
  add column if not exists link_state text not null default 'pending'
    check (link_state in ('pending', 'linked', 'account_not_linked')),
  add column if not exists signup_url text
    check (signup_url is null or signup_url ~ '^https://([a-z0-9-]+\.)*google\.com/');

grant select (link_state) on public.vendor_tokens to vitaliq_worker;
