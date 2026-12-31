import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against a scratch database so the job runner never picks up real queued work.
const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
// Unique per process so concurrent vitest runs never share the queue.
const TEST_DB = `elimora_jobsdb_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  const [{ exists }] = await admin<{ exists: boolean }[]>`select exists (select 1 from pg_database where datname = ${TEST_DB}) as exists`;
  if (!exists) await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  const { execFileSync } = await import("node:child_process");
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
  sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });
});

afterAll(async () => {
  await sql?.end();
  await (await import("@/lib/db")).db().end();
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.end();
});

async function personalDoc() {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`jobs-${Math.random().toString(36).slice(2)}@example.invalid`}, 'Jobs test') returning id`;
  const [s] = await sql<{ id: string }[]>`insert into spaces (institution_id, kind, name, owner_id) values (null, 'personal', 'My library', ${u.id}) returning id`;
  const [d] = await sql<{ id: string }[]>`insert into documents (space_id, title, kind, status) values (${s.id}, 'notes.txt', 'text', 'processing') returning id`;
  return { userId: u.id, spaceId: s.id, documentId: d.id };
}

describe("zombie jobs", () => {
  it("fails a stale running job that already used all its attempts, and the document it was reading", async () => {
    const { documentId } = await personalDoc();
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, locked_at)
      values ('ingest', ${sql.json({ documentId })}, 'running', 3, now() - interval '10 minutes') returning id`;
    const { runJobs } = await import("@/lib/jobs");
    await runJobs(5_000, { waitForFuture: false });
    const [after] = await sql<{ status: string; attempts: number; last_error: string }[]>`select status, attempts, last_error from jobs where id = ${job.id}`;
    expect(after.status).toBe("failed");
    expect(after.attempts).toBe(3);
    expect(after.last_error).toBe("Job timed out after maximum attempts");
    const [doc] = await sql<{ status: string; error: string }[]>`select status, error from documents where id = ${documentId}`;
    expect(doc.status).toBe("failed");
    expect(doc.error).toBe("Job timed out after maximum attempts");
  });

  it("still reclaims a stale running job that has attempts left", async () => {
    const { documentId } = await personalDoc();
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, locked_at)
      values ('ingest', ${sql.json({ documentId })}, 'running', 1, now() - interval '10 minutes') returning id`;
    const { runJobs } = await import("@/lib/jobs");
    // A run with time enough to read a document (the host stops it in 5 minutes).
    await runJobs(5_000, { waitForFuture: false, stopAt: Date.now() + 300_000 });
    const [after] = await sql<{ status: string; attempts: number }[]>`select status, attempts from jobs where id = ${job.id}`;
    // The document has no file, so reading it fails and it is queued for one more try.
    expect(after.attempts).toBe(2);
    expect(after.status).toBe("queued");
  });

  it("leaves a failed remake's study set alone", async () => {
    const { spaceId, userId } = await personalDoc();
    const [set] = await sql<{ id: string }[]>`
      insert into study_sets (space_id, kind, title, status, created_by) values (${spaceId}, 'summary', 'S', 'ready', ${userId}) returning id`;
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, locked_at)
      values ('study_set', ${sql.json({ setId: set.id, remake: true })}, 'running', 3, now() - interval '10 minutes') returning id`;
    const { failExhaustedStaleJobs } = await import("@/lib/jobs");
    expect(await failExhaustedStaleJobs()).toBeGreaterThanOrEqual(1);
    const [after] = await sql<{ status: string }[]>`select status from jobs where id = ${job.id}`;
    expect(after.status).toBe("failed");
    const [s] = await sql<{ status: string }[]>`select status from study_sets where id = ${set.id}`;
    expect(s.status).toBe("ready");
  });
});

describe("which jobs a run claims", () => {
  it("says a run is long enough to read any document only with INGEST_MIN_MS left", async () => {
    const { claimRule, INGEST_MIN_MS, ALL_JOB_KINDS } = await import("@/lib/jobs");
    const now = 1_000_000;
    expect(claimRule(ALL_JOB_KINDS, now + INGEST_MIN_MS, now)).toEqual({ kinds: ALL_JOB_KINDS, longRun: true });
    expect(claimRule(ALL_JOB_KINDS, now + INGEST_MIN_MS - 1, now).longRun).toBe(false);
    expect(claimRule(["study_set"], Infinity, now)).toEqual({ kinds: ["study_set"], longRun: true });
  });

  it("in a short run reads quick documents but leaves photos (and scans handed back) for a long run", { timeout: 20_000 }, async () => {
    await sql`update jobs set status = 'done' where status in ('queued', 'running')`;
    const { documentId: textDoc } = await personalDoc();
    const { documentId: photo } = await personalDoc();
    await sql`update documents set kind = 'image', title = 'notes.jpg' where id = ${photo}`;
    const [quick] = await sql<{ id: number }[]>`insert into jobs (kind, payload) values ('ingest', ${sql.json({ documentId: textDoc })}) returning id`;
    const [slow] = await sql<{ id: number }[]>`insert into jobs (kind, payload) values ('ingest', ${sql.json({ documentId: photo })}) returning id`;
    const [handedBack] = await sql<{ id: number }[]>`insert into jobs (kind, payload) values ('ingest', ${sql.json({ documentId: textDoc, needsLongRun: true })}) returning id`;
    const { runJobs } = await import("@/lib/jobs");
    const t = Date.now();
    // Not given ingest at all: nothing is claimed, and a run that waits for retries still ends at once.
    expect(await runJobs(60_000, { kinds: ["study_set", "exam"], stopAt: Infinity })).toBe(0);
    expect(Date.now() - t).toBeLessThan(5_000);
    // A 60-second after() run: only the text document (it has no file, so it fails and is queued again).
    expect(await runJobs(60_000, { waitForFuture: false })).toBe(1);
    const rows = await sql<{ id: number; attempts: number }[]>`select id, attempts from jobs where id in ${sql([quick.id, slow.id, handedBack.id])} order by id`;
    expect(rows.map((r) => r.attempts)).toEqual([1, 0, 0]);
    // A long run takes the photo and the handed-back job too.
    await sql`update jobs set run_after = now() + interval '1 hour' where id = ${quick.id}`;
    expect(await runJobs(60_000, { waitForFuture: false, stopAt: Date.now() + 290_000 })).toBe(2);
    await sql`delete from jobs where id in ${sql([quick.id, slow.id, handedBack.id])}`;
  });

  it("hands a scan back, without counting the try, when the run has too little time left to read it", { timeout: 20_000 }, async () => {
    await sql`update jobs set status = 'done' where status in ('queued', 'running')`;
    const { makePdf } = await import("./ingest-fixtures");
    const { documentId } = await personalDoc();
    await sql`update documents set kind = 'pdf', title = 'scan.pdf', uploaded_by = null where id = ${documentId}`;
    await sql`insert into document_files (document_id, mime, bytes) values (${documentId}, 'application/pdf', ${Buffer.from(makePdf([null, null]))})`;
    const [job] = await sql<{ id: number }[]>`insert into jobs (kind, payload) values ('ingest', ${sql.json({ documentId })}) returning id`;
    const before = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key-not-used";
    try {
      const { runJobs } = await import("@/lib/jobs");
      // 60 seconds: a PDF may be claimed, but once it is seen to be a scan there isn't time to read it.
      expect(await runJobs(60_000, { waitForFuture: false })).toBe(1);
    } finally {
      if (before === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = before;
    }
    const [after] = await sql<{ status: string; attempts: number; payload: Record<string, unknown>; last_error: string | null }[]>`
      select status, attempts, payload, last_error from jobs where id = ${job.id}`;
    expect(after).toMatchObject({ status: "queued", attempts: 0, last_error: null });
    expect(after.payload.needsLongRun).toBe(true);
    const [doc] = await sql<{ status: string }[]>`select status from documents where id = ${documentId}`;
    expect(doc.status).toBe("queued");
    await sql`delete from jobs where id = ${job.id}`;
  });

  it("keeps a scan's pages on its running job as parts finish, even at the same moment", async () => {
    const { documentId } = await personalDoc();
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, locked_at) values ('ingest', ${sql.json({ documentId })}, 'running', 1, now()) returning id`;
    const { keepScanPages } = await import("@/lib/jobs");
    await Promise.all([keepScanPages(job.id, { 1: "one", 2: "two" }), keepScanPages(job.id, { 16: "sixteen" }), keepScanPages(job.id, { 31: "thirty-one" })]);
    const [after] = await sql<{ payload: { scanPages: Record<string, string> } }[]>`select payload from jobs where id = ${job.id}`;
    expect(after.payload.scanPages).toEqual({ 1: "one", 2: "two", 16: "sixteen", 31: "thirty-one" });
    await sql`delete from jobs where id = ${job.id}`;
  });

  it("drops a scan's kept pages from the job once it has ended", async () => {
    const { documentId } = await personalDoc();
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, locked_at)
      values ('ingest', ${sql.json({ documentId, scanPages: { 1: "words" } })}, 'running', 3, now() - interval '10 minutes') returning id`;
    const { failExhaustedStaleJobs } = await import("@/lib/jobs");
    await failExhaustedStaleJobs();
    const [after] = await sql<{ payload: Record<string, unknown> }[]>`select payload from jobs where id = ${job.id}`;
    expect(after.payload).toEqual({ documentId });
  });
});

describe("reading a photo", () => {
  it("cuts the photo's hidden details before it is kept or sent, and counts it against the day's limit", { timeout: 20_000 }, async () => {
    const { documentId, userId } = await personalDoc();
    await sql`update documents set kind = 'image', title = 'IMG_0001.jpg', uploaded_by = ${userId} where id = ${documentId}`;
    const gps = Buffer.from("GPS Kigali -1.9441 30.0619", "latin1");
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, gps.length + 8]), Buffer.from("Exif\0\0", "latin1"), gps]);
    const photo = Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 0xff, 0xd9])]);
    await sql`insert into document_files (document_id, mime, bytes) values (${documentId}, 'image/jpeg', ${photo})`;
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    const before = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key-not-used";
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes(":generateContent")) {
        sent.push(JSON.parse(String(init?.body)).contents[0].parts[0].inline_data.data);
        const text = "# Cell structure\n\nThe cell membrane controls what enters and leaves the cell, and the nucleus holds its DNA.";
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: {} }), { status: 200 });
      }
      // Embeddings: refused, so the reading doesn't wait for them (keyword search still works).
      return new Response("{}", { status: 400 });
    }) as typeof fetch;
    try {
      const { runIngest } = await import("@/lib/ingest");
      await runIngest(documentId);
    } finally {
      globalThis.fetch = realFetch;
      if (before === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = before;
    }
    expect(sent).toHaveLength(1);
    expect(Buffer.from(sent[0], "base64").includes(Buffer.from("Kigali"))).toBe(false);
    const [kept] = await sql<{ bytes: Buffer }[]>`select bytes from document_files where document_id = ${documentId}`;
    expect(kept.bytes.includes(Buffer.from("Kigali"))).toBe(false);
    expect([...kept.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    const [doc] = await sql<{ status: string; title: string }[]>`select status, title from documents where id = ${documentId}`;
    expect(doc).toEqual({ status: "ready", title: "Cell structure" });
    const [count] = await sql<{ count: number }[]>`select count from rate_limits where key like ${"app:vision-pages:%:user:" + userId}`;
    expect(count.count).toBe(1);
  });
});

describe("runJobs drain", () => {
  it("does not sleep for a future retry when waitForFuture is false", async () => {
    await sql`update jobs set status = 'done' where status in ('queued', 'running')`;
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, run_after)
      values ('ingest', ${sql.json({ documentId: "00000000-0000-4000-8000-00000000abcd" })}, 'queued', 1, now() + interval '30 seconds') returning id`;
    const { runJobs } = await import("@/lib/jobs");
    const started = Date.now();
    const n = await runJobs(60_000, { waitForFuture: false });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(n).toBe(0);
    const [after] = await sql<{ status: string }[]>`select status from jobs where id = ${job.id}`;
    expect(after.status).toBe("queued");
    await sql`delete from jobs where id = ${job.id}`;
  });

  it("still waits for a retry scheduled soon by default (worker behaviour)", { timeout: 20_000 }, async () => {
    await sql`update jobs set status = 'done' where status in ('queued', 'running')`;
    const [job] = await sql<{ id: number }[]>`
      insert into jobs (kind, payload, status, attempts, run_after)
      values ('ingest', ${sql.json({ documentId: "00000000-0000-4000-8000-00000000abcd" })}, 'queued', 1, now() + interval '1 second') returning id`;
    const { runJobs } = await import("@/lib/jobs");
    const n = await runJobs(10_000);
    expect(n).toBeGreaterThanOrEqual(1);
    const [after] = await sql<{ status: string }[]>`select status from jobs where id = ${job.id}`;
    expect(after.status).toBe("done");
  });
});

describe("document view deduplication", () => {
  it("counts a learner's view once per 15 minutes, however often the reader polls", async () => {
    const { userId, documentId } = await personalDoc();
    const { recordDocumentView } = await import("@/app/api/documents/[id]/route");
    expect(await recordDocumentView(userId, documentId, true)).toBe(true);
    for (let i = 0; i < 5; i++) expect(await recordDocumentView(userId, documentId, true)).toBe(false);
    const together = await Promise.all([1, 2, 3].map(() => recordDocumentView(userId, documentId, true)));
    expect(together).toEqual([false, false, false]);
    let [v] = await sql<{ views: number }[]>`select views from document_views where document_id = ${documentId} and user_id = ${userId}`;
    expect(v.views).toBe(1);

    await sql`update document_views set last_viewed_at = now() - interval '16 minutes' where document_id = ${documentId} and user_id = ${userId}`;
    expect(await recordDocumentView(userId, documentId, true)).toBe(true);
    expect(await recordDocumentView(userId, documentId, true)).toBe(false);
    [v] = await sql<{ views: number }[]>`select views from document_views where document_id = ${documentId} and user_id = ${userId}`;
    expect(v.views).toBe(2);
  });

  it("counts simultaneous first views once", async () => {
    const { userId, documentId } = await personalDoc();
    const { recordDocumentView } = await import("@/app/api/documents/[id]/route");
    const results = await Promise.all([1, 2, 3, 4].map(() => recordDocumentView(userId, documentId, true)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("dedupes activity for owners without adding learner view rows", async () => {
    const { userId, documentId } = await personalDoc();
    const { recordDocumentView } = await import("@/app/api/documents/[id]/route");
    expect(await recordDocumentView(userId, documentId, false)).toBe(true);
    expect(await recordDocumentView(userId, documentId, false)).toBe(false);
    const views = await sql`select 1 from document_views where document_id = ${documentId}`;
    expect(views.length).toBe(0);
    await sql`update document_activity_seen set last_seen_at = now() - interval '20 minutes' where document_id = ${documentId}`;
    expect(await recordDocumentView(userId, documentId, false)).toBe(true);
  });
});

describe("user deletion", () => {
  it("deletes a user who owns a personal space", async () => {
    const { userId, spaceId } = await personalDoc();
    await sql`delete from users where id = ${userId}`;
    const spaces = await sql`select 1 from spaces where id = ${spaceId}`;
    expect(spaces.length).toBe(0);
  });
});

describe("batched ingest writes", () => {
  it("stores every page and chunk of a multi-page text document", async () => {
    const { spaceId } = await personalDoc();
    const pages = Array.from({ length: 120 }, (_, i) =>
      `Page ${i + 1}. Photosynthesis is how green plants make food from sunlight, water and carbon dioxide. It happens in the chloroplasts of plant cells and releases oxygen into the air around the plant.`,
    );
    const [d] = await sql<{ id: string }[]>`insert into documents (space_id, title, kind) values (${spaceId}, 'big.txt', 'text') returning id`;
    await sql`insert into document_files (document_id, mime, bytes) values (${d.id}, 'text/plain', ${Buffer.from(pages.join("\n\n"))})`;
    const { runIngest } = await import("@/lib/ingest");
    await runIngest(d.id);
    const [doc] = await sql<{ status: string; page_count: number }[]>`select status, page_count from documents where id = ${d.id}`;
    expect(doc.status).toBe("ready");
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from pages where document_id = ${d.id}`;
    expect(n).toBe(doc.page_count);
    expect(n).toBeGreaterThanOrEqual(1);
    const [{ c, bad }] = await sql<{ c: number; bad: number }[]>`
      select count(*)::int as c, count(*) filter (where jsonb_typeof(rects) <> 'array')::int as bad from chunks where document_id = ${d.id}`;
    expect(c).toBeGreaterThan(10);
    expect(bad).toBe(0);
  });
});
