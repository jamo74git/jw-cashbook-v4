-- Synthetic schema only. This is not a database restore or a live seed.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
grant usage on schema auth to authenticated,service_role;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table auth.users(id uuid primary key default gen_random_uuid(),email text,invited_at timestamptz,raw_user_meta_data jsonb);
create table public.hierarchy_levels(id uuid primary key default gen_random_uuid(),name text not null,code text not null unique,level_type text not null,parent_id uuid references public.hierarchy_levels);
create table public.congregations(id uuid primary key default gen_random_uuid(),hierarchy_id uuid not null references public.hierarchy_levels,
  name text not null,code text not null unique,overseership_id uuid references public.hierarchy_levels,
  apostleship_id uuid references public.hierarchy_levels,district_id uuid references public.hierarchy_levels,
  eldership_id uuid references public.hierarchy_levels);
create table public.congregation_settings(id uuid primary key default gen_random_uuid(),congregation_id uuid unique references public.congregations,updated_by uuid references auth.users,proof_mandatory boolean default false);
create table public.user_hierarchy_access(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users,
  role text not null, scope_level text not null,hierarchy_id uuid not null references public.hierarchy_levels,
  congregation_id uuid references public.congregations,status text not null default 'active',start_date timestamptz not null default now(),end_date timestamptz);
create table public.user_congregation_assignments(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users,
  congregation_id uuid not null references public.congregations,assigned_by uuid references auth.users,status text not null,unique(user_id,congregation_id));
create table public.ho_district_assignments(user_id uuid not null references auth.users,district_id uuid not null references public.hierarchy_levels);
create type public.officer_role as enum ('Priest','Underdeacon','Chairperson','Treasurer','Elder','Overseer','Evangelist','Prophet','Apostle');
create table public.officers(id uuid primary key default gen_random_uuid(),congregation_id uuid not null,
  officer_code text not null,first_name text not null,last_name text,rank public.officer_role not null,
  is_interim boolean not null default false,is_active boolean not null default true,service_status text default 'serving',
  start_date date default current_date,end_date date,status text,requested_by uuid,
  unique(congregation_id,officer_code));
create unique index officers_officer_code_uidx on public.officers(officer_code);
create table public.officer_code_counters(apostleship_id uuid primary key,last_value bigint not null);
create table public.cashbook_attachment(id uuid primary key default gen_random_uuid(),congregation_id uuid not null);
create table public.audit_log(id uuid primary key default gen_random_uuid());
create function public.get_my_proof_congregations() returns setof uuid language sql stable security definer
as $$ select congregation_id from public.user_hierarchy_access where user_id=auth.uid() and status='active' and role<>'Secretary' $$;
create function public.get_my_hierarchy_ids() returns setof uuid language sql stable security definer as $$select id from public.congregations$$;
create function public.assign_officer_code() returns trigger language plpgsql security definer as $$begin
  new.officer_code:='legacy';return new;end$$;
create function public.keep_officer_code_immutable() returns trigger language plpgsql as $$begin
  if new.officer_code is distinct from old.officer_code then raise exception 'immutable'; end if; return new;end$$;
create trigger officers_keep_code_immutable before update of officer_code on public.officers
  for each row execute function public.keep_officer_code_immutable();

alter table public.hierarchy_levels enable row level security;
alter table public.officers enable row level security;
alter table public.congregations enable row level security;
alter table public.congregation_settings enable row level security;
alter table public.cashbook_attachment enable row level security;
alter table public.audit_log enable row level security;
alter table public.user_hierarchy_access enable row level security;
create policy old_hierarchy on public.hierarchy_levels for select to authenticated using(true);
create policy old_congregations on public.congregations for select to authenticated using(true);
create policy old_officers on public.officers for select to authenticated using(true);
create policy old_settings on public.congregation_settings for select to authenticated using(true);
create policy old_attachments on public.cashbook_attachment for select to authenticated using(true);
create policy old_audit on public.audit_log for select to authenticated using(true);
create policy own_access on public.user_hierarchy_access for select to authenticated using(user_id=auth.uid());
create policy interim_insert on public.officers for insert to authenticated with check (
  is_interim and status='pending_ho_approval' and exists(select 1 from public.user_hierarchy_access a
  where a.user_id=auth.uid() and a.role in ('Treasurer','Chairperson','Elder') and a.congregation_id=officers.congregation_id));
grant select on all tables in schema public to authenticated;
grant insert on public.officers to authenticated;
