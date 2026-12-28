-- Algojua v4: Independent Mastery Architecture.
-- Four lean tables (problem_templates, attempt_submissions, mastery_records, spot_checks)
-- plus per-student term usage caps and proctored quiz tables (Milestone 5).
-- users(id) and institutions(id) are uuid (see 0001_init.sql / 0003_identity_tenancy.sql).

-- 1. Problem templates: Tier A (Algojua IP), Tier B private school uploads, public NESA papers.
create table if not exists problem_templates (
  id text primary key,
  syllabus_code text not null,
  subject text not null check (subject in ('math', 'physics', 'economics', 'accounting', 'statistics', 'cs')),
  topic text not null,
  title text not null,
  tier text not null check (tier in ('algojua_ip', 'private_upload', 'nesa_public')),
  institution_id uuid references institutions(id) on delete cascade,
  template_key text not null,
  difficulty smallint not null default 2,
  method_tags text[] not null default '{}',
  is_proof boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  -- Strict tenant isolation: a private upload always belongs to exactly one institution,
  -- and shared tiers never belong to one.
  constraint problem_templates_tenant_ck check (
    (tier = 'private_upload' and institution_id is not null)
    or (tier <> 'private_upload' and institution_id is null)
  )
);
create index if not exists problem_templates_syllabus_idx on problem_templates (syllabus_code);
create index if not exists problem_templates_subject_idx on problem_templates (subject);
create index if not exists problem_templates_tier_institution_idx on problem_templates (tier, institution_id);

-- Proctored in-class quizzes (computer lab with AI off, or paper + CSV score import).
create table if not exists v4_proctored_quizzes (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid references institutions(id) on delete cascade,
  space_id uuid references spaces(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  title text not null,
  syllabus_codes text[] not null default '{}',
  kind text not null default 'practice' check (kind in ('baseline', 'transfer', 'practice')),
  mode text not null default 'lab_ai_off' check (mode in ('lab_ai_off', 'paper_csv')),
  seed integer,
  opens_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists v4_proctored_quizzes_institution_idx on v4_proctored_quizzes (institution_id, created_at desc);

create table if not exists v4_quiz_scores (
  quiz_id uuid not null references v4_proctored_quizzes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  score numeric not null default 0,
  max_score numeric not null default 0,
  source text not null default 'lab' check (source in ('lab', 'csv')),
  recorded_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (quiz_id, user_id)
);
create index if not exists v4_quiz_scores_user_idx on v4_quiz_scores (user_id);

-- 2. Attempt submissions (paper scratchpad + MathLive answer, graded deterministically by SymPy).
create table if not exists attempt_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  template_id text not null references problem_templates(id) on delete cascade,
  seed integer not null,
  attempt_number smallint not null check (attempt_number >= 1),
  submitted_latex text not null,
  normalized_expr text,
  is_correct boolean not null,
  method_tag text,
  why_explanation text,
  think_seconds integer not null default 0,
  hint_shown boolean not null default false,
  isomorphic_shown boolean not null default false,
  solved_solo boolean not null default false,
  quiz_id uuid references v4_proctored_quizzes(id) on delete set null,
  duration_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists attempt_submissions_user_template_idx
  on attempt_submissions (user_id, template_id, created_at desc);

-- 3. Three-state mastery, spaced re-check and activity tracking (Week-2 dropout alerts).
create table if not exists mastery_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  syllabus_code text not null,
  state text not null default 'not_started' check (state in ('not_started', 'practiced_with_help', 'verified_solo')),
  help_used_count integer not null default 0,
  solo_verified_at timestamptz,
  recheck_due_at timestamptz,
  last_active_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, syllabus_code)
);
create index if not exists mastery_records_user_recheck_idx on mastery_records (user_id, recheck_due_at);
create index if not exists mastery_records_last_active_idx on mastery_records (last_active_at);

-- 4. Random 1-in-4 spot checks (voice note or typed explanation); never auto-penalise grades.
create table if not exists spot_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  submission_id uuid not null references attempt_submissions(id) on delete cascade,
  trigger_reason text not null check (trigger_reason in ('random_25', 'fast_solve')),
  response_mode text check (response_mode in ('voice', 'typed')),
  raw_transcript text,
  edited_transcript text,
  typed_explanation text,
  misconception_tag text,
  status text not null default 'pending' check (status in ('pending', 'submitted', 'reviewed')),
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
create index if not exists spot_checks_user_status_idx on spot_checks (user_id, status);

-- Hard per-student term caps: 240 tutor turns, 10 voice notes.
create table if not exists v4_term_usage (
  user_id uuid not null references users(id) on delete cascade,
  term_key text not null,
  tutor_turns integer not null default 0,
  voice_notes integer not null default 0,
  primary key (user_id, term_key)
);
