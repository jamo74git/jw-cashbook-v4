-- Overseership Sage settings — server-side writer RPC.
-- SECURITY DEFINER function called ONLY by the HO-gated admin-write Edge Function
-- (service_role). It re-checks the actor's District authority IN the function
-- (fail-closed) and raises errcode 42501 when the Overseership's District is not in the
-- actor's active ho_district_assignments. Writes the 10 Sage codes VERBATIM as text
-- (leading zeros preserved; never numeric-coerced) and stamps sage_updated_by/at.
-- Rollback (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
--   drop function if exists public.set_overseership_sage(
--     uuid, uuid, text, text, text, text, text, text, text, text, text, text);
begin;

create or replace function public.set_overseership_sage(
  p_actor uuid,
  p_overseership_level_id uuid,
  p_members_tithing text default null,
  p_officers_tithing text default null,
  p_burial text default null,
  p_expenses text default null,
  p_officers_fund_tithing text default null,
  p_officers_fund_expenses text default null,
  p_officers_fund_supplements text default null,
  p_reserved_1 text default null,
  p_reserved_2 text default null,
  p_reserved_3 text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_over public.hierarchy_levels;
  v_apos public.hierarchy_levels;
  v_district uuid;
begin
  if p_actor is null or p_overseership_level_id is null then
    raise exception 'INVALID_SAGE_REQUEST' using errcode = '22023';
  end if;

  -- Resolve the Overseership node and its District (Overseership -> Apostleship -> District).
  select * into v_over from public.hierarchy_levels
    where id = p_overseership_level_id and level_type = 'Overseership';
  if not found then
    raise exception 'INVALID_OVERSEERSHIP' using errcode = '22023';
  end if;
  select * into v_apos from public.hierarchy_levels
    where id = v_over.parent_id and level_type = 'Apostleship';
  if not found then
    raise exception 'INVALID_OVERSEERSHIP' using errcode = '22023';
  end if;
  v_district := v_apos.parent_id;

  -- Authority: the resolved District must be in the actor's active HO district assignments.
  if not exists (
    select 1
    from public.user_hierarchy_access a
    join public.ho_district_assignments x
      on x.user_id = a.user_id and x.district_id = a.hierarchy_id
    where a.user_id = p_actor and a.role = 'HO' and a.scope_level = 'District'
      and a.status = 'active' and a.start_date <= now()
      and (a.end_date is null or a.end_date >= now())
      and x.district_id = v_district
  ) then
    raise exception 'SAGE_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;

  -- Write the 10 codes as TEXT verbatim. btrim strips only surrounding whitespace and
  -- never touches interior/leading zeros; nullif maps an empty string to NULL.
  update public.overseerships set
    sage_congregational_members_tithing_account  = nullif(btrim(p_members_tithing), ''),
    sage_congregational_officers_tithing_account = nullif(btrim(p_officers_tithing), ''),
    sage_congregational_burial_account           = nullif(btrim(p_burial), ''),
    sage_congregational_expenses_account         = nullif(btrim(p_expenses), ''),
    sage_officers_fund_tithing_account           = nullif(btrim(p_officers_fund_tithing), ''),
    sage_officers_fund_expenses_account          = nullif(btrim(p_officers_fund_expenses), ''),
    sage_officers_fund_supplements_account       = nullif(btrim(p_officers_fund_supplements), ''),
    sage_reserved_account_1                      = nullif(btrim(p_reserved_1), ''),
    sage_reserved_account_2                      = nullif(btrim(p_reserved_2), ''),
    sage_reserved_account_3                      = nullif(btrim(p_reserved_3), ''),
    sage_updated_by = p_actor,
    sage_updated_at = now()
  where overseership_level_id = p_overseership_level_id;

  if not found then
    raise exception 'OVERSEERSHIP_NOT_FOUND' using errcode = '22023';
  end if;
end $$;

-- Privileged RPC: service_role only (reached solely through the HO-gated admin-write function).
revoke all on function public.set_overseership_sage(
  uuid, uuid, text, text, text, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_overseership_sage(
  uuid, uuid, text, text, text, text, text, text, text, text, text, text)
  to service_role;

commit;
