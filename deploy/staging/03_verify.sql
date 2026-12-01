-- VITALIQ staging - read-only verification after migrations and 02_roles.sql.
-- Run as `postgres`. Changes nothing. Every query lists what is WRONG, so each must return 0 rows.

-- 1. Migrations: the staging schema has everything 0001-0026 create.
select expected as missing_object
  from unnest(array[
    'public.readings', 'public.daily_stream_metrics', 'public.processing_runs', 'public.data_gaps',
    'public.source_consents', 'public.oauth_states', 'public.vendor_tokens', 'public.findings',
    'public.explanations', 'public.notifications', 'public.baselines'
  ]) expected
 where to_regclass(expected) is null
union all
select 'column ' || c from unnest(array[
    'findings.ended_on', 'notifications.push_tickets', 'notifications.receipts_checked_at',
    'notifications.receipt_error', 'vendor_tokens.link_state'
  ]) c
 where not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name || '.' || column_name = c)
union all
select 'constraint ' || n from unnest(array['readings_phone_steps_only', 'findings_ended_after_seen']) n
 where not exists (select 1 from pg_constraint where conname = n)
union all
select 'function ' || f from unnest(array[
    'public.grant_source_consent(text,public.metric_key[],text)', 'public.withdraw_source_consent(text)',
    'public.request_account_deletion_owner()', 'public.cancel_account_deletion_owner()',
    'public.register_push_token(text,text)', 'public.remove_push_token(text)'
  ]) f
 where to_regprocedure(f) is null
union all
select 'policy daily_stream: results reads owner'
 where not exists (select 1 from pg_policies where tablename = 'daily_stream_metrics'
                     and policyname = 'daily_stream: results reads owner');

-- 2. Capability roles: exist, cannot log in, do not inherit, do not bypass RLS.
select r as role_problem
  from unnest(array['vitaliq_ingest', 'vitaliq_worker', 'vitaliq_notifier', 'vitaliq_export',
                    'vitaliq_vendor', 'vitaliq_results', 'vitaliq_account']) r
 where not exists (select 1 from pg_roles where rolname = r
                     and not rolcanlogin and not rolinherit and not rolbypassrls and not rolsuper);

-- 3. Logins: can log in, NOINHERIT, no RLS bypass, not superuser, no CREATEROLE/CREATEDB.
select l as login_problem
  from unnest(array['vitaliq_api', 'vitaliq_worker_login']) l
 where not exists (select 1 from pg_roles where rolname = l and rolcanlogin and not rolinherit
                     and not rolbypassrls and not rolsuper and not rolcreaterole and not rolcreatedb);

-- 4. Memberships: exactly the intended ones (missing or extra), and each usable with SET ROLE.
with intended(login, role) as (values
    ('vitaliq_api', 'vitaliq_ingest'), ('vitaliq_api', 'vitaliq_export'),
    ('vitaliq_api', 'vitaliq_vendor'), ('vitaliq_api', 'vitaliq_results'),
    ('vitaliq_api', 'vitaliq_account'),
    ('vitaliq_worker_login', 'vitaliq_worker'), ('vitaliq_worker_login', 'vitaliq_notifier'),
    ('vitaliq_worker_login', 'vitaliq_vendor'), ('vitaliq_worker_login', 'vitaliq_ingest')),
actual as (
  select m.rolname as login, r.rolname as role, a.set_option
    from pg_auth_members a
    join pg_roles m on m.oid = a.member
    join pg_roles r on r.oid = a.roleid
   where m.rolname in ('vitaliq_api', 'vitaliq_worker_login'))
select 'missing: ' || i.login || ' -> ' || i.role as membership_problem
  from intended i left join actual a using (login, role) where a.role is null
union all
select 'extra: ' || a.login || ' -> ' || a.role from actual a left join intended i using (login, role)
 where i.role is null
union all
select 'no SET option: ' || a.login || ' -> ' || a.role from actual a where not a.set_option;

-- 5. The results role cannot reach raw health or delivery data.
select priv as results_role_problem
  from (values
    (has_table_privilege('vitaliq_results', 'public.readings', 'SELECT'), 'reads readings'),
    (has_table_privilege('vitaliq_results', 'public.daily_stream_metrics', 'SELECT'), 'reads all daily-value columns'),
    (has_column_privilege('vitaliq_results', 'public.daily_stream_metrics', 'sample_count', 'SELECT'), 'reads daily sample counts'),
    (not has_column_privilege('vitaliq_results', 'public.daily_stream_metrics', 'value', 'SELECT'), 'cannot read chart values (0025 missing)'),
    (has_table_privilege('vitaliq_results', 'public.daily_stream_metrics', 'UPDATE'), 'updates daily values'),
    (has_table_privilege('vitaliq_results', 'public.baselines', 'SELECT'), 'reads baselines'),
    (has_table_privilege('vitaliq_results', 'public.push_tokens', 'SELECT'), 'reads push tokens'),
    (has_column_privilege('vitaliq_results', 'public.notifications', 'push_tickets', 'SELECT'), 'reads push tickets'),
    (has_column_privilege('vitaliq_results', 'public.notifications', 'body', 'UPDATE'), 'updates notification text'),
    (has_table_privilege('vitaliq_results', 'public.findings', 'UPDATE'), 'updates findings')
  ) t(granted, priv)
 where granted;

-- 5b. The account role and the app change consent and devices only through the 0026 functions.
select priv as account_boundary_problem
  from (values
    (has_column_privilege('vitaliq_account', 'public.push_tokens', 'token', 'SELECT'), 'account role reads push tokens'),
    (has_table_privilege('vitaliq_account', 'public.source_consents', 'INSERT'), 'account role inserts consent directly'),
    (has_table_privilege('vitaliq_account', 'public.readings', 'SELECT'), 'account role reads readings'),
    (has_table_privilege('authenticated', 'public.source_consents', 'INSERT'), 'app inserts consent directly'),
    (has_column_privilege('authenticated', 'public.source_consents', 'withdrawn_at', 'UPDATE'), 'app withdraws consent directly'),
    (has_table_privilege('authenticated', 'public.push_tokens', 'INSERT'), 'app registers tokens directly'),
    (has_table_privilege('authenticated', 'public.push_tokens', 'DELETE'), 'app deletes tokens directly'),
    (has_function_privilege('authenticated', 'public.grant_source_consent(text,public.metric_key[],text)', 'EXECUTE'), 'app calls the API-only consent function')
  ) t(granted, priv)
 where granted;

-- 6. Health sync stays off until approved: no readings and no consents exist yet.
select 'readings present: ' || count(*) as first_deploy_problem from public.readings having count(*) > 0
union all
select 'consents present: ' || count(*) from public.source_consents having count(*) > 0;
