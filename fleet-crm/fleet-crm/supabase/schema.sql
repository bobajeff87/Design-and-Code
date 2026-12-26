-- Run once in the Supabase SQL Editor.
create table workspaces (id uuid primary key default gen_random_uuid(), name text not null default 'My workspace');
create table members (workspace_id uuid references workspaces on delete cascade, user_id uuid references auth.users on delete cascade, primary key (workspace_id, user_id));

create function my_workspace() returns uuid language sql stable security definer set search_path = public as
$$ select workspace_id from members where user_id = auth.uid() limit 1 $$;

create table companies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default my_workspace() references workspaces on delete cascade,
  dot_number text not null, name text not null, city text, state text, trucks int default 0,
  phone text, email text, website text, notes text, source text,
  stage text not null default 'New' check (stage in ('New','Contacted','Meeting','Proposal','Won','Lost')),
  follow_up date, do_not_contact boolean not null default false,
  unique (workspace_id, dot_number), unique (id, workspace_id));

create table contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default my_workspace(), company_id uuid not null,
  name text not null, role text, phone text, email text,
  favorite boolean not null default false, confirmed boolean not null default false,
  foreign key (company_id, workspace_id) references companies (id, workspace_id) on delete cascade);

create table activities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default my_workspace(), company_id uuid not null,
  happened_on date not null default current_date, type text not null, body text,
  foreign key (company_id, workspace_id) references companies (id, workspace_id) on delete cascade);

alter table workspaces enable row level security;
alter table members enable row level security;
alter table companies enable row level security;
alter table contacts enable row level security;
alter table activities enable row level security;

create policy own on workspaces for select to authenticated using (id = my_workspace());
create policy own on members for select to authenticated using (user_id = auth.uid());
create policy own on companies for all to authenticated using (workspace_id = my_workspace()) with check (workspace_id = my_workspace());
create policy own on contacts for all to authenticated using (workspace_id = my_workspace()) with check (workspace_id = my_workspace());
create policy own on activities for all to authenticated using (workspace_id = my_workspace()) with check (workspace_id = my_workspace());

grant select on workspaces, members to authenticated;
grant select, insert, update, delete on companies, contacts, activities to authenticated;

create function new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare w uuid;
begin
  insert into workspaces default values returning id into w;
  insert into members values (w, new.id);
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function new_user();
