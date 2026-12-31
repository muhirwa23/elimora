-- Work sent again after a dropped connection is counted once, and an exam's older autosave can't overwrite a newer one.

-- A request id sent by the browser (a flashcard rating sent again from the device's queue, a quiz handed in twice)
-- and the answer given the first time. Rows older than 30 days are removed as new ones come in.
create table if not exists request_keys (
  user_id uuid not null references users(id) on delete cascade,
  scope text not null,
  key text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, scope, key)
);
create index if not exists request_keys_created_idx on request_keys (created_at);

-- The last autosave of an exam attempt: which browser sent it, that browser's save number, and when it landed.
alter table attempts add column if not exists save_device text;
alter table attempts add column if not exists save_seq bigint;
alter table attempts add column if not exists saved_at timestamptz;
