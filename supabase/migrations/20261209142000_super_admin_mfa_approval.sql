-- ─────────────────────────────────────────────────────────────────────────────
-- FEAT-004 — Super Admin MFA (AAL2) + independent approval + factor recovery.
--
-- Builds on FEAT-003 (public.super_admins + public.is_super_admin). Adds:
--   1) a lifecycle status to super_admins: pending | active | suspended | revoked.
--      is_super_admin() STILL only returns true for status = 'active', so a pending
--      or suspended operator carries NO privileged authority — the server gate
--      (admin-write / import-*) therefore blocks them fail-closed.
--   2) public.super_admin_approvals — an independent-approval ledger for an
--      operator's activation, factor recovery and revocation. A DB CHECK forbids an
--      approver from being the operator (approver_id <> operator_id); every workflow
--      RPC re-checks is_super_admin(p_actor) in-RPC and also forbids self-approval.
--   3) SECURITY DEFINER workflow RPCs (service_role only; admin-write calls them with
--      the caller's auth id). Factor recovery SUSPENDS the operator (privileged access
--      blocked) and requires a DIFFERENT verified Super Admin to approve the
--      replacement factor before restoring 'active'.
--   4) public.my_super_admin_status() — a SELF-ONLY status probe (returns the
--      CALLER's own grant status or 'none') so the client can tell a pending operator
--      that Super Admin access is locked until MFA + approval complete. It reveals
--      only the caller's own row, so HO still cannot see or enumerate Super Admins.
--
-- The aal2 (MFA-verified) requirement itself is enforced on the SERVER in the Edge
-- Functions (they read the verified token's `aal` claim); this migration carries the
-- grant lifecycle + the independent-approval invariants that back it.
--
-- Rollback (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
--   drop function if exists public.my_super_admin_status();
--   drop function if exists public.super_admin_approve_revocation(uuid, uuid);
--   drop function if exists public.super_admin_begin_revocation(uuid, uuid);
--   drop function if exists public.super_admin_approve_factor_reset(uuid, uuid);
--   drop function if exists public.super_admin_begin_factor_reset(uuid, uuid);
--   drop function if exists public.super_admin_approve_activation(uuid, uuid);
--   drop function if exists public.super_admin_begin_activation(uuid, uuid, text);
--   drop function if exists public.super_admin_approvals_list(uuid);
--   drop policy if exists super_admin_approvals_read_tier on public.super_admin_approvals;
--   drop table if exists public.super_admin_approvals;
--   alter table public.super_admins drop constraint if exists super_admins_status_check;
--   alter table public.super_admins add constraint super_admins_status_check
--     check (status in ('active','revoked'));
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- 1) Extend the lifecycle. 0 rows today (first operator is seeded by the owner), so
--    widening the CHECK is safe. is_super_admin() is unchanged (active-only).
alter table public.super_admins drop constraint if exists super_admins_status_check;
alter table public.super_admins add constraint super_admins_status_check
  check (status in ('pending', 'active', 'suspended', 'revoked'));

-- 2) Independent-approval ledger.
create table if not exists public.super_admin_approvals (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references auth.users(id) on delete cascade,
  approver_id uuid references auth.users(id),
  kind        text not null check (kind in ('activation', 'factor_reset', 'revocation')),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  -- A Super Admin can NEVER approve their own request (independent approval).
  constraint super_admin_approvals_approver_distinct
    check (approver_id is null or approver_id <> operator_id)
);

alter table public.super_admin_approvals enable row level security;

create index if not exists super_admin_approvals_operator_idx
  on public.super_admin_approvals(operator_id);

-- ONLY an active Super Admin may read the ledger. No direct mutation for any client
-- role: the sole writers are the service_role RPCs below. HO reads zero rows.
grant select on public.super_admin_approvals to authenticated;
revoke insert, update, delete on public.super_admin_approvals from authenticated, anon;

create policy super_admin_approvals_read_tier on public.super_admin_approvals
  as restrictive for select to authenticated
  using (public.is_super_admin((select auth.uid())));

-- 3) Workflow RPCs. Each is SECURITY DEFINER, search_path='', service_role-only,
--    re-checks is_super_admin(p_actor), and forbids self-approval.

create or replace function public.super_admin_approvals_list(p_actor uuid)
returns table (id uuid, operator_id uuid, approver_id uuid, kind text, status text,
               created_at timestamptz, decided_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select a.id, a.operator_id, a.approver_id, a.kind, a.status, a.created_at, a.decided_at
    from public.super_admin_approvals a
    order by a.status = 'pending' desc, a.created_at desc;
end $$;

-- Register a NEW operator as 'pending' and open an activation request. The operator
-- carries no authority until a DIFFERENT Super Admin approves (is_super_admin stays
-- false while pending).
create or replace function public.super_admin_begin_activation(p_actor uuid, p_user_id uuid, p_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'SUPER_ADMIN_TARGET_REQUIRED' using errcode = '22023';
  end if;
  insert into public.super_admins (user_id, status, approved_by, notes)
    values (p_user_id, 'pending', null, p_notes)
  on conflict (user_id) do update
    set status = 'pending', approved_by = null,
        notes = coalesce(excluded.notes, public.super_admins.notes);
  insert into public.super_admin_approvals (operator_id, kind, status)
    values (p_user_id, 'activation', 'pending')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.super_admin_approve_activation(p_actor uuid, p_approval_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_operator uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  select operator_id into v_operator
  from public.super_admin_approvals
  where id = p_approval_id and kind = 'activation' and status = 'pending'
  for update;
  if not found then
    raise exception 'SUPER_ADMIN_APPROVAL_NOT_FOUND' using errcode = '22023';
  end if;
  if v_operator = p_actor then
    raise exception 'SUPER_ADMIN_NO_SELF_APPROVE' using errcode = '22023';
  end if;
  update public.super_admin_approvals
    set approver_id = p_actor, status = 'approved', decided_at = now()
    where id = p_approval_id;
  update public.super_admins
    set status = 'active', approved_by = p_actor
    where user_id = v_operator;
end $$;

-- Factor recovery: SUSPEND the operator immediately (privileged access blocked), then
-- require a DIFFERENT Super Admin to approve the replacement factor before restoring.
create or replace function public.super_admin_begin_factor_reset(p_actor uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'SUPER_ADMIN_TARGET_REQUIRED' using errcode = '22023';
  end if;
  update public.super_admins set status = 'suspended' where user_id = p_user_id;
  if not found then
    raise exception 'SUPER_ADMIN_TARGET_REQUIRED' using errcode = '22023';
  end if;
  insert into public.super_admin_approvals (operator_id, kind, status)
    values (p_user_id, 'factor_reset', 'pending')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.super_admin_approve_factor_reset(p_actor uuid, p_approval_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_operator uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  select operator_id into v_operator
  from public.super_admin_approvals
  where id = p_approval_id and kind = 'factor_reset' and status = 'pending'
  for update;
  if not found then
    raise exception 'SUPER_ADMIN_APPROVAL_NOT_FOUND' using errcode = '22023';
  end if;
  if v_operator = p_actor then
    raise exception 'SUPER_ADMIN_NO_SELF_APPROVE' using errcode = '22023';
  end if;
  update public.super_admin_approvals
    set approver_id = p_actor, status = 'approved', decided_at = now()
    where id = p_approval_id;
  update public.super_admins set status = 'active' where user_id = v_operator;
end $$;

create or replace function public.super_admin_begin_revocation(p_actor uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'SUPER_ADMIN_TARGET_REQUIRED' using errcode = '22023';
  end if;
  if p_user_id = p_actor then
    raise exception 'SUPER_ADMIN_NO_SELF_REVOKE' using errcode = '22023';
  end if;
  insert into public.super_admin_approvals (operator_id, kind, status)
    values (p_user_id, 'revocation', 'pending')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.super_admin_approve_revocation(p_actor uuid, p_approval_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_operator uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  select operator_id into v_operator
  from public.super_admin_approvals
  where id = p_approval_id and kind = 'revocation' and status = 'pending'
  for update;
  if not found then
    raise exception 'SUPER_ADMIN_APPROVAL_NOT_FOUND' using errcode = '22023';
  end if;
  if v_operator = p_actor then
    raise exception 'SUPER_ADMIN_NO_SELF_APPROVE' using errcode = '22023';
  end if;
  update public.super_admin_approvals
    set approver_id = p_actor, status = 'approved', decided_at = now()
    where id = p_approval_id;
  update public.super_admins set status = 'revoked' where user_id = v_operator;
end $$;

-- 4) Self-only status probe. Reveals ONLY the caller's own grant status (or 'none'),
--    so a pending operator can be told their access is locked, without ever exposing
--    another user's super-admin grant. Executable by authenticated.
create or replace function public.my_super_admin_status()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.status from public.super_admins s where s.user_id = (select auth.uid())),
    'none'
  );
$$;

revoke all on function public.super_admin_approvals_list(uuid)                 from public, anon, authenticated, service_role;
revoke all on function public.super_admin_begin_activation(uuid, uuid, text)   from public, anon, authenticated, service_role;
revoke all on function public.super_admin_approve_activation(uuid, uuid)       from public, anon, authenticated, service_role;
revoke all on function public.super_admin_begin_factor_reset(uuid, uuid)       from public, anon, authenticated, service_role;
revoke all on function public.super_admin_approve_factor_reset(uuid, uuid)     from public, anon, authenticated, service_role;
revoke all on function public.super_admin_begin_revocation(uuid, uuid)         from public, anon, authenticated, service_role;
revoke all on function public.super_admin_approve_revocation(uuid, uuid)       from public, anon, authenticated, service_role;
grant execute on function public.super_admin_approvals_list(uuid)                 to service_role;
grant execute on function public.super_admin_begin_activation(uuid, uuid, text)   to service_role;
grant execute on function public.super_admin_approve_activation(uuid, uuid)       to service_role;
grant execute on function public.super_admin_begin_factor_reset(uuid, uuid)       to service_role;
grant execute on function public.super_admin_approve_factor_reset(uuid, uuid)     to service_role;
grant execute on function public.super_admin_begin_revocation(uuid, uuid)         to service_role;
grant execute on function public.super_admin_approve_revocation(uuid, uuid)       to service_role;

revoke all on function public.my_super_admin_status() from public, anon;
grant execute on function public.my_super_admin_status() to authenticated, service_role;

commit;
