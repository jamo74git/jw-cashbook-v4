-- Overseership Sage settings — metadata columns only.
-- The 10 Sage account code columns already exist on public.overseerships (added by
-- 20261208141622_add_overseership_sage_account_fields). This batch adds ONLY the two
-- updater/timestamp columns stamped when an authorised HO edits the Sage codes through
-- the set_overseership_sage RPC. No data change, no new policy.
-- Rollback: alter table public.overseerships
--   drop column if exists sage_updated_by,
--   drop column if exists sage_updated_at;
begin;

alter table public.overseerships
  add column if not exists sage_updated_by uuid references auth.users(id),
  add column if not exists sage_updated_at timestamptz;

commit;
