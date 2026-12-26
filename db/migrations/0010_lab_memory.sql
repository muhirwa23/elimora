-- Lab answers in a lesson are remembered like quiz answers.
alter table learner_events drop constraint if exists learner_events_kind_check;
alter table learner_events add constraint learner_events_kind_check
  check (kind in ('quiz','exam','practice','flashcard','lesson_check','chat','reteach','lab'));
