-- Code reviews in the code lab (guide 08): a student asks for feedback on their code and gets issues tied to line
-- numbers with hints, never corrected code. The student's code itself is not stored, only its hash (so the same code
-- gets the same review back without a second AI call), the test counts, which of the lesson's own tests failed,
-- and the checked review. A row with no review yet holds a student's place while the review is being written, so two
-- requests at once can't get past the daily limit.
create table if not exists code_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  study_set_id uuid not null references study_sets(id) on delete cascade,
  step text not null,
  language text not null,
  code_hash text not null,
  passed int not null,
  total int not null,
  review jsonb,
  failing jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists code_reviews_set_idx on code_reviews (study_set_id, step, created_at desc);
create index if not exists code_reviews_user_idx on code_reviews (user_id, study_set_id, step, created_at desc);
