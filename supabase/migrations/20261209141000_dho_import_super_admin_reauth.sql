-- ─────────────────────────────────────────────────────────────────────────────
-- FEAT-003 — Re-authorise DHO bulk imports to Morriscom Super Admin ONLY.
--
-- The DHO patch (20261128200000_dho_imports.sql) authorised imports via active
-- HO/District access PLUS a matching ho_district_assignments row (the
-- cashbook_import_private.dho_districts resolver). The project owner's instruction
-- is that "Morriscom Super Admin alone can validate and run bulk imports", so this
-- migration moves the import-entry authority onto the Super Admin grant while
-- PRESERVING the structural checks (apostleship-under-district) and the whole
-- invitation state machine unchanged.
--
-- How the re-authorisation is achieved without rewriting the large batch/step
-- function bodies:
--   * A NEW import-scope resolver, cashbook_import_private.import_scope_districts(),
--     returns ALL districts for a super admin and NOTHING for anyone else.
--   * cashbook_import_private.assert_scope() — the single structural chokepoint that
--     dho_import_batch AND dho_users_import_step both call before doing any work — is
--     rewritten to (a) fail closed with 42501 unless p_actor is_super_admin, (b) fail
--     closed with 42501 unless the caller's token is MFA-verified (auth.jwt()->>'aal'
--     = 'aal2'), so the MFA control holds on the direct Data API path and not only in
--     the Edge handlers, and (c) still require the selected Apostleship's parent
--     District to be in the resolver's set (preserving apostleship-under-district).
--   * public.dho_import_apostleships() (the selector) is rewritten the same way.
-- Result: imports (and direct Data API calls to dho_import_batch, which is granted
-- to authenticated) are denied to HO and every non-super caller; a super admin sees
-- every district's apostleships.
--
-- NOTE on reference-data RLS: cashbook_import_private.dho_districts() is deliberately
-- LEFT UNCHANGED. It is consumed by 20261128201000 (get_my_hierarchy_ids,
-- my_congregations, cashbook_reference_*) to give an HO its normal district-wide
-- reference visibility. That HO data visibility is unrelated to import AUTHORITY and
-- must be preserved, so only the import path is re-pointed at import_scope_districts.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- Import-entry scope: all districts for a super admin, none otherwise.
create or replace function cashbook_import_private.import_scope_districts(p_actor uuid)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select d.id
  from public.hierarchy_levels d
  where d.level_type = 'District'
    and public.is_super_admin(p_actor)
$$;

-- Structural chokepoint for dho_import_batch and dho_users_import_step.
create or replace function cashbook_import_private.assert_scope(p_actor uuid, p_apostleship uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare v_district uuid;
begin
  -- Super-admin-only entry (also covers direct Data API callers of dho_import_batch).
  if not public.is_super_admin(p_actor) then
    raise exception 'IMPORT_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;
  -- MFA (AAL2) is required for EVERY import, including a direct PostgREST/Data API call.
  -- The Edge import handler already enforces aal2, so the legitimate caller's token
  -- carries it and still passes here; a Super Admin on a password-only (aal1) session
  -- calling dho_import_batch/dho_users_import_step directly is refused. Fail closed when
  -- the aal claim is absent. assert_scope is the single chokepoint both callers reach,
  -- so this covers validate AND commit for congregations, officers and users.
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'IMPORT_MFA_REQUIRED' using errcode = '42501';
  end if;
  -- Preserve apostleship-under-district: the selected node must be an Apostleship
  -- whose parent District is in the (super-admin) import scope.
  select a.parent_id into v_district
  from public.hierarchy_levels a
  where a.id = p_apostleship and a.level_type = 'Apostleship'
    and a.parent_id in (select cashbook_import_private.import_scope_districts(p_actor));
  if not found then
    raise exception 'IMPORT_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;
  return v_district;
end $$;

-- Apostleship selector (RPC the ImportsScreen calls to populate the picker).
create or replace function public.dho_import_apostleships()
returns table(code text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.code, a.name
  from public.hierarchy_levels a
  where a.level_type = 'Apostleship'
    and public.is_super_admin(auth.uid())
    and a.parent_id in (select cashbook_import_private.import_scope_districts(auth.uid()))
  order by a.name, a.code
$$;

commit;
