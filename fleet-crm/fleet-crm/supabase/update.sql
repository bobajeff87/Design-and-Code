-- Run once in the Supabase SQL Editor, after schema.sql.
alter table companies add column if not exists tags text;
alter table contacts add column if not exists pos int not null default 0;
alter table activities add column if not exists pos int not null default 0;

-- Saves a company with its contacts and activity in one all-or-nothing step.
create or replace function save_lead(l jsonb) returns void language plpgsql set search_path = public as $$
declare cid uuid;
begin
  insert into companies (dot_number,name,city,state,trucks,phone,email,website,notes,source,stage,follow_up,do_not_contact,tags)
  values (l->>'id', l->>'name', l->>'city', l->>'state', coalesce((l->>'trucks')::int,0), l->>'phone', l->>'email', l->>'web',
    l->>'notes', l->>'source', coalesce(l->>'stage','New'), nullif(l->>'due','')::date, coalesce((l->>'dnc')::boolean,false), l->>'tags')
  on conflict (workspace_id,dot_number) do update set
    name=excluded.name, city=excluded.city, state=excluded.state, trucks=excluded.trucks, phone=excluded.phone, email=excluded.email,
    website=excluded.website, notes=excluded.notes, source=excluded.source, stage=excluded.stage, follow_up=excluded.follow_up,
    do_not_contact=excluded.do_not_contact, tags=excluded.tags
  returning id into cid;
  delete from contacts where company_id = cid;
  delete from activities where company_id = cid;
  insert into contacts (company_id,name,role,phone,email,favorite,confirmed,pos)
  select cid, coalesce(x->>'n',''), x->>'r', x->>'p', x->>'e', coalesce((x->>'fav')::boolean,false), coalesce((x->>'ok')::boolean,false), i
  from jsonb_array_elements(coalesce(l->'people','[]')) with ordinality as t(x,i);
  insert into activities (company_id,happened_on,type,body,pos)
  select cid, coalesce(nullif(x->>'d','')::date,current_date), coalesce(x->>'type','Note'), x->>'text', i
  from jsonb_array_elements(coalesce(l->'log','[]')) with ordinality as t(x,i);
end $$;
grant execute on function save_lead(jsonb) to authenticated;
