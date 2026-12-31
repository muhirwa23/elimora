-- Course set-up: a lecturer's upload can be got ready for students (a whiteboard lesson, a quiz and flashcards made
-- as soon as it is read), and how long that takes is measured, so "a course set up within 15 minutes" can be checked.
alter table documents add column if not exists ready_at timestamptz;
-- Who asked for the material to be got ready (their name is on the study sets), and whether they asked at upload.
alter table documents add column if not exists prepare_by uuid references users(id) on delete set null;
alter table documents add column if not exists prepare_on_upload boolean not null default false;
-- The first time a study set became ready; edits and remakes leave it alone.
alter table study_sets add column if not exists ready_at timestamptz;
alter table jobs add column if not exists finished_at timestamptz;
create index if not exists documents_prepare_ready_idx on documents (ready_at) where prepare_on_upload;
