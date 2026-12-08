-- HO Create/Reopen Congregation — server-side atomic RPCs.
-- The client CongregationsScreen used a direct insert/update to public.congregations, but
-- congregations has SELECT-only RLS (no HO INSERT/UPDATE policy) and hierarchy_id is NOT NULL
-- with no default/trigger, so creates fail. These SECURITY DEFINER RPCs are called ONLY by the
-- HO-gated admin-write Edge Function (service_role). Each re-checks the actor's District
-- authority IN the function (fail-closed) and raises errcode 42501 when the target District is
-- not in the actor's active ho_district_assignments. Atomic create follows the audited pattern
-- in 20261128200000_dho_imports.sql (dho_import_batch congregations branch): a plpgsql function
-- body is one transaction, so a failed congregations/settings insert rolls back the
-- hierarchy_levels Congregation node — no orphan node.
begin;

create or replace function public.ho_create_congregation(
  p_actor uuid,
  p_name text,
  p_code text,
  p_overseership_level_id uuid,
  p_address text default null,
  p_gps text default null,
  p_contact text default null,
  p_property_status text default 'unknown'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_over public.hierarchy_levels;
  v_apos public.hierarchy_levels;
  v_district uuid;
  v_node_id uuid;
  v_cong_id uuid;
  v_status text := coalesce(nullif(btrim(p_property_status), ''), 'unknown');
begin
  if p_actor is null or p_name is null or btrim(p_name) = ''
    or p_code is null or btrim(p_code) = '' or p_overseership_level_id is null then
    raise exception 'INVALID_CONGREGATION_REQUEST' using errcode = '22023';
  end if;
  if v_status not in ('owned', 'leased', 'unknown') then
    raise exception 'INVALID_PROPERTY_STATUS' using errcode = '22023';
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
    join public.hierarchy_levels d
      on d.id = x.district_id and d.level_type = 'District'
    where a.user_id = p_actor and a.role = 'HO' and a.scope_level = 'District'
      and a.status = 'active' and a.start_date <= now()
      and (a.end_date is null or a.end_date >= now())
      and x.district_id = v_district
  ) then
    raise exception 'CONGREGATION_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;

  -- Atomic: Congregation hierarchy node (parent = overseership node), congregations row, settings.
  insert into public.hierarchy_levels(name, code, level_type, parent_id)
    values (btrim(p_name), btrim(p_code), 'Congregation', p_overseership_level_id)
    returning id into v_node_id;
  insert into public.congregations(
      hierarchy_id, name, code, overseership_id, apostleship_id, district_id,
      property_status, physical_address, gps_location, contact_number, updated_by, updated_at)
    values (
      v_node_id, btrim(p_name), btrim(p_code), p_overseership_level_id, v_apos.id, v_district,
      v_status, nullif(btrim(p_address), ''), nullif(btrim(p_gps), ''), nullif(btrim(p_contact), ''),
      p_actor, now())
    returning id into v_cong_id;
  insert into public.congregation_settings(congregation_id, updated_by)
    values (v_cong_id, p_actor);

  return v_cong_id;
end $$;

create or replace function public.ho_update_congregation(
  p_actor uuid,
  p_id uuid,
  p_property_status text default null,
  p_water_meter_number text default null,
  p_electricity_meter_number text default null,
  p_admin_elder_id uuid default null,
  p_physical_address text default null,
  p_contact_number text default null,
  p_gps_location text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cong public.congregations;
  v_status text := coalesce(nullif(btrim(p_property_status), ''), 'unknown');
begin
  if p_actor is null or p_id is null then
    raise exception 'INVALID_CONGREGATION_REQUEST' using errcode = '22023';
  end if;
  if v_status not in ('owned', 'leased', 'unknown') then
    raise exception 'INVALID_PROPERTY_STATUS' using errcode = '22023';
  end if;

  select * into v_cong from public.congregations where id = p_id;
  if not found then
    raise exception 'CONGREGATION_NOT_FOUND' using errcode = '22023';
  end if;

  -- Authority: the congregation's District must be in the actor's active HO district assignments.
  if not exists (
    select 1
    from public.user_hierarchy_access a
    join public.ho_district_assignments x
      on x.user_id = a.user_id and x.district_id = a.hierarchy_id
    where a.user_id = p_actor and a.role = 'HO' and a.scope_level = 'District'
      and a.status = 'active' and a.start_date <= now()
      and (a.end_date is null or a.end_date >= now())
      and x.district_id = v_cong.district_id
  ) then
    raise exception 'CONGREGATION_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;

  update public.congregations set
    property_status = v_status,
    water_meter_number = nullif(btrim(p_water_meter_number), ''),
    electricity_meter_number = nullif(btrim(p_electricity_meter_number), ''),
    admin_elder_id = p_admin_elder_id,
    physical_address = nullif(btrim(p_physical_address), ''),
    contact_number = nullif(btrim(p_contact_number), ''),
    gps_location = nullif(btrim(p_gps_location), ''),
    updated_at = now(),
    updated_by = p_actor
  where id = p_id;
end $$;

-- Privileged RPCs: service_role only (reached solely through the HO-gated admin-write function).
revoke all on function public.ho_create_congregation(uuid, text, text, uuid, text, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.ho_update_congregation(uuid, uuid, text, text, text, uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ho_create_congregation(uuid, text, text, uuid, text, text, text, text)
  to service_role;
grant execute on function public.ho_update_congregation(uuid, uuid, text, text, text, uuid, text, text, text)
  to service_role;

commit;
