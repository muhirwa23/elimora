-- Learning activity counted per institution, so monitoring shows work done in that institution's courses only.
create table institution_activity (
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  day date not null,
  events int not null default 1,
  primary key (institution_id, user_id, day)
);
create index institution_activity_day_idx on institution_activity(institution_id, day);

-- Backfill from what is already known: questions, attempts and card reviews in institution courses.
insert into institution_activity (institution_id, user_id, day, events)
select s.institution_id, x.user_id, x.day, count(*)
from (
  select c.space_id, c.user_id, (m.created_at at time zone 'Africa/Kigali')::date as day
    from messages m join chats c on c.id = m.chat_id where m.role = 'user'
  union all
  select a.space_id, a.user_id, (a.started_at at time zone 'Africa/Kigali')::date from attempts a
  union all
  select st.space_id, r.user_id, (r.updated_at at time zone 'Africa/Kigali')::date
    from card_reviews r join study_sets st on st.id = r.set_id
) x join spaces s on s.id = x.space_id
where s.institution_id is not null
group by 1, 2, 3
on conflict do nothing;
