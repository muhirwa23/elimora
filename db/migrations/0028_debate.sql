-- Debate practice (guide 10): a student argues a motion against an AI opponent that uses the course files, then gets
-- feedback on claims, evidence, answering the other side and reasoning. Practice only, no marks. Lecturers set the
-- motions and see counts and levels, never what a student wrote. Sessions are deleted 12 months after their last turn.
create table if not exists debate_settings (
  space_id uuid primary key references spaces(id) on delete cascade,
  allow_student_motions boolean not null default false,
  updated_at timestamptz not null default now()
);
create table if not exists debate_motions (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  text text not null,
  source_document_ids jsonb not null default '[]'::jsonb,
  -- The motion check's concern about a lecturer's motion, shown to lecturers; a student's motion with one is refused.
  warning text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists debate_motions_space_idx on debate_motions (space_id, created_at desc);
create table if not exists debate_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  motion_id uuid references debate_motions(id) on delete set null,
  motion_text text not null,
  -- The student wrote this motion (the course allows it); lecturers' counts never show its wording.
  own_motion boolean not null default false,
  -- The files the opponent may draw on: the motion's, or every course file the student can open.
  source_document_ids jsonb not null default '[]'::jsonb,
  side text not null check (side in ('for','against')),
  rounds int not null check (rounds in (3,5)),
  -- [{by:'student'|'opponent', kind:'opening'|'rebuttal'|'closing'|'reply'|'prompt', text, counted, cut, citations, at}]
  turns jsonb not null default '[]'::jsonb,
  feedback jsonb,
  status text not null default 'open' check (status in ('open','finished','abandoned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists debate_sessions_user_idx on debate_sessions (user_id, created_at desc);
create index if not exists debate_sessions_space_idx on debate_sessions (space_id, motion_id, status);
