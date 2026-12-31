-- Heads of department: a coordinator membership can be limited to one department's courses.
-- Null keeps today's behaviour (the whole institution). The department is matched to spaces.department
-- ignoring case and extra spaces. An invitation carries the department until it is accepted.
alter table memberships add column if not exists department text;
alter table invitations add column if not exists department text;
