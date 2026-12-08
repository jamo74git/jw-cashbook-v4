-- Focused reference-data isolation. Retest imports, the capture cache and review screens together.
begin;
create function cashbook_import_private.my_congregations()
returns setof uuid language sql stable set search_path = '' as $$
  with access as (
    select scope_level, hierarchy_id, congregation_id
    from public.user_hierarchy_access
    where user_id=auth.uid() and status='active' and start_date<=now() and (end_date is null or end_date>=now())
  )
  select c.id from public.congregations c where
    c.district_id in (select cashbook_import_private.dho_districts(auth.uid()))
    or exists(select 1 from access a where
      (a.scope_level='Congregation' and a.congregation_id=c.id and a.hierarchy_id=c.hierarchy_id)
      or (a.scope_level='Eldership' and a.hierarchy_id=c.eldership_id)
      or (a.scope_level='Overseership' and a.hierarchy_id=c.overseership_id)
      or (a.scope_level='Apostleship' and a.hierarchy_id=c.apostleship_id))
$$;

create function public.cashbook_reference_congregations()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select cashbook_import_private.my_congregations()
$$;
create function public.cashbook_reference_hierarchy()
returns setof uuid language sql stable security definer set search_path = '' as $$
  with recursive roots(id) as (
    select cashbook_import_private.dho_districts(auth.uid())
    union
    select a.hierarchy_id from public.user_hierarchy_access a
      join public.hierarchy_levels h on h.id=a.hierarchy_id and h.level_type=a.scope_level
      where a.user_id=auth.uid() and a.status='active' and a.start_date<=now()
        and (a.end_date is null or a.end_date>=now())
        and a.scope_level in ('Apostleship','Overseership','Eldership')
  ), descendants(id) as (
    select id from roots
    union
    select h.id from public.hierarchy_levels h join descendants d on h.parent_id=d.id
  ), ancestors(id) as (
    select id from descendants
    union
    select h.parent_id from public.hierarchy_levels h join ancestors a on a.id=h.id
      where h.parent_id is not null
  ), reference_ancestors(id) as (
    select unnest(array[c.hierarchy_id,c.eldership_id,c.overseership_id,c.apostleship_id,c.district_id])
    from public.congregations c where c.id in (select cashbook_import_private.my_congregations())
    union
    select h.parent_id from public.hierarchy_levels h join reference_ancestors a on a.id=h.id
      where h.parent_id is not null
  )
  select id from ancestors union select id from reference_ancestors where id is not null
$$;
revoke all on function cashbook_import_private.my_congregations() from public,anon,authenticated,service_role;
revoke all on function public.cashbook_reference_congregations(),public.cashbook_reference_hierarchy()
  from public,anon,authenticated,service_role;
grant execute on function public.cashbook_reference_congregations(),public.cashbook_reference_hierarchy()
  to authenticated;

-- Restrictive gates compose with existing SELECT/ALL policies even if the named
-- permissive policies change. Keep existing writes unchanged.
create policy cashbook_scoped_officer_read on public.officers as restrictive for select to authenticated
  using (congregation_id in (select public.cashbook_reference_congregations()));
create policy cashbook_scoped_congregation_read on public.congregations as restrictive for select to authenticated
  using (id in (select public.cashbook_reference_congregations()));
create policy cashbook_scoped_hierarchy_read on public.hierarchy_levels as restrictive for select to authenticated
  using (id in (select public.cashbook_reference_hierarchy()));
create policy cashbook_scoped_settings_read on public.congregation_settings as restrictive for select to authenticated
  using (congregation_id in (select public.cashbook_reference_congregations()));
create policy cashbook_scoped_attachment_read on public.cashbook_attachment as restrictive for select to authenticated
  using (congregation_id in (select public.get_my_proof_congregations()));

-- Narrow the general helper's District path, while retaining legacy non-District
-- access semantics for workflows outside this change (e.g. Eldership reviews).
create or replace function public.get_my_hierarchy_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  with me as (
    select a.scope_level,a.hierarchy_id,a.congregation_id from public.user_hierarchy_access a
      where a.user_id=auth.uid() and a.status='active' and a.start_date<=now()
        and (a.end_date is null or a.end_date>=now())
  )
  select c.id from public.congregations c where
    c.district_id in (select cashbook_import_private.dho_districts(auth.uid()))
    or exists(select 1 from me where
      (me.scope_level<>'District' and me.congregation_id=c.id)
      or (me.scope_level='Overseership' and me.hierarchy_id=c.overseership_id)
      or (me.scope_level='Apostleship' and me.hierarchy_id=c.apostleship_id)
      or (me.scope_level='Eldership' and me.hierarchy_id=c.eldership_id))
$$;
revoke execute on function public.get_my_hierarchy_ids() from public,anon;
grant execute on function public.get_my_hierarchy_ids() to authenticated;

-- An invited account without a Cashbook role must not gain visibility through
-- the legacy signed-in audit policies. Historical active-user audit scope is a
-- separate review (entity IDs have multiple meanings across event types).
create policy cashbook_require_active_access_to_read_audit on public.audit_log as restrictive for select to authenticated
  using (exists(select 1 from public.user_hierarchy_access a where a.user_id=auth.uid()
    and a.status='active' and a.start_date<=now() and (a.end_date is null or a.end_date>=now())));
commit;
