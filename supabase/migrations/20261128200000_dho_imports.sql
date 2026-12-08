-- Apply through the migration workflow. Reconciles the live legacy officer trigger.
begin;
create schema cashbook_import_private;
revoke all on schema cashbook_import_private from public, anon, authenticated, service_role;

create table cashbook_import_private.operations (
  id uuid primary key, actor uuid not null, apostleship_id uuid not null,
  kind text not null, payload_hash text not null, response jsonb,
  created_at timestamptz not null default now()
);
create table cashbook_import_private.invites (
  email text primary key,
  operation_id uuid not null references cashbook_import_private.operations(id),
  row_number integer not null, target_role text not null,
  scope_id uuid not null, congregation_id uuid, approval_reference text not null,
  state text not null default 'reserved' check (state in ('reserved','sending','invited','complete','needs_review')),
  auth_id uuid, invite_marker uuid not null default gen_random_uuid(), changed_at timestamptz not null default now(),
  unique(operation_id,row_number)
);
create index cashbook_import_invites_operation on cashbook_import_private.invites(operation_id);
create table cashbook_import_private.officer_code_context (
  transaction_id bigint primary key, congregation_id uuid not null, officer_code text not null
);
create table cashbook_import_private.officer_sequences (
  apostleship_id uuid primary key references public.hierarchy_levels(id),
  last_value bigint not null check (last_value > 0)
);
alter table cashbook_import_private.operations enable row level security;
alter table cashbook_import_private.invites enable row level security;
alter table cashbook_import_private.officer_code_context enable row level security;
alter table cashbook_import_private.officer_sequences enable row level security;
revoke all on all tables in schema cashbook_import_private from public, anon, authenticated, service_role;

-- Single DHO authority check. Same access row and explicit matching District assignment.
create function cashbook_import_private.dho_districts(p_actor uuid)
returns setof uuid language sql stable set search_path = '' as $$
  select distinct d.id
  from public.user_hierarchy_access a
  join public.ho_district_assignments x on x.user_id = a.user_id and x.district_id = a.hierarchy_id
  join public.hierarchy_levels d on d.id = x.district_id and d.level_type = 'District'
  where a.user_id = p_actor and a.role = 'HO' and a.scope_level = 'District'
    and a.status = 'active' and a.start_date <= now() and (a.end_date is null or a.end_date >= now())
$$;

create function public.dho_import_apostleships()
returns table(code text, name text)
language sql stable security definer set search_path = '' as $$
  select a.code, a.name from public.hierarchy_levels a
  where a.level_type = 'Apostleship'
    and a.parent_id in (select cashbook_import_private.dho_districts(auth.uid()))
  order by a.name, a.code
$$;

create function cashbook_import_private.assert_scope(p_actor uuid, p_apostleship uuid)
returns uuid language plpgsql stable set search_path = '' as $$
declare v_district uuid;
begin
  select a.parent_id into v_district from public.hierarchy_levels a
  where a.id = p_apostleship and a.level_type = 'Apostleship'
    and a.parent_id in (select cashbook_import_private.dho_districts(p_actor));
  if not found then
    raise exception 'IMPORT_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;
  return v_district;
end $$;

-- Preserve existing rows and UUIDs; verify the referenced relationship before backfill.
alter table public.officers add column apostleship_level_id uuid;
update public.officers o set apostleship_level_id = c.apostleship_id
  from public.congregations c where c.id = o.congregation_id;
alter table public.officers alter column apostleship_level_id set not null;
create unique index cashbook_congregation_apostleship_pair on public.congregations(id, apostleship_id);
alter table public.officers add constraint cashbook_officer_congregation_scope_fk
  foreign key (congregation_id, apostleship_level_id) references public.congregations(id, apostleship_id);

-- Record and assert the scoped replacement before removing verified global code uniqueness.
create unique index cashbook_officer_apostleship_code_key on public.officers(apostleship_level_id, officer_code collate "C");
do $$
begin
  if not exists (
    select 1 from pg_index i join pg_class x on x.oid = i.indexrelid
    join pg_namespace n on n.oid = x.relnamespace
    where n.nspname = 'public' and x.relname = 'officers_officer_code_uidx'
      and i.indrelid = 'public.officers'::regclass and i.indisunique
      and i.indnkeyatts = 1 and pg_get_indexdef(i.indexrelid, 1, true) = 'officer_code'
      and i.indpred is null
  ) then raise exception 'Legacy global officer code index differs from audited baseline'; end if;
  if not exists (
    select 1 from pg_trigger where tgrelid = 'public.officers'::regclass
      and tgname = 'officers_assign_code' and tgfoid = 'public.assign_officer_code()'::regprocedure
      and tgenabled in ('O','A') and tgtype = 7
  ) then raise exception 'Legacy officer trigger differs from audited baseline'; end if;
end $$;
drop index public.officers_officer_code_uidx;
alter table public.officer_code_counters enable row level security;
revoke all on public.officer_code_counters from public, anon, authenticated, service_role;

create or replace function public.assign_officer_code()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_apos uuid; v_code text; v_n bigint; v_next text;
begin
  select a.id, a.code into strict v_apos,v_code
    from public.congregations c join public.hierarchy_levels a on a.id = c.apostleship_id
    where c.id = new.congregation_id and a.level_type = 'Apostleship';
  new.apostleship_level_id := v_apos;
  -- The private import and regular inserts use the same serialisation boundary.
  perform 1 from public.hierarchy_levels where id = v_apos for update;
  if exists (select 1 from cashbook_import_private.officer_code_context cx
    where cx.transaction_id = txid_current() and cx.congregation_id = new.congregation_id
      and cx.officer_code collate "C" = new.officer_code collate "C") then
    return new;
  end if;
  loop
    insert into cashbook_import_private.officer_sequences values (v_apos, 1)
      on conflict (apostleship_id) do update set last_value = officer_sequences.last_value + 1
      returning last_value into v_n;
    if new.is_interim then
      v_next := 'INT-' || lpad(v_n::text, greatest(6, length(v_n::text)), '0');
    else
      v_next := v_code || '-' || lpad(v_n::text, greatest(4, length(v_n::text)), '0');
    end if;
    exit when not exists(select 1 from public.officers o
      where o.apostleship_level_id = v_apos and o.officer_code collate "C" = v_next collate "C");
  end loop;
  new.officer_code := v_next;
  return new;
end $$;
revoke execute on function public.assign_officer_code(), public.keep_officer_code_immutable()
  from public, anon, authenticated, service_role;

create function cashbook_import_private.refresh_officer_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select c.apostleship_id into strict new.apostleship_level_id
    from public.congregations c where c.id = new.congregation_id;
  return new;
end $$;
create trigger cashbook_refresh_officer_scope
  before update of congregation_id, apostleship_level_id on public.officers
  for each row execute function cashbook_import_private.refresh_officer_scope();

create function cashbook_import_private.congregation_target(p_code text, p_apos uuid, p_district uuid,
  p_overseer_code text default null)
returns public.congregations language sql stable set search_path = '' as $$
  select c.* from public.congregations c
  join public.hierarchy_levels o on o.id=c.overseership_id and o.level_type='Overseership'
    and o.parent_id=p_apos
  join public.hierarchy_levels h on h.id=c.hierarchy_id and h.level_type='Congregation'
    and h.code=c.code
  left join public.hierarchy_levels e on e.id=c.eldership_id and e.level_type='Eldership'
    and e.parent_id=o.id
  where c.code=p_code and c.apostleship_id=p_apos and c.district_id=p_district
    and (p_overseer_code is null or o.code=p_overseer_code)
    and (c.eldership_id is null or e.id is not null)
    and (h.parent_id=o.id or h.parent_id=e.id)
$$;

-- Validates even direct RPC calls. Contract complements the bounded Edge request parser.
create function cashbook_import_private.row_valid(p_kind text, r jsonb)
returns boolean language plpgsql stable set search_path = '' as $$
declare k text; v text; req text[]; opts text[] := '{}'; d date; b date;
begin
  if jsonb_typeof(r) is distinct from 'object' then return false; end if;
  case p_kind
    when 'congregations' then req := array['overseership_code','congregation_code','congregation_name'];
    when 'officers' then
      req := array['overseership_code','congregation_code','officer_code','first_name','rank'];
      opts := array['last_name','service_status','start_date','end_date'];
    when 'users' then req := array['email','role','scope_level','scope_code','approval_reference'];
    else return false;
  end case;
  foreach k in array req loop
    if jsonb_typeof(r->k) is distinct from 'string' then return false; end if;
  end loop;
  for k in select jsonb_object_keys(r) loop
    if k = 'row_number' then continue; end if;
    if not (k = any(req || opts)) or jsonb_typeof(r->k) is distinct from 'string' then return false; end if;
    v := r->>k;
    if v = '' and k = any(opts) then continue; end if;
    if v = '' or v ~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'
      or length(v) > (case when k='email' then 254 else 200 end) then return false; end if;
  end loop;
  if p_kind='officers' then
    if length(r->>'officer_code') > 128
      or not (r->>'rank'=any(enum_range(null::public.officer_role)::text[]))
      or coalesce(nullif(r->>'service_status',''),'serving') not in ('serving','resting','freedom_of_city')
    then return false; end if;
    v := nullif(r->>'start_date','');
    if v is not null and v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    b := coalesce(v::date,current_date);
    v := nullif(r->>'end_date','');
    if v is not null and v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    d := v::date;
    if d is not null and d < b then return false; end if;
  elsif p_kind='users' then
    if r->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' or not (
      (r->>'scope_level'='Congregation' and r->>'role' in ('Treasurer','Auditor','Secretary','Chairperson'))
      or (r->>'scope_level'='Overseership' and r->>'role'='Overseer')
    ) then return false; end if;
  end if;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end $$;

create function public.dho_import_batch(p_kind text,p_mode text,p_apostleship_code text,p_rows jsonb,
  p_operation_id uuid default null,p_preview_hash text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid:=auth.uid(); v_apos uuid; v_district uuid; v_operation cashbook_import_private.operations;
  v_hash text; v_no integer := 0; v_row_no integer; v_rows jsonb := '[]'; v_block boolean:=false; v_line_numbers integer[]:='{}';
  r jsonb; v_out jsonb; v_state text; v_key text; v_keys text[]:='{}'; v_over uuid; v_scope uuid;
  v_c public.congregations; v_off public.officers; v_id uuid; v_node public.hierarchy_levels;
  v_match integer; v_email text; v_live_id uuid; v_claim cashbook_import_private.invites;
begin
  if p_kind is null or p_kind not in ('congregations','officers','users') or p_mode is null
    or p_mode not in ('validate','commit') or jsonb_typeof(p_rows) is distinct from 'array'
    or (p_mode='commit' and p_operation_id is null)
  then raise exception 'INVALID_IMPORT_REQUEST' using errcode='22023'; end if;
  if jsonb_array_length(p_rows) not between 1 and (case when p_kind='users' then 20 else 100 end)
    or octet_length(p_rows::text) > 131072
  then raise exception 'INVALID_IMPORT_SIZE' using errcode='22023'; end if;
  select id into v_apos from public.hierarchy_levels where code=p_apostleship_code and level_type='Apostleship';
  v_district:=cashbook_import_private.assert_scope(v_actor,v_apos);
  v_hash := encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
  if p_mode='commit' then
    if p_preview_hash is distinct from v_hash then
      raise exception 'IMPORT_PREVIEW_CHANGED' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('cashbook-import:'||p_operation_id::text,0));
    select * into v_operation from cashbook_import_private.operations where id=p_operation_id;
    if found then
      if v_operation.actor<>v_actor or v_operation.apostleship_id<>v_apos or
        v_operation.kind<>p_kind or v_operation.payload_hash<>v_hash
      then raise exception 'IMPORT_OPERATION_CONFLICT' using errcode='23505'; end if;
      return v_operation.response;
    end if;
    -- Serialise imports for the selected apostleship; ordinary officer inserts share this lock.
    perform 1 from public.hierarchy_levels where id=v_apos for update;
    v_district:=cashbook_import_private.assert_scope(v_actor,v_apos);
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    v_no:=v_no+1; v_row_no:=v_no+1;
    if jsonb_typeof(r->'row_number')='number' and r->>'row_number' ~ '^[0-9]{1,6}$' then
      v_row_no:=(r->>'row_number')::integer;
    end if;
    v_state:='ready'; v_over:=null; v_scope:=null; v_c:=null; v_id:=null;
    v_key:=case p_kind when 'congregations' then r->>'congregation_code'
      when 'officers' then r->>'officer_code' else lower(r->>'email') end;
    if v_row_no=any(v_line_numbers) then v_state:='duplicate_row_number';
    elsif not cashbook_import_private.row_valid(p_kind,r) then
      v_state:='invalid_fields';
    elsif v_key collate "C" = any(v_keys) then
      v_state:='duplicate_in_file';
    elsif p_kind='congregations' then
      select id into v_over from public.hierarchy_levels
      where code=r->>'overseership_code' and level_type='Overseership' and parent_id=v_apos;
      if not found then v_state:='invalid_hierarchy';
      else
        select * into v_c from public.congregations where code=v_key;
        select * into v_node from public.hierarchy_levels where code=v_key;
        if v_c.id is not null or v_node.id is not null then
          if v_c.id is not null and v_c.id=(cashbook_import_private.congregation_target(v_key,v_apos,v_district,r->>'overseership_code')).id
            and v_node.id=v_c.hierarchy_id and v_node.name=v_c.name and v_c.name=r->>'congregation_name'
          then v_state:='already_present'; v_id:=v_c.id;
          else v_state:='existing_record_conflict'; end if;
        end if;
      end if;
    elsif p_kind='officers' then
      v_c:=cashbook_import_private.congregation_target(r->>'congregation_code',v_apos,v_district,r->>'overseership_code');
      if v_c.id is null then v_state:='invalid_hierarchy';
      else
        select * into v_off from public.officers o where o.apostleship_level_id=v_apos
          and o.officer_code collate "C" = v_key collate "C";
        if found then
          if v_off.congregation_id=v_c.id and v_off.first_name=r->>'first_name'
            and v_off.last_name is not distinct from nullif(r->>'last_name','')
            and v_off.rank::text=r->>'rank' and not v_off.is_interim and v_off.is_active
            and v_off.service_status is not distinct from coalesce(nullif(r->>'service_status',''),'serving')
            and (nullif(r->>'start_date','') is null or v_off.start_date=nullif(r->>'start_date','')::date)
            and v_off.end_date is not distinct from nullif(r->>'end_date','')::date
          then v_state:='already_present'; v_id:=v_off.id;
          else v_state:='existing_record_conflict'; end if;
        end if;
      end if;
    else
      if r->>'scope_level'='Congregation' then
        v_c:=cashbook_import_private.congregation_target(r->>'scope_code',v_apos,v_district);
        v_scope:=v_c.hierarchy_id;
      else
        select id into v_scope from public.hierarchy_levels
        where code=r->>'scope_code' and level_type='Overseership' and parent_id=v_apos;
      end if;
      if v_scope is null then v_state:='invalid_hierarchy';
      else
        select * into v_claim from cashbook_import_private.invites where email=v_key;
        select count(*),(array_agg(u.id))[1] into v_match,v_live_id from auth.users u where lower(u.email)=v_key;
        if v_match=1 and exists(select 1 from public.user_hierarchy_access a where a.user_id=v_live_id
            and a.role=r->>'role' and a.hierarchy_id=v_scope and a.scope_level=r->>'scope_level'
            and a.congregation_id is not distinct from v_c.id
            and a.status='active' and a.start_date<=now() and (a.end_date is null or a.end_date>=now()))
          and (v_c.id is null or exists(select 1 from public.user_congregation_assignments x
            where x.user_id=v_live_id and x.congregation_id=v_c.id and x.status='active'))
        then v_state:='already_present';
        elsif v_match>0 or v_claim.email is not null then v_state:='existing_account_review'; end if;
      end if;
    end if;
    v_line_numbers:=array_append(v_line_numbers,v_row_no);
    if v_key is not null then v_keys:=array_append(v_keys,v_key); end if;
    if v_state not in ('ready','already_present') then v_block:=true; end if;
    v_rows:=v_rows||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'row_number',v_row_no,'status',v_state,'id',v_id)));
  end loop;
  v_out:=jsonb_build_object('operation_id',p_operation_id,'can_commit',not v_block,'preview_hash',v_hash,'rows',v_rows);
  if p_mode='validate' or v_block then return v_out; end if;

  begin
    insert into cashbook_import_private.operations(id,actor,apostleship_id,kind,payload_hash)
      values (p_operation_id,v_actor,v_apos,p_kind,v_hash);
    v_no:=0;
    for r in select value from jsonb_array_elements(p_rows) loop
      if v_rows->v_no->>'status'='ready' then
        v_c:=null;
        if p_kind='congregations' then
          select id into strict v_over from public.hierarchy_levels
            where code=r->>'overseership_code' and level_type='Overseership' and parent_id=v_apos;
          insert into public.hierarchy_levels(name,code,level_type,parent_id)
            values(r->>'congregation_name',r->>'congregation_code','Congregation',v_over)
            returning id into v_scope;
          insert into public.congregations(hierarchy_id,name,code,overseership_id,apostleship_id,district_id)
            values(v_scope,r->>'congregation_name',r->>'congregation_code',v_over,v_apos,v_district)
            returning id into v_id;
          insert into public.congregation_settings(congregation_id,updated_by) values(v_id,v_actor);
        elsif p_kind='officers' then
          v_c:=cashbook_import_private.congregation_target(r->>'congregation_code',v_apos,v_district,r->>'overseership_code');
          if v_c.id is null then raise exception 'IMPORT_HIERARCHY_CHANGED' using errcode='22023'; end if;
          insert into cashbook_import_private.officer_code_context values(txid_current(),v_c.id,r->>'officer_code');
          insert into public.officers(congregation_id,officer_code,first_name,last_name,rank,service_status,start_date,end_date)
            values(v_c.id,r->>'officer_code',r->>'first_name',nullif(r->>'last_name',''),
              (r->>'rank')::public.officer_role,coalesce(nullif(r->>'service_status',''),'serving'),
              coalesce(nullif(r->>'start_date','')::date,current_date),nullif(r->>'end_date','')::date)
            returning id into v_id;
          delete from cashbook_import_private.officer_code_context where transaction_id=txid_current();
        else
          if r->>'scope_level'='Congregation' then
            v_c:=cashbook_import_private.congregation_target(r->>'scope_code',v_apos,v_district);
            v_scope:=v_c.hierarchy_id;
          else
            select id into strict v_scope from public.hierarchy_levels
            where code=r->>'scope_code' and level_type='Overseership' and parent_id=v_apos;
          end if;
          insert into cashbook_import_private.invites(email,operation_id,row_number,target_role,scope_id,congregation_id,approval_reference)
            values(lower(r->>'email'),p_operation_id,(v_rows->v_no->>'row_number')::integer,
              r->>'role',v_scope,v_c.id,r->>'approval_reference');
        end if;
        v_rows:=jsonb_set(v_rows,array[v_no::text,'status'],to_jsonb(case when p_kind='users' then 'reserved' else 'created' end));
        if p_kind<>'users' then v_rows:=jsonb_set(v_rows,array[v_no::text,'id'],to_jsonb(v_id),true); end if;
      end if;
      v_no:=v_no+1;
    end loop;
    v_out:=jsonb_build_object('operation_id',p_operation_id,'can_commit',true,'rows',v_rows);
    update cashbook_import_private.operations set response=v_out where id=p_operation_id;
  exception when unique_violation then
    raise exception 'IMPORT_CONCURRENT_CONFLICT_REVALIDATE' using errcode='23505';
  end;
  return v_out;
end $$;

-- The Auth API is outside the database transaction. Claim a row before invoking
-- Auth, record a confirmed UUID separately, and never automatically resend an
-- invitation whose outcome cannot be determined.
create function public.dho_users_import_step(p_actor uuid,p_operation_id uuid,p_row_number integer,
  p_step text,p_auth_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_op cashbook_import_private.operations; j cashbook_import_private.invites;
  v_district uuid; v_cong public.congregations; v_scope text; v_marker text;
begin
  if p_step is null or p_step not in ('claim','record_invite','record_unknown','complete') then
    raise exception 'INVALID_IMPORT_STEP' using errcode='22023';
  end if;
  select * into v_op from cashbook_import_private.operations
    where id=p_operation_id and actor=p_actor and kind='users';
  if not found then raise exception 'IMPORT_SCOPE_FORBIDDEN' using errcode='42501'; end if;
  v_district:=cashbook_import_private.assert_scope(p_actor,v_op.apostleship_id);

  select * into j from cashbook_import_private.invites
    where operation_id=p_operation_id and row_number=p_row_number for update;
  if not found then raise exception 'IMPORT_ROW_NOT_FOUND' using errcode='22023'; end if;
  v_marker:=j.invite_marker::text;
  if j.congregation_id is not null then
    v_scope:='Congregation';
    select * into v_cong from public.congregations where id=j.congregation_id;
    if v_cong.id is null or (cashbook_import_private.congregation_target(v_cong.code,v_op.apostleship_id,v_district)).hierarchy_id
      is distinct from j.scope_id
    then raise exception 'IMPORT_SCOPE_CHANGED' using errcode='42501'; end if;
  else
    v_scope:='Overseership';
    if not exists(select 1 from public.hierarchy_levels where id=j.scope_id and level_type='Overseership'
      and parent_id=v_op.apostleship_id)
    then raise exception 'IMPORT_SCOPE_CHANGED' using errcode='42501'; end if;
  end if;

  if p_step='claim' and j.state='reserved' then
    if exists(select 1 from auth.users where lower(email)=j.email) then
      update cashbook_import_private.invites set state='needs_review',changed_at=now() where email=j.email;
      return jsonb_build_object('status','needs_review');
    end if;
    update cashbook_import_private.invites set state='sending',changed_at=now() where email=j.email;
    return jsonb_build_object('status','send','email',j.email,'marker',v_marker);
  elsif p_step='record_unknown' and j.state='sending' then
    update cashbook_import_private.invites set state='needs_review',changed_at=now() where email=j.email;
    return jsonb_build_object('status','needs_review');
  elsif p_step='record_invite' and j.state='sending' then
    -- The trusted server supplies the UUID from its successful Auth Admin response.
    -- The pending row, matching email and invitation marker tie that UUID to this attempt;
    -- user metadata alone never authorises this RPC or the target role.
    if not exists(select 1 from auth.users u where u.id=p_auth_id and lower(u.email)=j.email
      and u.invited_at is not null and u.raw_user_meta_data->>'cashbook_import_marker'=v_marker)
    then raise exception 'INVITE_IDENTITY_NOT_VERIFIED' using errcode='22023'; end if;
    update cashbook_import_private.invites set state='invited',auth_id=p_auth_id,changed_at=now() where email=j.email;
    return jsonb_build_object('status','invited');
  elsif p_step='complete' and j.state='invited' then
    -- Existing access must never be modified by the importer.
    if not exists(select 1 from auth.users u where u.id=j.auth_id and lower(u.email)=j.email)
      or exists(select 1 from public.user_hierarchy_access where user_id=j.auth_id)
      or exists(select 1 from public.user_congregation_assignments where user_id=j.auth_id)
    then
      update cashbook_import_private.invites set state='needs_review',changed_at=now() where email=j.email;
      return jsonb_build_object('status','needs_review');
    end if;
    insert into public.user_hierarchy_access(user_id,role,scope_level,hierarchy_id,congregation_id,status)
      values(j.auth_id,j.target_role,v_scope,j.scope_id,j.congregation_id,'active');
    if j.congregation_id is not null then
      insert into public.user_congregation_assignments(user_id,congregation_id,assigned_by,status)
        values(j.auth_id,j.congregation_id,p_actor,'active');
    end if;
    update cashbook_import_private.invites set state='complete',changed_at=now() where email=j.email;
    return jsonb_build_object('status','complete');
  end if;
  return jsonb_build_object('status',case when j.state='sending' then 'needs_review' else j.state end);
end $$;

-- Any direct Data API caller still has to pass the database scope/validation checks.
revoke all on all functions in schema cashbook_import_private from public, anon, authenticated, service_role;
revoke all on function public.dho_import_apostleships(), public.dho_import_batch(text,text,text,jsonb,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.dho_import_apostleships(), public.dho_import_batch(text,text,text,jsonb,uuid,text)
  to authenticated;
revoke all on function public.dho_users_import_step(uuid,uuid,integer,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.dho_users_import_step(uuid,uuid,integer,text,uuid) to service_role;
commit;
