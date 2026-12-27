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
    await runJobs(5_000, { waitForFuture: false });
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
