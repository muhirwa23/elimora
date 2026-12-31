-- Photos of notes (JPEG, PNG or WebP) are documents too: a model that can see reads the words, one photo is one page.
alter table documents drop constraint if exists documents_kind_check;
alter table documents add constraint documents_kind_check check (kind in ('pdf','docx','pptx','text','web','video','image'));
