-- ─────────────────────────────────────────────────────────────────────────────
-- FEAT-003 — Morriscom Super Admin grant (a tier ABOVE Head Office).
--
-- DELIBERATE INVARIANT EXTENSION: the steering invariant "HO is the only admin"
-- is deliberately extended here by a NEW, SEPARATE Super Admin grant, on the
-- explicit written instruction of the project owner ("Use a separate Morriscom
-- Super Admin grant linked to the Supabase Auth user … Morriscom Super Admin alone
-- can validate and run bulk imports"). The Super Admin tier sits ABOVE HO.
--   * It is NOT a hierarchy role: there is no 'SuperAdmin' value in
--     user_hierarchy_access; the grant is this standalone table linked to auth.users.
--   * HO REMAINS the administrator for its assigned hierarchy and is UNCHANGED.
--   * HO must be UNABLE to see or manage Super Admins — enforced here in RLS
--     (only a super admin may read super_admins; nobody may mutate it except the
--     service_role management RPCs below, each of which re-checks is_super_admin).
--
-- Authority model (fail-closed):
--   public.is_super_admin(uid) — SECURITY DEFINER boolean, the single source of truth.
--   Reads/management via SECURITY DEFINER RPCs granted to service_role ONLY, called
--   by the admin-write Edge Function with the caller's auth id as p_actor; each RPC
--   raises 42501 unless p_actor is itself an active super admin.
--
-- The FIRST super admin is seeded by the project owner via the Supabase SQL editor
-- (controlled project-owner process) — see the task findings. Subsequent operators
-- go through FEAT-004 (MFA + independent approval).
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create table if not exists public.super_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  status      text not null default 'active' check (status in ('active', 'revoked')),
  approved_by uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  notes       text
);

alter table public.super_admins enable row level security;

-- Single source of truth. SECURITY DEFINER so it works inside RLS policies and in
-- the service-role RPCs regardless of the caller's own row visibility.
create or replace function public.is_super_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.super_admins s
    where s.user_id = uid and s.status = 'active'
  );
$$;

revoke all on function public.is_super_admin(uuid) from public, anon;
grant execute on function public.is_super_admin(uuid) to authenticated, service_role;

-- ONLY a super admin may read the grant table. HO and every other authenticated
-- user get zero rows (policy evaluates false) — they cannot even enumerate it.
-- There is NO insert/update/delete policy: direct mutation is impossible for every
-- client role; the only writers are the service_role management RPCs below.
grant select on public.super_admins to authenticated;
revoke insert, update, delete on public.super_admins from authenticated, anon;

-- auth.uid() wrapped in a scalar subselect so RLS evaluates it once per query
-- (avoids the auth_rls_initplan advisor), per Supabase RLS performance guidance.
create policy super_admins_read_self_tier on public.super_admins
  as restrictive for select to authenticated
  using (public.is_super_admin((select auth.uid())));

-- ── Super-admin management RPCs (SEPARATE path, never reachable by an HO) ──────
-- Each re-checks is_super_admin(p_actor) in-RPC and fails closed with 42501.
-- Granted to service_role only; admin-write calls them with userData.user.id.

create or replace function public.super_admin_list(p_actor uuid)
returns table (user_id uuid, status text, approved_by uuid, created_at timestamptz, notes text)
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
    select s.user_id, s.status, s.approved_by, s.created_at, s.notes
    from public.super_admins s
    order by s.created_at;
end $$;

create or replace function public.super_admin_grant(p_actor uuid, p_user_id uuid, p_notes text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'SUPER_ADMIN_TARGET_REQUIRED' using errcode = '22023';
  end if;
  insert into public.super_admins (user_id, status, approved_by, notes)
    values (p_user_id, 'active', p_actor, p_notes)
  on conflict (user_id) do update
    set status = 'active', approved_by = p_actor,
        notes = coalesce(excluded.notes, public.super_admins.notes);
end $$;

create or replace function public.super_admin_revoke(p_actor uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'SUPER_ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'SUPER_ADMIN_TARGET_REQUIRED' using errcode = '22023';
  end if;
  -- An operator may not revoke their own grant (avoids self-lockout; a second
  -- super admin must do it — mirrors the independent-approval intent of FEAT-004).
  if p_user_id = p_actor then
    raise exception 'SUPER_ADMIN_NO_SELF_REVOKE' using errcode = '22023';
  end if;
  update public.super_admins set status = 'revoked' where user_id = p_user_id;
end $$;

revoke all on function public.super_admin_list(uuid)              from public, anon, authenticated, service_role;
revoke all on function public.super_admin_grant(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.super_admin_revoke(uuid, uuid)      from public, anon, authenticated, service_role;
grant execute on function public.super_admin_list(uuid)              to service_role;
grant execute on function public.super_admin_grant(uuid, uuid, text) to service_role;
grant execute on function public.super_admin_revoke(uuid, uuid)      to service_role;

commit;
