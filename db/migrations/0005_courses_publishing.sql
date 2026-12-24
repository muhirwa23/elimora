-- Courses (class spaces) get catalogue fields and a status; staff can be teachers or contributors;
-- students can be put in groups; materials are drafts until published to the whole course or to groups.

alter table spaces
  add column course_code text,
  add column department text,
  add column programme text,
  add column description text,
  add column status text not null default 'active' check (status in ('active','archived'));
create index spaces_institution_idx on spaces(institution_id, status) where kind = 'class';

alter table space_members drop constraint space_members_role_check;
alter table space_members add constraint space_members_role_check check (role in ('lecturer','contributor','student'));
alter table space_members add column added_by uuid references users(id) on delete set null;

-- Course staff must hold a staff role at the institution; students must hold a student membership.
create or replace function guard_space_member() returns trigger language plpgsql as $$
declare inst uuid; k text; r text;
begin
  select institution_id, kind into inst, k from spaces where id = new.space_id;
  if k = 'personal' then raise exception 'personal spaces have no members' using errcode = '23514'; end if;
  select m.role into r from memberships m where m.institution_id = inst and m.user_id = new.user_id;
  if r is null then raise exception 'user is not a member of the course institution' using errcode = '23514'; end if;
  if new.role = 'student' and r <> 'student' then raise exception 'only students can be enrolled as students' using errcode = '23514'; end if;
  if new.role <> 'student' and r = 'student' then raise exception 'students cannot be course staff' using errcode = '23514'; end if;
  return new;
end $$;

create table course_groups (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (space_id, name)
);

create table course_group_members (
  group_id uuid not null references course_groups(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (group_id, user_id)
);
create index course_group_members_user_idx on course_group_members(user_id);

create or replace function guard_group_member() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from course_groups g join space_members s on s.space_id = g.space_id
                 where g.id = new.group_id and s.user_id = new.user_id and s.role = 'student') then
    raise exception 'group members must be students of the course' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger course_group_members_tenant before insert or update on course_group_members
  for each row execute function guard_group_member();

-- Leaving a course removes the student from its groups.
create or replace function drop_group_memberships() returns trigger language plpgsql as $$
begin
  delete from course_group_members gm using course_groups g
  where g.id = gm.group_id and g.space_id = old.space_id and gm.user_id = old.user_id;
  return old;
end $$;
create trigger space_members_leave after delete on space_members
  for each row execute function drop_group_memberships();

alter table documents
  add column visibility text not null default 'published' check (visibility in ('draft','published')),
  add column published_at timestamptz,
  add column published_by uuid references users(id) on delete set null;
update documents set published_at = created_at;

create table document_audiences (
  document_id uuid not null references documents(id) on delete cascade,
  group_id uuid not null references course_groups(id) on delete cascade,
  primary key (document_id, group_id)
);

create or replace function guard_audience() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from documents d join course_groups g on g.space_id = d.space_id
                 where d.id = new.document_id and g.id = new.group_id) then
    raise exception 'audience group belongs to another course' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger document_audiences_tenant before insert or update on document_audiences
  for each row execute function guard_audience();

create table document_views (
  document_id uuid not null references documents(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  first_viewed_at timestamptz not null default now(),
  last_viewed_at timestamptz not null default now(),
  views int not null default 1,
  primary key (document_id, user_id)
);
