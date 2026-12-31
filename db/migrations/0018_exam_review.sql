-- A lecturer checks every question of a class exam before students see it. When they share it, who approved it and
-- when is kept on the exam. (Each question's own "checked" tick lives in the question JSON as "reviewed".)
alter table exams add column if not exists approved_at timestamptz;
alter table exams add column if not exists approved_by uuid references users(id) on delete set null;
