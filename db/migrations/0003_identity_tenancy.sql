-- Release 1: global identity (Better Auth), memberships, invitations, enrollment codes, licences.
-- Existing users keep their ids and password hashes. Personal "institutions" are removed:
-- personal libraries now belong to the user alone.

-- ---------------------------------------------------------------- users = Better Auth "user"
alter table users
  add column email_verified boolean not null default false,
  add column image text,
  add column updated_at timestamptz not null default now(),
  add column platform_role text not null default 'user',
  add column banned boolean not null default false,
  add column ban_reason text,
  add column ban_expires timestamptz,
  add column plan text not null default 'free' check (plan in ('free','self_funded')),
  add column onboarded_at timestamptz,
  add column pending_code text;
-- Accounts created before verification existed are treated as verified.
update users set email_verified = true, onboarded_at = created_at;

-- ---------------------------------------------------------------- institutions = Better Auth "organization"
alter table institutions
  add column slug text,
  add column logo text,
  add column metadata text,
  add column status text not null default 'active' check (status in ('active','suspended'));
update institutions set slug = lower(regexp_replace(name, '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(id::text, 1, 6);
alter table institutions alter column slug set not null;
create unique index institutions_slug_uq on institutions(slug);

-- ---------------------------------------------------------------- memberships = Better Auth "member"
create table memberships (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner','admin','coordinator','course_admin','teacher','contributor','student')),
  status text not null default 'active' check (status in ('active','suspended','deactivated')),
  access_source text not null default 'invitation'
    check (access_source in ('owner','invitation','org_code','sponsored_code','admin_created')),
  code_id uuid,
  status_changed_at timestamptz,
  status_changed_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (institution_id, user_id)
);
create index memberships_user_idx on memberships(user_id);
create index memberships_inst_role_idx on memberships(institution_id, role, status);

-- Move existing users into memberships (personal institutions excluded).
insert into memberships (institution_id, user_id, role, access_source, created_at)
select u.institution_id, u.id,
  case u.role
    when 'admin' then case when u.id = (select u2.id from users u2 where u2.institution_id = u.institution_id and u2.role = 'admin' order by u2.created_at limit 1) then 'owner' else 'admin' end
    when 'lecturer' then 'teacher'
    else 'student' end,
  case when u.role = 'admin' then 'owner' when u.role = 'lecturer' then 'invitation' else 'org_code' end,
  u.created_at
from users u join institutions i on i.id = u.institution_id
where i.kind <> 'personal';

-- ---------------------------------------------------------------- credentials = Better Auth "account"
create table accounts (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  provider_id text not null,
  user_id uuid not null references users(id) on delete cascade,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index accounts_user_idx on accounts(user_id);
create unique index accounts_provider_uq on accounts(provider_id, account_id);
insert into accounts (account_id, provider_id, user_id, password, created_at)
select id::text, 'credential', id, password_hash, created_at from users;

-- ---------------------------------------------------------------- sessions, verification, invitations, rate limits
drop table sessions;
create table auth_sessions (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  impersonated_by uuid references users(id) on delete set null,
  active_organization_id uuid references institutions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index auth_sessions_user_idx on auth_sessions(user_id);

create table verifications (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index verifications_identifier_idx on verifications(identifier);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin','coordinator','course_admin','teacher','contributor','student')),
  status text not null default 'pending',
  expires_at timestamptz not null,
  inviter_id uuid not null references users(id) on delete cascade,
  course_id uuid references spaces(id) on delete set null,
  created_at timestamptz not null default now()
);
create index invitations_inst_idx on invitations(institution_id, status);
create index invitations_email_idx on invitations(lower(email));

create table rate_limits (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  count int not null,
  last_request bigint not null
);

-- ---------------------------------------------------------------- outgoing mail
create table mail_outbox (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  subject text not null,
  body_text text not null,
  kind text not null,
  status text not null default 'queued' check (status in ('queued','sent','failed','kept')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index mail_outbox_to_idx on mail_outbox(lower(to_email), created_at desc);

-- ---------------------------------------------------------------- enrollment codes and licences
create table enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  code text not null unique,
  label text not null,
  purpose text not null default 'student' check (purpose in ('student','sponsored')),
  course_id uuid references spaces(id) on delete set null,
  max_uses int check (max_uses is null or max_uses > 0),
  uses int not null default 0,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index enrollment_codes_inst_idx on enrollment_codes(institution_id, created_at desc);
alter table memberships add constraint memberships_code_fk foreign key (code_id) references enrollment_codes(id) on delete set null;

create table code_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references enrollment_codes(id) on delete cascade,
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  unique (code_id, user_id)
);
create index code_redemptions_inst_idx on code_redemptions(institution_id, redeemed_at desc);

create table licences (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  plan text not null default 'trial' check (plan in ('trial','pilot','standard')),
  seats int not null check (seats >= 0),
  starts_on date not null default current_date,
  ends_on date not null,
  status text not null default 'active' check (status in ('active','suspended','cancelled')),
  notes text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index licences_inst_idx on licences(institution_id, ends_on desc);
-- Existing institutions get a 60-day, 50-seat trial.
insert into licences (institution_id, plan, seats, ends_on)
select id, 'trial', 50, current_date + 60 from institutions where kind <> 'personal';

-- Existing class join codes become enrollment codes tied to their class.
insert into enrollment_codes (institution_id, code, label, course_id, created_by)
select s.institution_id, s.join_code, s.name, s.id, s.owner_id
from spaces s join institutions i on i.id = s.institution_id
where s.kind = 'class' and s.join_code is not null and i.kind <> 'personal';

-- ---------------------------------------------------------------- personal libraries leave institutions
alter table spaces alter column institution_id drop not null;
update spaces set institution_id = null where kind = 'personal';
alter table spaces add constraint spaces_tenant_ck check (
  (kind = 'personal' and institution_id is null and owner_id is not null) or (kind = 'class' and institution_id is not null));
alter table spaces drop column join_code;

alter table ai_usage alter column institution_id drop not null;
update ai_usage set institution_id = null where institution_id in (select id from institutions where kind = 'personal');
update audit_log set institution_id = null where institution_id in (select id from institutions where kind = 'personal');

alter table users drop column institution_id, drop column role, drop column password_hash;
delete from institutions where kind = 'personal';
alter table institutions drop constraint institutions_kind_check;
alter table institutions add constraint institutions_kind_check check (kind in ('university','school','organisation','programme'));
drop index if exists users_email_uq;
create unique index users_email_uq on users (lower(email));

-- ---------------------------------------------------------------- database-level tenant guards
-- A course member must be an active member of the course's institution; personal spaces have no members.
create or replace function guard_space_member() returns trigger language plpgsql as $$
declare inst uuid; k text;
begin
  select institution_id, kind into inst, k from spaces where id = new.space_id;
  if k = 'personal' then raise exception 'personal spaces have no members' using errcode = '23514'; end if;
  if not exists (select 1 from memberships m where m.institution_id = inst and m.user_id = new.user_id) then
    raise exception 'user is not a member of the course institution' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger space_members_tenant before insert or update on space_members
  for each row execute function guard_space_member();

-- An enrollment code's course must belong to the code's institution.
create or replace function guard_code_course() returns trigger language plpgsql as $$
begin
  if new.course_id is not null and not exists (select 1 from spaces s where s.id = new.course_id and s.institution_id = new.institution_id) then
    raise exception 'code course belongs to another institution' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger enrollment_codes_tenant before insert or update on enrollment_codes
  for each row execute function guard_code_course();

create or replace function guard_invitation_course() returns trigger language plpgsql as $$
begin
  if new.course_id is not null and not exists (select 1 from spaces s where s.id = new.course_id and s.institution_id = new.institution_id) then
    raise exception 'invitation course belongs to another institution' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger invitations_tenant before insert or update on invitations
  for each row execute function guard_invitation_course();

-- A redemption must match its code's institution.
create or replace function guard_redemption() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from enrollment_codes c where c.id = new.code_id and c.institution_id = new.institution_id) then
    raise exception 'redemption institution mismatch' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger code_redemptions_tenant before insert or update on code_redemptions
  for each row execute function guard_redemption();
