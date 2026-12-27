-- Users can be deleted: a personal library must keep an owner (spaces_tenant_ck), so deleting the owner
-- removes their personal spaces first. Courses they created stay, with owner_id cleared.
create or replace function delete_personal_spaces_of_user() returns trigger
language plpgsql as $$
begin
  delete from spaces where owner_id = old.id and kind = 'personal';
  return old;
end;
$$;

drop trigger if exists users_delete_personal_spaces on users;
create trigger users_delete_personal_spaces
  before delete on users
  for each row execute function delete_personal_spaces_of_user();

-- Hot indexes.
-- chunks.embedding is an untyped "vector" column (dimensions differ by embedding model), and pgvector
-- refuses HNSW/IVFFlat indexes on a column without dimensions, so no vector index is added here.
create index if not exists jobs_active_set_idx on jobs (kind, (payload->>'setId')) where status in ('queued', 'running');
create index if not exists jobs_active_document_idx on jobs (kind, (payload->>'documentId')) where status in ('queued', 'running');
create index if not exists jobs_stale_running_idx on jobs (locked_at) where status = 'running';
create index if not exists spaces_owner_idx on spaces (owner_id) where owner_id is not null;
create index if not exists audit_log_created_idx on audit_log (created_at desc);
create index if not exists audit_log_user_created_idx on audit_log (user_id, created_at desc);
create index if not exists audit_log_institution_created_idx on audit_log (institution_id, created_at desc);
create index if not exists rate_limits_last_request_idx on rate_limits (last_request);

-- Last time a GET of a document counted as activity for someone who doesn't record a learner view
-- (the owner or a teacher), so polling while a document is read doesn't inflate activity_days.
create table if not exists document_activity_seen (
  document_id uuid not null references documents(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  primary key (document_id, user_id)
);
