// Times the real reading pipeline (runIngest: parse, chunk, store, embed) on a 100-page text PDF and a 100-page
// scanned PDF, in this process, against the local database and the scripted demo model (tests/e2e/demo-llm.mjs):
//
//   DATABASE_URL=postgres://elimora:elimora@localhost/elimora GEMINI_API_KEY=demo-key \
//   GEMINI_BASE_URL=http://localhost:4020/v1 GEMINI_VISION_BASE_URL=http://localhost:4020/v1beta \
//   GEMINI_EMBEDDING_MODEL=demo-embed GEMINI_FALLBACK_MODEL=none npx tsx scripts/time-ingest.ts [spaceId] [pages]
//
// With no space given it uses a personal library with no institution, so the server's (demo) Gemini is used.
// The documents it makes are deleted at the end. Local use only: never point it at the live database.
import { db } from "../src/lib/db";
import { runIngest } from "../src/lib/ingest";
import { ensureImageDocumentsSchema } from "../src/lib/schema-0020";
import { bookPages, makePdf } from "../tests/ingest-fixtures";

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("Set DATABASE_URL to the local database.");
  const sql = db();
  await ensureImageDocumentsSchema();
  const pages = Number(process.argv[3] || 100);
  const spaceId =
    process.argv[2] || (await sql<{ id: string }[]>`select id from spaces where kind = 'personal' and institution_id is null order by created_at limit 1`)[0]?.id;
  if (!spaceId) throw new Error("No space to read into: pass a space id.");
  const made: string[] = [];
  const time = async (label: string, bytes: Uint8Array) => {
    const [doc] = await sql<{ id: string }[]>`
      insert into documents (space_id, title, kind, purpose, byte_size, visibility) values (${spaceId}, ${label + ".pdf"}, 'pdf', 'material', ${bytes.byteLength}, 'published') returning id`;
    made.push(doc.id);
    await sql`insert into document_files (document_id, mime, bytes) values (${doc.id}, 'application/pdf', ${Buffer.from(bytes)})`;
    const t0 = performance.now();
    await runIngest(doc.id);
    const ms = Math.round(performance.now() - t0);
    const [r] = await sql<{ status: string; pageCount: number; chunks: number; embedded: number; pagesWithText: number }[]>`
      select d.status, d.page_count,
        (select count(*)::int from chunks c where c.document_id = d.id) as chunks,
        (select count(*)::int from chunks c where c.document_id = d.id and c.embedding is not null) as embedded,
        (select count(distinct page_no)::int from chunks c where c.document_id = d.id) as pages_with_text
      from documents d where d.id = ${doc.id}`;
    const embedRequests = Math.ceil(r.chunks / 64);
    console.info(JSON.stringify({ file: label, kb: Math.round(bytes.byteLength / 1024), ms, ...r, embedRequests }));
  };
  try {
    await time(`text-${pages}-pages`, makePdf(bookPages(pages), "Biology for S5"));
    await time(`scan-${pages}-pages`, makePdf(Array.from({ length: pages }, () => null)));
  } finally {
    if (made.length) await sql`delete from documents where id = any(${made}::uuid[])`;
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
