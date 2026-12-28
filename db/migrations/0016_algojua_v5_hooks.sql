-- Algojua v5 Phase 1 hooks (additive, idempotent).
-- Layers onto 0015_algojua_v4_mastery.sql. users(id) and institutions(id) are uuid.
-- track_tags hold core Quantitative STEM, general finance/accounting skill tracks and school
-- tracks (e.g. nesa-s6, igcse-0580, ib-aa-sl, quant-finance, accounting-ratios, university-stem).
-- unverified_track_tags hold regional school tracks (kcse-math, uneb-math, waec-math) that match
-- a topic but have not yet been reviewed by a teacher.

-- 1. problem_templates: multi-track tagging + learner-owned personal uploads.
alter table problem_templates add column if not exists track_tags text[] not null default '{}';
alter table problem_templates add column if not exists unverified_track_tags text[] not null default '{}';
create index if not exists idx_problem_templates_track_tags on problem_templates using gin (track_tags);
create index if not exists idx_problem_templates_unverified_track_tags on problem_templates using gin (unverified_track_tags);

alter table problem_templates add column if not exists owner_user_id uuid references users(id) on delete cascade;
create index if not exists problem_templates_owner_user_idx on problem_templates (owner_user_id)
  where owner_user_id is not null;

-- personal_upload: a learner's private custom study list / upload. Routing only, never graded for mastery.
alter table problem_templates drop constraint if exists problem_templates_tier_check;
alter table problem_templates add constraint problem_templates_tier_check
  check (tier in ('algojua_ip', 'private_upload', 'nesa_public', 'personal_upload'));

-- Ownership: institution uploads belong to one institution; personal uploads belong to one learner;
-- shared tiers belong to nobody.
alter table problem_templates drop constraint if exists problem_templates_tenant_ck;
alter table problem_templates add constraint problem_templates_tenant_ck check (
  (tier = 'private_upload' and institution_id is not null and owner_user_id is null)
  or (tier = 'personal_upload' and owner_user_id is not null and institution_id is null)
  or (tier in ('algojua_ip', 'nesa_public') and institution_id is null and owner_user_id is null)
);

-- 2. attempt_submissions: track, novice walkthrough and intervention bookkeeping, model slot versions.
alter table attempt_submissions add column if not exists track_tag text;
alter table attempt_submissions add column if not exists walkthrough_viewed boolean not null default false;
alter table attempt_submissions add column if not exists intervention text not null default 'none';
alter table attempt_submissions drop constraint if exists attempt_submissions_intervention_check;
alter table attempt_submissions add constraint attempt_submissions_intervention_check
  check (intervention in ('none', 'hint', 'worked_example', 'walkthrough'));
alter table attempt_submissions add column if not exists model_slot_versions jsonb;

-- 3. mastery_records: unmatched upload topics are guided-concept only (never verified mastery).
alter table mastery_records add column if not exists guided_concept_only boolean not null default false;

-- 4. spot_checks: keep misconception_tag and the student-editable transcript; add why_explanation.
alter table spot_checks add column if not exists why_explanation text;

-- 5. solo_outcomes: did an intervention lead to solving a fresh problem solo (and a later re-check)?
create table if not exists solo_outcomes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  topic text not null,
  intervention_submission_id uuid references attempt_submissions(id) on delete set null,
  fresh_solo_submission_id uuid references attempt_submissions(id) on delete set null,
  solved_fresh_solo boolean,
  recheck_submission_id uuid references attempt_submissions(id) on delete set null,
  proctored boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists solo_outcomes_user_topic_idx on solo_outcomes (user_id, topic, created_at desc);

-- 6. readiness_checks: free timed AI-off readiness check (user_id null = anonymous).
create table if not exists readiness_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  track_tag text not null,
  cold_score integer not null check (cold_score >= 0 and cold_score <= 5),
  hinted_score integer check (hinted_score is null or (hinted_score >= 0 and hinted_score <= 5)),
  share_slug text unique not null,
  created_at timestamptz not null default now()
);
create index if not exists readiness_checks_track_created_idx on readiness_checks (track_tag, created_at desc);
