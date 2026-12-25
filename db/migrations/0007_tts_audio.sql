-- The tutor's voice: one row per board step and voice, so each step is generated once and shared by every student.
create table if not exists tts_audio (
  key text primary key,
  mime text not null,
  bytes bytea not null,
  ms int not null default 0,
  created_at timestamptz not null default now()
);
