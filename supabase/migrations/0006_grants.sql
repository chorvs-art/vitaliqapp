-- VITALIQ 0006 - table privileges
--
-- Why this migration exists: RLS and GRANTs are two independent layers, and
-- 0001-0004 only set up the first one.
--
--   GRANT decides whether a role may attempt an operation at all.
--   RLS decides which rows that operation may touch.
--
-- Without a GRANT, Postgres rejects the statement with 42501 before any policy
-- is consulted. That is what happened on the first run of these migrations:
-- every table returned "permission denied", because this project does not carry
-- the blanket ALTER DEFAULT PRIVILEGES that older Supabase templates applied.
--
-- Fixing it with a blanket "grant all on all tables to anon, authenticated"
-- would work and would be wrong. Each grant below is the narrowest set that the
-- matching RLS policies in 0001-0004 can actually use, so a bug in a policy
-- cannot be widened by an over-broad grant (checklist C2, least privilege).
--
-- `anon` is granted NOTHING. There is no anonymous access to any table in this
-- app: a student who has not signed in uses the on-device engine, which never
-- touches the network.

-- Schema access. Without USAGE, the grants below are unreachable.
grant usage on schema public to authenticated;

-- Belt and braces: make sure nothing anonymous is readable, whatever a future
-- migration or a dashboard click might add.
revoke all on all tables in schema public from anon;

-- ----------------------------------------------------------------- account
-- profiles: read and update own row. No insert (the handle_new_user trigger
-- owns that), no delete (request_account_deletion() owns that).
grant select, update                         on public.profiles           to authenticated;

grant select, insert, update                 on public.preferences        to authenticated;

grant select, insert, update, delete         on public.connections        to authenticated;

-- ----------------------------------------------------------------- health data
-- readings: no UPDATE. A measurement is a fact; corrections arrive as a new row
-- and the dedup index decides which wins. The policy set in 0002 matches.
grant select, insert, delete                 on public.readings           to authenticated;

grant select, insert, update                 on public.daily_metrics      to authenticated;
grant select, insert, update                 on public.baselines          to authenticated;
grant select, insert, update                 on public.findings           to authenticated;

-- explanations: insert-once, never rewritten (NFR-20 reproducibility).
grant select, insert                         on public.explanations       to authenticated;

-- kb_chunks: shared reference text. Read-only to everyone signed in; curation
-- is a migration or a service_role job.
grant select                                 on public.kb_chunks          to authenticated;

-- ----------------------------------------------------------------- sharing
-- shares: SELECT so both sides can see the grant exists, UPDATE so the owner
-- can narrow or revoke it. No INSERT - only redeem_invite() creates a share,
-- which is what stops a client granting itself access to someone else's data.
grant select, update                         on public.shares             to authenticated;

-- invites: SELECT only, and the policy limits it to the owner's own codes.
-- Issuing and revoking go through the RPCs so the caps and audit entries
-- cannot be bypassed (NFR-27).
grant select                                 on public.invites            to authenticated;

-- audit_log: SELECT only, and the policy limits it to rows where the student is
-- the subject. Append-only for everyone - there is no INSERT grant even for the
-- owner, because entries are written by SECURITY DEFINER functions (NFR-12).
grant select                                 on public.audit_log          to authenticated;

-- invite_attempts: deliberately NO grant. It is written only by redeem_invite()
-- running as its owner. A client that could read it could see which codes have
-- been tried; a client that could write it could clear its own rate limit.

-- ----------------------------------------------------------------- notifications
-- notifications: SELECT plus UPDATE (to mark one read). No INSERT: a client
-- that could insert could fake a health alert (FR-14).
grant select, update                         on public.notifications      to authenticated;

grant select, insert, update, delete         on public.push_tokens        to authenticated;

-- ----------------------------------------------------------------- billing / account closure
-- Both read-only. Writes belong to the billing webhook and to the deletion
-- RPCs, all of which run with elevated rights.
grant select                                 on public.subscriptions      to authenticated;
grant select                                 on public.deletion_requests  to authenticated;

-- ----------------------------------------------------------------- sequences
-- audit_log and invite_attempts use bigserial, but authenticated never inserts
-- into them directly, so their sequences stay ungranted on purpose. The
-- SECURITY DEFINER functions that do insert run as the owner.

-- ----------------------------------------------------------------- verification
-- After running this, the following should return no rows. Anything it lists is
-- a table an anonymous caller can reach, which should never happen here.
--
--   select table_name, privilege_type
--   from information_schema.role_table_grants
--   where grantee = 'anon' and table_schema = 'public';
--
-- And this lists any public table still without RLS - also expected to be empty:
--
--   select tablename from pg_tables
--   where schemaname = 'public' and not rowsecurity;
