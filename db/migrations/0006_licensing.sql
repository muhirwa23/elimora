-- Step 6: licence requests from institutions, licence history fields, and fast licence lookups.
alter table licences add column updated_at timestamptz not null default now();

create table licence_requests (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  requested_by uuid references users(id) on delete set null,
  seats int not null check (seats between 1 and 100000),
  message text check (char_length(message) <= 1000),
  status text not null default 'open' check (status in ('open','done','declined')),
  response text check (char_length(response) <= 1000),
  handled_by uuid references users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index licence_requests_inst_idx on licence_requests(institution_id, created_at desc);
create index licence_requests_open_idx on licence_requests(created_at) where status = 'open';
