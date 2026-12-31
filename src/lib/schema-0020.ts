import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0020, kept equal to db/migrations/0020_image_documents.sql (a test checks). */
export const IMAGE_DOCUMENTS_SQL = `-- Photos of notes (JPEG, PNG or WebP) are documents too: a model that can see reads the words, one photo is one page.
alter table documents drop constraint if exists documents_kind_check;
alter table documents add constraint documents_kind_check check (kind in ('pdf','docx','pptx','text','web','video','image'));
`;

/**
 * Applies migration 0020 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Both statements are safe to run again ("drop constraint if exists", then the full list of kinds).
 */
export function ensureImageDocumentsSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ def: string | null }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'documents'::regclass and conname = 'documents_kind_check'`;
    if (row?.def && /'image'/.test(row.def)) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547020)`;
      await tx.unsafe(IMAGE_DOCUMENTS_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
