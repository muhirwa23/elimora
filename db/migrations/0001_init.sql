-- Elimora schema v1
create extension if not exists vector;
create extension if not exists pgcrypto;

create table institutions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('university','school','personal')),
  country text not null default 'RW',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  email text not null,
  name text not null,
  password_hash text not null,
  role text not null check (role in ('admin','lecturer','student')),
  birth_year int,
  needs_guardian_consent boolean not null default false,
  guardian_consent_at timestamptz,
  language text not null default 'en',
  created_at timestamptz not null default now()
);
create unique index users_email_uq on users (lower(email));

create table sessions (
  id text primary key,            -- sha256 of the cookie token
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_user_idx on sessions(user_id);

create table guardian_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  guardian_name text not null,
  guardian_contact text not null,
  method text not null,           -- e.g. 'signed paper form', 'school enrolment form'
  recorded_by uuid references users(id) on delete set null,
  recorded_at timestamptz not null default now()
);

-- A space is either a class (owned by an institution, joined by code) or a personal space.
create table spaces (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  kind text not null check (kind in ('class','personal')),
  name text not null,
  subject text,
  level text,
  join_code text unique,
  owner_id uuid references users(id) on delete set null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table space_members (
  space_id uuid not null references spaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('lecturer','student')),
  joined_at timestamptz not null default now(),
  primary key (space_id, user_id)
);
create index space_members_user_idx on space_members(user_id);

create table documents (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  title text not null,
  kind text not null check (kind in ('pdf','docx','pptx','text','web')),
  purpose text not null default 'material' check (purpose in ('material','past_paper','syllabus')),
  source_url text,
  status text not null default 'queued' check (status in ('queued','processing','ready','failed')),
  error text,
  page_count int,
  byte_size int,
  uploaded_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index documents_space_idx on documents(space_id);

create table document_files (
  document_id uuid primary key references documents(id) on delete cascade,
  mime text not null,
  bytes bytea not null
);

create table pages (
  document_id uuid not null references documents(id) on delete cascade,
  page_no int not null,
  width real not null,
  height real not null,
  text text not null,
  primary key (document_id, page_no)
);

create table chunks (
  id bigserial primary key,
  document_id uuid not null references documents(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  page_no int not null,
  para_no int not null,
  heading text,
  text text not null,
  rects jsonb not null default '[]'::jsonb,   -- [{x,y,w,h}] in 0..1 page units, top-left origin
  tsv tsvector generated always as (to_tsvector('simple', coalesce(heading,'') || ' ' || text)) stored,
  embedding vector
);
create index chunks_doc_idx on chunks(document_id, page_no, para_no);
create index chunks_space_idx on chunks(space_id);
create index chunks_tsv_idx on chunks using gin(tsv);

create table chats (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  document_id uuid references documents(id) on delete set null,
  user_id uuid not null references users(id) on delete cascade,
  title text not null default 'New chat',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index chats_user_idx on chats(user_id, updated_at desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references chats(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  extras jsonb not null default '{}'::jsonb,  -- follow-ups, tool cards, verification notes
  model text,
  created_at timestamptz not null default now()
);
create index messages_chat_idx on messages(chat_id, created_at);

-- Study sets: generated once per document (or per space for exams) and shared with the class.
create table study_sets (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  document_id uuid references documents(id) on delete cascade,
  kind text not null check (kind in ('summary','notes','chapters','flashcards','quiz','lesson_plan','podcast','whiteboard')),
  title text not null,
  status text not null default 'queued' check (status in ('queued','running','ready','failed')),
  error text,
  options jsonb not null default '{}'::jsonb,
  content jsonb,
  approved_at timestamptz,
  approved_by uuid references users(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index study_sets_doc_idx on study_sets(document_id, kind);
create index study_sets_space_idx on study_sets(space_id);

create table card_reviews (
  user_id uuid not null references users(id) on delete cascade,
  set_id uuid not null references study_sets(id) on delete cascade,
  card_no int not null,
  state jsonb not null,
  due_at timestamptz not null,
  reps int not null default 0,
  lapses int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, set_id, card_no)
);
create index card_reviews_due_idx on card_reviews(user_id, due_at);

create table exams (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  title text not null,
  settings jsonb not null,
  status text not null default 'queued' check (status in ('queued','running','ready','failed')),
  error text,
  questions jsonb,
  source_document_ids jsonb not null default '[]'::jsonb,
  reference_document_ids jsonb not null default '[]'::jsonb,
  published boolean not null default false,
  created_by uuid references users(id) on delete set null,
  model text,
  created_at timestamptz not null default now()
);
create index exams_space_idx on exams(space_id);

create table attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  exam_id uuid references exams(id) on delete cascade,
  set_id uuid references study_sets(id) on delete cascade,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  answers jsonb not null default '{}'::jsonb,
  results jsonb,
  score real,
  max_score real
);
create index attempts_user_idx on attempts(user_id, started_at desc);
create index attempts_exam_idx on attempts(exam_id);

create table mastery (
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  concept text not null,
  score real not null default 0,      -- 0..1
  evidence int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, space_id, concept)
);

create table activity_days (
  user_id uuid not null references users(id) on delete cascade,
  day date not null,
  events int not null default 1,
  primary key (user_id, day)
);

create table highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  page_no int not null,
  rects jsonb not null,
  text text not null,
  note text,
  color text not null default 'lime',
  created_at timestamptz not null default now()
);
create index highlights_user_doc_idx on highlights(user_id, document_id);

create table ai_providers (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  base_url text not null,
  api_key_enc text not null,
  models jsonb not null default '[]'::jsonb,       -- [{id,label}]
  default_model text not null,
  embedding_model text,
  created_at timestamptz not null default now()
);
create index ai_providers_inst_idx on ai_providers(institution_id);

create table ai_usage (
  id bigserial primary key,
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  purpose text not null,
  model text not null,
  prompt_tokens int not null default 0,
  completion_tokens int not null default 0,
  created_at timestamptz not null default now()
);
create index ai_usage_inst_idx on ai_usage(institution_id, created_at);

create table jobs (
  id bigserial primary key,
  kind text not null,
  payload jsonb not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index jobs_pending_idx on jobs(status, run_after);

create table audit_log (
  id bigserial primary key,
  institution_id uuid,
  user_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
