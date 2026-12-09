-- ─────────────────────────────────────────────────────────────────────────────
-- FEAT-003/004 hardening — close two authorisation gaps found in review.
--
-- Objects touched here were created by (and are LIVE from) earlier batches:
--   * public.super_admin_grant           — 20261209140000_super_admin_grant.sql
--   * public.is_super_admin(uuid)         — 20261209140000_super_admin_grant.sql
--   * super_admins_read_self_tier policy  — 20261209140000_super_admin_grant.sql
--   * super_admin_approvals_read_tier     — 20261209142000_super_admin_mfa_approval.sql
--   * sso_connections_read_super / district_sso_read_super — 20261209150000_*.sql
-- This migration corrects them in place with CREATE OR REPLACE / ALTER POLICY /
-- REVOKE only (NO DROP/DELETE), so it can be applied by the MCP connector.
--
-- FINDING 2 (medium) — direct grant bypassed independent approval.
--   super_admin_grant set status='active' unconditionally and, via the upsert, could
--   flip a 'suspended' operator (mid factor-recovery) straight back to 'active'. The
--   user's instruction is: controlled OWNER process for the FIRST operator (seeded in
--   the SQL editor), independent approval + MFA for SUBSEQUENT operators. The in-app
--   direct grant is therefore not needed once a Super Admin exists. We gate it to the
--   BOOTSTRAP case only — it fails closed unless there is NO active Super Admin yet —
--   so no lone Super Admin can mint another active operator, and the suspend-during-
--   recovery control can no longer be undone by a direct grant. (The matching client
--   "Grant now" button is removed; begin/approve activation is the only in-app path.)
--
-- FINDING 3 (low) — super-admin status oracle via is_super_admin(uuid).
--   The RLS policies invoked public.is_super_admin((select auth.uid())), which forced
--   a GRANT EXECUTE ... TO authenticated on the uid-argument form, letting any signed-in
--   user (incl. an HO) probe is_super_admin(<arbitrary uid>) as a boolean oracle. We
--   add a SELF-ONLY wrapper public.is_super_admin_self() (reads auth.uid() internally),
--   repoint every RLS policy at it, and revoke the uid-argument form from authenticated
--   so only service_role (and SECURITY DEFINER callers running as owner) can pass a uid.
--
-- Rollback (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
--   -- finding 3
--   grant execute on function public.is_super_admin(uuid) to authenticated;
--   alter policy super_admins_read_self_tier    on public.super_admins
--     using (public.is_super_admin((select auth.uid())));
--   alter policy super_admin_approvals_read_tier on public.super_admin_approvals
--     using (public.is_super_admin((select auth.uid())));
--   alter policy sso_connections_read_super      on public.sso_connections
--     using (public.is_super_admin((select auth.uid())));
--   alter policy district_sso_read_super         on public.district_sso_connections
--     using (public.is_super_admin((select auth.uid())));
--   drop function if exists public.is_super_admin_self();
--   -- finding 2: restore the prior unconditional body from 20261209140000 if required.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- ── FINDING 3: self-only status wrapper for RLS, uid-form restricted ──────────
-- SECURITY DEFINER so it may read super_admins and call is_super_admin(uuid) as the
-- owner even after authenticated loses EXECUTE on the uid-argument form. It takes NO
-- argument and keys off auth.uid(), so it can only ever report the CALLER's own tier.
create or replace function public.is_super_admin_self()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_super_admin((select auth.uid()));
$$;

revoke all on function public.is_super_admin_self() from public, anon;
grant execute on function public.is_super_admin_self() to authenticated, service_role;

-- Repoint every RLS read policy at the self-only wrapper (ALTER POLICY keeps the
-- policy in place — no DROP). After this, none of them reference the uid-argument form.
alter policy super_admins_read_self_tier on public.super_admins
  using (public.is_super_admin_self());

alter policy super_admin_approvals_read_tier on public.super_admin_approvals
  using (public.is_super_admin_self());

alter policy sso_connections_read_super on public.sso_connections
  using (public.is_super_admin_self());

alter policy district_sso_read_super on public.district_sso_connections
  using (public.is_super_admin_self());

-- Close the oracle: the uid-argument form is no longer executable by authenticated.
-- SECURITY DEFINER callers (every management RPC, import resolver, dho_import_apostleships)
-- run as the function owner and keep access; service_role keeps access for admin-write.
revoke execute on function public.is_super_admin(uuid) from authenticated;

-- ── FINDING 2: gate the direct grant to the bootstrap case only ───────────────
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
  -- Bootstrap-only: the direct grant is permitted ONLY while NO active Super Admin
  -- exists. Once the first operator (seeded by the owner) is active, every subsequent
  -- operator MUST go through the independent-approval workflow (super_admin_begin_
  -- activation + a DIFFERENT approver), so a lone Super Admin cannot mint another one
  -- and cannot flip a suspended (mid factor-recovery) operator back to active here.
  if exists (select 1 from public.super_admins where status = 'active') then
    raise exception 'SUPER_ADMIN_USE_APPROVAL_WORKFLOW' using errcode = '42501';
  end if;
  insert into public.super_admins (user_id, status, approved_by, notes)
    values (p_user_id, 'active', p_actor, p_notes)
  on conflict (user_id) do update
    set status = 'active', approved_by = p_actor,
        notes = coalesce(excluded.notes, public.super_admins.notes);
end $$;

revoke all on function public.super_admin_grant(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.super_admin_grant(uuid, uuid, text) to service_role;

commit;
