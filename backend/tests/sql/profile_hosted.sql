-- TEST-ONLY privilege profile "hosted" (the primary profile).
--
-- Reproduces the default ACLs verified on the hosted VITALIQ Supabase project (read-only query
-- Q18, PostgreSQL 17.12) for objects created by `postgres` in schema `public`:
--
--   tables     {postgres=arwdDxtm/postgres,anon=Dxtm/postgres,authenticated=Dxtm/postgres,service_role=Dxtm/postgres}
--   sequences  {postgres=rwU/postgres,anon=rwU/postgres,authenticated=rwU/postgres,service_role=rwU/postgres}
--   functions  {postgres=X/postgres}
--
-- The statements below produce exactly those entries. PostgreSQL lists the owner's item last
-- whatever the grant order, so tests compare each entry with the Q18 literal as an aclitem set
-- (item order carries no meaning). Only the postgres/public entries are modelled: supabase_admin's broader
-- defaults apply to objects supabase_admin creates, never to migrations run as postgres, and
-- other schemas' defaults are irrelevant to the migrations. No global (schema-less) entry for
-- postgres is modelled, because none was reported; PostgreSQL's built-in defaults apply there.

alter default privileges for role postgres in schema public
  grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke select, insert, update, delete on tables from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  grant select, update, usage on sequences to postgres, anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  grant execute on functions to postgres;
