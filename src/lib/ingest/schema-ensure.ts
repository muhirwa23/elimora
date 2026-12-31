import { db } from "../db";

let videoKind: Promise<void> | null = null;

/**
 * Migration 0008 lets documents be videos. A host that hasn't run it yet (the app doesn't migrate on its own on
 * Vercel) gets the same change here, once, the first time someone adds a video.
 */
export function ensureVideoKind(): Promise<void> {
  videoKind ??= (async () => {
    const sql = db();
    const [row] = await sql<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'documents'::regclass and conname = 'documents_kind_check'`;
    if (row && /'video'/.test(row.def)) return;
    // Keeps photos (migration 0020) allowed too, so the two runtime changes never undo each other.
    await sql.begin(async (tx) => {
      await tx`alter table documents drop constraint if exists documents_kind_check`;
      await tx`alter table documents add constraint documents_kind_check check (kind in ('pdf','docx','pptx','text','web','video','image'))`;
    });
  })().catch((err) => {
    videoKind = null;
    throw err;
  });
  return videoKind;
}
