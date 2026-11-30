-- TEST-ONLY privilege profile "adversarial" (a deliberate worst case, NOT the hosted state).
--
-- Gives anon, authenticated and service_role every privilege on every table, sequence and
-- function that `postgres` creates in `public`, as older Supabase templates did. Used to prove
-- that the readings path (0009/0010) stays closed and that 0012 removes structural privileges
-- even when the defaults are far broader than the verified hosted ones. Client CRUD beyond
-- 0006 is NOT removed under this profile (0012 only addresses what Q18 verified), so CRUD
-- exactness is asserted only under the hosted profile.

alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on functions to anon, authenticated, service_role;
