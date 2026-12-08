-- ─────────────────────────────────────────────────────────────────────────────
-- FEAT-005 — Per-District Microsoft Entra sign-in scaffolding ("District Setup").
--
-- Adds two config tables that record, per District, an APPROVED Entra connection and
-- its rollout state. Enforcement is IMPLEMENTED in the client (routeGuard +
-- reconnect revalidation) but GATED OFF behind `enforced = false` (the default), so
-- existing Head Office password login keeps resolving UNCHANGED until pilot
-- acceptance + an agreed cutover date flips a District to enforced.
--
-- AUTHORITY MODEL (fail-closed): ONLY a Morriscom Super Admin may read or manage
-- these tables. This mirrors super_admins exactly:
--   * RLS SELECT is restricted to is_super_admin((select auth.uid())); HO and every
--     other authenticated user read zero rows (cannot even enumerate the config).
--   * There is NO insert/update/delete policy — direct mutation is impossible for
--     every client role. The ONLY writers are the service_role SECURITY DEFINER RPCs
--     below, each of which re-checks is_super_admin(p_actor) and fails closed (42501).
--   * A self-scoped probe public.my_district_entra_gate() returns ONLY the CALLER's
--     own enforced Districts (joined through ho_district_assignments), so the client
--     gate can evaluate enforcement without ever exposing another District's config.
--
-- One approved connection per District initially; multiple Districts MAY reference the
-- SAME sso_connections row (a tenant shared across Districts). Access is still granted
-- only to the Districts a user is explicitly granted (ho_district_assignments) — the
-- shared connection never widens the grant. That composition is enforced in the client
-- gate and unit-proven.
--
-- Provider CREDENTIALS (tenant client secrets / SAML metadata) are NEVER stored here:
-- these tables hold only the approved tenant id + an opaque IdP connection reference.
-- The provider secret lives in Supabase Auth provider config / Edge secrets only.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- ── Approved Entra connections (one row per approved IdP connection) ──────────
create table if not exists public.sso_connections (
  id                 uuid primary key default gen_random_uuid(),
  entra_tenant_id    text,
  idp_connection_ref text,
  status             text not null default 'pending' check (status in ('pending', 'approved', 'disabled')),
  label              text,
  notes              text,
  created_by         uuid references auth.users(id),
  created_at         timestamptz not null default now()
);

-- ── Per-District rollout + enforcement state ──────────────────────────────────
create table if not exists public.district_sso_connections (
  district_id   uuid primary key references public.hierarchy_levels(id) on delete cascade,
  connection_id uuid references public.sso_connections(id) on delete set null,
  rollout_status text not null default 'pending'
    check (rollout_status in ('pending', 'configuring', 'ready', 'enforced')),
  cutover_date  date,
  enforced      boolean not null default false,
  updated_by    uuid references auth.users(id),
  updated_at    timestamptz not null default now()
);

alter table public.sso_connections           enable row level security;
alter table public.district_sso_connections  enable row level security;

-- Super-admin-only read; no mutation policy (service_role RPCs are the only writers).
grant select on public.sso_connections          to authenticated;
grant select on public.district_sso_connections to authenticated;
revoke insert, update, delete on public.sso_connections          from authenticated, anon;
revoke insert, update, delete on public.district_sso_connections from authenticated, anon;

-- auth.uid() wrapped in a scalar subselect so RLS evaluates it once per query
-- (avoids the auth_rls_initplan advisor), per Supabase RLS performance guidance.
create policy sso_connections_read_super on public.sso_connections
  as restrictive for select to authenticated
  using (public.is_super_admin((select auth.uid())));

create policy district_sso_read_super on public.district_sso_connections
  as restrictive for select to authenticated
  using (public.is_super_admin((select auth.uid())));

-- ── Self-scoped client gate probe (authenticated-executable) ──────────────────
-- Returns ONLY the caller's own enforced Districts (joined through their HO grants)
-- with the approved connection's opaque ref. Empty set => nothing enforced for this
-- caller => the client gate is a no-op and HO login resolves unchanged. It never
-- reveals another user's grant or another District's config.
create or replace function public.my_district_entra_gate()
returns table (district_id uuid, idp_connection_ref text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.district_id, c.idp_connection_ref
  from public.district_sso_connections d
  join public.ho_district_assignments a
    on a.district_id = d.district_id
   and a.user_id = (select auth.uid())
  left join public.sso_connections c
    on c.id = d.connection_id
  where d.enforced = true;
$$;

revoke all on function public.my_district_entra_gate() from public, anon;
grant execute on function public.my_district_entra_gate() to authenticated, service_role;

-- ── Super-admin-only management RPCs (service_role; each re-checks is_super_admin) ──
-- Called by the admin-write Edge Function with the caller's auth id as p_actor. An HO
-- that passes the admin-write gate as HO still gets 42501 here, so can never manage
-- District SSO config.

create or replace function public.sso_connection_list(p_actor uuid)
returns table (id uuid, entra_tenant_id text, idp_connection_ref text, status text, label text, notes text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'DISTRICT_SSO_FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select s.id, s.entra_tenant_id, s.idp_connection_ref, s.status, s.label, s.notes, s.created_at
    from public.sso_connections s
    order by s.created_at;
end $$;

create or replace function public.district_sso_list(p_actor uuid)
returns table (
  district_id uuid, district_name text, district_code text,
  connection_id uuid, entra_tenant_id text, idp_connection_ref text, connection_status text,
  rollout_status text, cutover_date date, enforced boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'DISTRICT_SSO_FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select h.id, h.name, h.code,
           d.connection_id, c.entra_tenant_id, c.idp_connection_ref, c.status,
           d.rollout_status, d.cutover_date, coalesce(d.enforced, false)
    from public.hierarchy_levels h
    left join public.district_sso_connections d on d.district_id = h.id
    left join public.sso_connections c on c.id = d.connection_id
    where h.level_type = 'District'
    order by h.name;
end $$;

create or replace function public.sso_connection_upsert(
  p_actor uuid, p_id uuid, p_entra_tenant_id text, p_idp_connection_ref text,
  p_status text, p_label text, p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'DISTRICT_SSO_FORBIDDEN' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('pending', 'approved', 'disabled') then
    raise exception 'DISTRICT_SSO_BAD_STATUS' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.sso_connections (entra_tenant_id, idp_connection_ref, status, label, notes, created_by)
    values (nullif(btrim(p_entra_tenant_id), ''), nullif(btrim(p_idp_connection_ref), ''),
            coalesce(p_status, 'pending'), nullif(btrim(p_label), ''), nullif(btrim(p_notes), ''), p_actor)
    returning id into v_id;
  else
    update public.sso_connections set
      entra_tenant_id    = nullif(btrim(p_entra_tenant_id), ''),
      idp_connection_ref = nullif(btrim(p_idp_connection_ref), ''),
      status             = coalesce(p_status, status),
      label              = nullif(btrim(p_label), ''),
      notes              = nullif(btrim(p_notes), '')
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'DISTRICT_SSO_CONNECTION_NOT_FOUND' using errcode = '22023';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.district_sso_set(
  p_actor uuid, p_district_id uuid, p_connection_id uuid,
  p_rollout_status text, p_cutover_date date, p_enforced boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin(p_actor) then
    raise exception 'DISTRICT_SSO_FORBIDDEN' using errcode = '42501';
  end if;
  if p_district_id is null then
    raise exception 'DISTRICT_SSO_DISTRICT_REQUIRED' using errcode = '22023';
  end if;
  -- Structural check: the target MUST be a District node.
  if not exists (
    select 1 from public.hierarchy_levels h
    where h.id = p_district_id and h.level_type = 'District'
  ) then
    raise exception 'DISTRICT_SSO_NOT_A_DISTRICT' using errcode = '22023';
  end if;
  if p_rollout_status is not null
     and p_rollout_status not in ('pending', 'configuring', 'ready', 'enforced') then
    raise exception 'DISTRICT_SSO_BAD_ROLLOUT' using errcode = '22023';
  end if;
  insert into public.district_sso_connections
    (district_id, connection_id, rollout_status, cutover_date, enforced, updated_by, updated_at)
  values
    (p_district_id, p_connection_id, coalesce(p_rollout_status, 'pending'),
     p_cutover_date, coalesce(p_enforced, false), p_actor, now())
  on conflict (district_id) do update set
    connection_id  = excluded.connection_id,
    rollout_status = excluded.rollout_status,
    cutover_date   = excluded.cutover_date,
    enforced       = excluded.enforced,
    updated_by     = excluded.updated_by,
    updated_at     = now();
end $$;

revoke all on function public.sso_connection_list(uuid)                                   from public, anon, authenticated, service_role;
revoke all on function public.district_sso_list(uuid)                                     from public, anon, authenticated, service_role;
revoke all on function public.sso_connection_upsert(uuid, uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.district_sso_set(uuid, uuid, uuid, text, date, boolean)     from public, anon, authenticated, service_role;
grant execute on function public.sso_connection_list(uuid)                                   to service_role;
grant execute on function public.district_sso_list(uuid)                                     to service_role;
grant execute on function public.sso_connection_upsert(uuid, uuid, text, text, text, text, text) to service_role;
grant execute on function public.district_sso_set(uuid, uuid, uuid, text, date, boolean)     to service_role;

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
--
-- drop function if exists public.district_sso_set(uuid, uuid, uuid, text, date, boolean);
-- drop function if exists public.sso_connection_upsert(uuid, uuid, text, text, text, text, text);
-- drop function if exists public.district_sso_list(uuid);
-- drop function if exists public.sso_connection_list(uuid);
-- drop function if exists public.my_district_entra_gate();
-- drop policy if exists district_sso_read_super on public.district_sso_connections;
-- drop policy if exists sso_connections_read_super on public.sso_connections;
-- drop table if exists public.district_sso_connections;
-- drop table if exists public.sso_connections;
-- ─────────────────────────────────────────────────────────────────────────────
