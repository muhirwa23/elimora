-- YouTube videos as material: their transcript is kept like a document's text (the video itself is never stored).
alter table documents drop constraint if exists documents_kind_check;
alter table documents add constraint documents_kind_check check (kind in ('pdf','docx','pptx','text','web','video'));
