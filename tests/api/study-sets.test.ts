import { beforeAll, describe, expect, it } from "vitest";
import { Client, registerVerified, sql } from "./helpers";

// Fixes from the live canvas test: no endless "Making your lesson" spinner.
let c: Client;
let spaceId = "";
let docId = "";

beforeAll(async () => {
  c = new Client();
  await registerVerified(c, { mode: "personal" });
  spaceId = (await c.post("/api/spaces", { name: "My notes", kind: "personal" })).body.id;
  const d = await c.req("POST", `/api/spaces/${spaceId}/documents`, {
    kind: "text",
    title: "Cell notes",
    text: "Mitochondria release energy. ".repeat(8) + "Cells respire to make ATP. ".repeat(8),
  });
  docId = d.body.id;
  for (let i = 0; i < 40; i++) {
    if ((await c.get(`/api/documents/${docId}`)).body?.document?.status === "ready") break;
    await new Promise((r) => setTimeout(r, 300));
  }
});

describe("study sets that never finish", () => {
  it("are shown as failed, with their job, once they have been making for too long", async () => {
    const [user] = await sql<{ createdBy: string }[]>`select uploaded_by as created_by from documents where id = ${docId}`;
    const [set] = await sql<{ id: string }[]>`
      insert into study_sets (space_id, document_id, kind, title, options, created_by, status, updated_at)
      values (${spaceId}, ${docId}, 'whiteboard', 'Lesson', '{}'::jsonb, ${user.createdBy}, 'running', now() - interval '10 minutes')
      returning id`;
    await sql`insert into jobs (kind, payload, status, locked_at, attempts) values ('study_set', ${sql.json({ setId: set.id })}, 'running', now(), 1)`;

    const r = await c.get(`/api/study-sets/${set.id}`);
    expect(r.status).toBe(200);
    expect(r.body.set.status).toBe("failed");
    expect(r.body.set.error).toMatch(/took too long/);
    const jobs = await sql<{ status: string }[]>`select status from jobs where kind = 'study_set' and payload->>'setId' = ${set.id}`;
    expect(jobs.map((j) => j.status)).toEqual(["failed"]);
  });

  it("leaves a set that is still within its time alone", async () => {
    const [user] = await sql<{ createdBy: string }[]>`select uploaded_by as created_by from documents where id = ${docId}`;
    const [set] = await sql<{ id: string }[]>`
      insert into study_sets (space_id, document_id, kind, title, options, created_by, status, updated_at)
      values (${spaceId}, ${docId}, 'summary', 'Summary', '{}'::jsonb, ${user.createdBy}, 'running', now() - interval '30 seconds')
      returning id`;
    const r = await c.get(`/api/study-sets/${set.id}`);
    expect(r.body.set.status).toBe("running");
    await sql`update study_sets set status = 'failed' where id = ${set.id}`;
  });
});

describe("remaking a ready study set", { timeout: 150_000 }, () => {
  async function readySummary(): Promise<string> {
    const made = await c.post(`/api/documents/${docId}/study-sets`, { kind: "summary", fresh: true });
    expect(made.status).toBe(200);
    for (let i = 0; i < 120; i++) {
      const r = await c.get(`/api/study-sets/${made.body.id}`);
      if (r.body.set.status === "ready") return made.body.id;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("summary never became ready");
  }

  it("keeps the current version in use while the new one is made, then swaps it in", async () => {
    const id = await readySummary();
    await sql`update study_sets set content = jsonb_set(content, '{overview}', '"OLD VERSION"') where id = ${id}`;
    const r = await c.post(`/api/study-sets/${id}/regenerate`, {});
    expect(r.body).toMatchObject({ ok: true, remake: true });
    // The set stays usable the whole time (the demo model can finish the remake before this read, so only the
    // status is certain here; that the old version stays until the new one is ready is checked below).
    const during = await sql<{ status: string; overview: string }[]>`select status, content->>'overview' as overview from study_sets where id = ${id}`;
    expect(during[0].status).toBe("ready");
    let after: { set: { status: string; content: { overview: string } }; remake: unknown } | null = null;
    // Jobs from other test files can be queued ahead of this one, so allow up to a minute.
    for (let i = 0; i < 120; i++) {
      after = (await c.get(`/api/study-sets/${id}`)).body;
      if (after!.remake === null && after!.set.content.overview !== "OLD VERSION") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(after!.set.status).toBe("ready");
    expect(after!.set.content.overview).not.toBe("OLD VERSION");
    expect(after!.remake).toBeNull();
  });

  it("keeps the old version when the remake fails, and says so", async () => {
    const id = await readySummary();
    const before = await sql<{ content: unknown }[]>`select content from study_sets where id = ${id}`;
    await sql`insert into jobs (kind, payload, status, attempts, last_error)
      values ('study_set', ${sql.json({ setId: id, remake: true })}, 'failed', 1, 'The AI model is very busy right now. Please try again in a minute.')`;
    const r = (await c.get(`/api/study-sets/${id}`)).body;
    expect(r.set.status).toBe("ready");
    expect(r.set.content).toEqual(before[0].content);
    expect(r.remake).toMatchObject({ status: "failed", error: expect.stringMatching(/very busy/) });
    // The study tools list still sees a ready set.
    const doc = (await c.get(`/api/documents/${docId}`)).body;
    expect(doc.studySets.find((s: { id: string }) => s.id === id).status).toBe("ready");
  });

  it("gives up on a remake that has been making for too long", async () => {
    const id = await readySummary();
    // Past the 4-minute "stuck" mark, but short of the 6 minutes after which a job runner takes a lost job over,
    // so a runner still busy from making the set can't pick it up before the read.
    await sql`insert into jobs (kind, payload, status, attempts, locked_at)
      values ('study_set', ${sql.json({ setId: id, remake: true })}, 'running', 1, now() - interval '5 minutes')`;
    const r = (await c.get(`/api/study-sets/${id}`)).body;
    expect(r.set.status).toBe("ready");
    expect(r.remake).toMatchObject({ status: "failed", error: expect.stringMatching(/took too long/) });
  });
});

describe("health check", () => {
  it("says which region it ran in and how long the database took", async () => {
    const r = await new Client().get("/api/health");
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect("region" in r.body).toBe(true);
    expect(typeof r.body.dbMs).toBe("number");
  });
});
