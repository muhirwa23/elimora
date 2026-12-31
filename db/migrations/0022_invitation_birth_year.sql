-- A class list imported from a spreadsheet can give a student's birth year. It is kept on the invitation, so a
-- student the institution says is under 16 still goes through guardian consent when they join, even if they leave
-- their own birth year out.
alter table invitations add column if not exists stated_birth_year int check (stated_birth_year between 1900 and 2100);
