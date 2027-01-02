-- Exam integrity: how often a student left the exam page, copied or pasted text while taking a lecturer's exam.
-- One row per attempt with running totals, and the latest events (capped) for the lecturer's timeline. What was
-- copied or pasted is never kept, only how many characters. The row goes when the attempt goes.
create table if not exists attempt_integrity (
  attempt_id uuid primary key references attempts(id) on delete cascade,
  mode text not null default 'record',
  left_count int not null default 0,
  left_ms bigint not null default 0,
  paste_count int not null default 0,
  paste_chars int not null default 0,
  copy_count int not null default 0,
  blocked_count int not null default 0,
  fullscreen_exits int not null default 0,
  events jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
