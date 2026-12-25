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
