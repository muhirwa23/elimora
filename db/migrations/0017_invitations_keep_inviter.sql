-- An invitation belongs to the organisation, so it stays when the person who sent it deletes their account:
-- inviter_id is cleared (on delete set null) instead of the invitation being deleted with them.
alter table invitations alter column inviter_id drop not null;
alter table invitations drop constraint if exists invitations_inviter_id_fkey;
alter table invitations add constraint invitations_inviter_id_fkey
  foreign key (inviter_id) references users(id) on delete set null;
