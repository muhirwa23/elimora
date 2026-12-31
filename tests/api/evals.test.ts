// The team console's answer check (/api/platform/evals). The dev server has no model of its own, so the test gives
// the hidden answer-check institution the scripted demo model (tests/e2e/demo-llm.mjs on port 4020): a school saves
// it through the normal settings route (so the server encrypts the key), and its row is copied to the hidden
// institution, then removed again at the end.
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, newInstitution, registerVerified, sql } from "./helpers";

const SLUG = "algojua-answer-check-internal";
const admin = new Client();
const stranger = new Client();
let sandboxId = "";
let copiedProvider = "";
let runId = "";
let school: Awaited<ReturnType<typeof newInstitution>>;

beforeAll(async () => {
  const e = await registerVerified(admin, { mode: "personal" });
  await sql`update users set platform_role = 'platform_admin' where lower(email) = ${e.toLowerCase()}`;
  await registerVerified(stranger, { mode: "personal" });

  school = await newInstitution("university");
  const saved = await school.owner.req("PUT", "/api/admin/provider", {
    name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "demo" }], defaultModel: "demo", embeddingModel: "demo-embed",
  });
  expect(saved.status).toBe(200);
  const [inst] = await sql<{ id: string }[]>`
    insert into institutions (name, kind, slug, status, settings)
    values ('Algojua answer check (internal)', 'organisation', ${SLUG}, 'suspended', '{"internal":"answer-check"}'::jsonb)
    on conflict (slug) do update set slug = excluded.slug returning id`;
  sandboxId = inst.id;
  const [row] = await sql<{ id: string }[]>`
    insert into ai_providers (institution_id, name, base_url, api_key_enc, models, default_model, embedding_model)
    select ${sandboxId}, name, base_url, api_key_enc, models, default_model, embedding_model
    from ai_providers where institution_id = ${school.institutionId} returning id`;
  copiedProvider = row.id;
});

afterAll(async () => {
  if (copiedProvider) await sql`delete from ai_providers where id = ${copiedProvider}`;
  if (runId) await sql`delete from eval_runs where id = ${runId}`;
});

describe("answer check console API", () => {
  it("is hidden (404) from anyone but the Algojua team", async () => {
    expect((await stranger.get("/api/platform/evals")).status).toBe(404);
    expect((await stranger.post("/api/platform/evals", {})).status).toBe(404);
    expect((await stranger.get("/api/platform/evals/00000000-0000-0000-0000-000000000000")).status).toBe(404);
    expect((await stranger.post("/api/platform/evals/00000000-0000-0000-0000-000000000000/case", { caseId: "bio-01" })).status).toBe(404);
    expect((await new Client().get("/api/platform/evals")).status).toBe(401);
  });

  it("lists the test sets and the model a run would use", async () => {
    const r = await admin.get("/api/platform/evals");
    expect(r.status).toBe(200);
    expect(r.body.totalCases).toBe(r.body.sets.reduce((n: number, s: { cases: number }) => n + s.cases, 0));
    expect(r.body.sets.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(["photosynthesis-respiration", "simple-compound-interest"]));
    expect(r.body.model).toEqual({ name: "Demo", model: "demo" });
    expect(Array.isArray(r.body.runs)).toBe(true);
  });

  it("starts a run without asking the model anything, in a hidden course no school can see", async () => {
    const before = await sql<{ n: number }[]>`select count(*)::int as n from ai_usage where institution_id = ${sandboxId} and purpose = 'eval'`;
    const r = await admin.post("/api/platform/evals", { sets: ["photosynthesis-respiration"] });
    expect(r.status).toBe(200);
    runId = r.body.run.id;
    expect(r.body.cases).toHaveLength(40);
    const after = await sql<{ n: number }[]>`select count(*)::int as n from ai_usage where institution_id = ${sandboxId} and purpose = 'eval'`;
    expect(after[0].n).toBe(before[0].n);

    const [inst] = await sql<{ status: string; members: number }[]>`
      select i.status, (select count(*)::int from memberships m where m.institution_id = i.id) as members from institutions i where i.id = ${sandboxId}`;
    expect(inst).toEqual({ status: "suspended", members: 0 });
    const spaces = await sql<{ status: string; kind: string; settings: { allowOutsideKnowledge: boolean } }[]>`select status, kind, settings from spaces where institution_id = ${sandboxId}`;
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toMatchObject({ status: "archived", kind: "class", settings: { allowOutsideKnowledge: false } });
    const docs = await sql<{ status: string; pageCount: number }[]>`select d.status, d.page_count from documents d join spaces s on s.id = d.space_id where s.institution_id = ${sandboxId}`;
    expect(docs.length).toBeGreaterThanOrEqual(2);
    expect(docs.every((d) => d.status === "ready" && d.pageCount >= 5)).toBe(true);
  });

  it("reuses the hidden course on the next run", async () => {
    const [before] = await sql<{ n: number }[]>`select count(*)::int as n from documents d join spaces s on s.id = d.space_id where s.institution_id = ${sandboxId}`;
    const r = await admin.post("/api/platform/evals", { sets: ["simple-compound-interest"] });
    expect(r.status).toBe(200);
    await sql`delete from eval_runs where id = ${r.body.run.id}`;
    const [n] = await sql<{ n: number }[]>`select count(*)::int as n from documents d join spaces s on s.id = d.space_id where s.institution_id = ${sandboxId}`;
    expect(n.n).toBe(before.n);
  });

  it("asks one question per request and scores it", async () => {
    const good = await admin.post(`/api/platform/evals/${runId}/case`, { caseId: "bio-17" });
    expect(good.status).toBe(200);
    expect(good.body.result).toMatchObject({ id: "bio-17", passed: true, invented: [] });
    expect(good.body.result.tokens.prompt).toBeGreaterThan(0);
    expect(good.body).toMatchObject({ done: 1, total: 40 });

    // The demo model answers this one wrongly on purpose (36 ATP instead of 38).
    const wrong = await admin.post(`/api/platform/evals/${runId}/case`, { caseId: "bio-29" });
    expect(wrong.body.result.passed).toBe(false);
    expect(wrong.body.result.reasons.join(" ")).toMatch(/Missing: "38"/);

    const outside = await admin.post(`/api/platform/evals/${runId}/case`, { caseId: "bio-n4" });
    expect(outside.body.result).toMatchObject({ kind: "not_in_course", passed: true, declined: true });

    // Asking the same question again replaces its result.
    const again = await admin.post(`/api/platform/evals/${runId}/case`, { caseId: "bio-17" });
    expect(again.body.done).toBe(3);
    expect(again.body.report).toMatchObject({ total: 3, passed: 2, inventedCitations: 0 });
  });

  it("refuses a question outside the run, and a bad id", async () => {
    expect((await admin.post(`/api/platform/evals/${runId}/case`, { caseId: "int-01" })).status).toBe(400);
    expect((await admin.post(`/api/platform/evals/${runId}/case`, { caseId: "no such" })).status).toBe(400);
    expect((await admin.get("/api/platform/evals/not-a-run")).status).toBe(404);
  });

  it("returns the run with its results in test-set order", async () => {
    const r = await admin.get(`/api/platform/evals/${runId}`);
    expect(r.status).toBe(200);
    expect(r.body.results.map((x: { id: string }) => x.id)).toEqual(["bio-17", "bio-29", "bio-n4"]);
    expect(r.body.run).toMatchObject({ cases: 40, done: 3, finishedAt: null });
    expect(r.body.report.overallPct).toBe(66.7);
    const list = await admin.get("/api/platform/evals");
    expect(list.body.runs.find((x: { id: string }) => x.id === runId)).toMatchObject({ done: 3, cases: 40 });
  });
});

describe("answer check runs asked in parallel", () => {
  it("stores a score worked out from every stored result, and never meets the target while unfinished", async () => {
    const ids = ["bio-01", "bio-02", "bio-03", "bio-04", "bio-05"];
    const outs = await Promise.all(ids.map((caseId) => admin.post(`/api/platform/evals/${runId}/case`, { caseId })));
    expect(outs.map((o) => o.status)).toEqual(ids.map(() => 200));
    const [row] = await sql<{ n: number; score: { total: number; passed: number; headline: { complete: boolean; meetsTarget: boolean; expected: number } }; finishedAt: string | null }[]>`
      select (select count(*) from jsonb_object_keys(results))::int as n, score, finished_at from eval_runs where id = ${runId}`;
    expect(row.n).toBe(8);
    expect(row.score.total).toBe(8);
    expect(row.score.headline).toMatchObject({ complete: false, expected: 40, meetsTarget: false });
    expect(row.finishedAt).toBeNull();
    const r = await admin.get(`/api/platform/evals/${runId}`);
    expect(r.body.report.headline).toMatchObject({ complete: false, meetsTarget: false });
  });
});

describe("the student chat after the move to answerQuestion", () => {
  it("still streams status, sources, the words and a cited answer", async () => {
    const course = await school.owner.post("/api/institution/courses", { name: "Business maths", courseCode: `BM${Date.now() % 100000}` });
    expect(course.status).toBe(200);
    const text = fs.readFileSync("evals/courses/simple-compound-interest.md", "utf8");
    const doc = await school.owner.req("POST", `/api/spaces/${course.body.id}/documents`, { kind: "text", title: "Simple and compound interest", text });
    expect(doc.status).toBe(200);
    for (let i = 0; i < 60; i++) {
      const r = await school.owner.get(`/api/documents/${doc.body.id}`);
      if (r.body?.document?.status === "ready") break;
      await new Promise((ok) => setTimeout(ok, 300));
    }
    const chat = await school.owner.post("/api/chats", { spaceId: course.body.id });
    const res = await school.owner.post(`/api/chats/${chat.body.chat.id}/messages`, { content: "What is the formula for simple interest?", scope: "space" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/x-ndjson/);
    const events = String(res.body).trim().split("\n").map((l) => JSON.parse(l));
    expect(events.slice(0, 3).map((e) => e.type === "status" ? e.text : e.type)).toEqual(["Reading your notes", "sources", "Writing the answer"]);
    expect(events.some((e) => e.type === "delta")).toBe(true);
    const done = events.at(-1);
    expect(done.type).toBe("done");
    expect(done.offline).toBe(false);
    expect(done.content).toContain("I = P × r × t");
    expect(done.content).not.toContain("<<<next>>>");
    expect(done.followups).toHaveLength(2);
    expect(done.citations.map((c: { pageNo: number }) => c.pageNo)).toContain(2);
    const [saved] = await sql<{ content: string; model: string }[]>`select content, model from messages where chat_id = ${chat.body.chat.id} and role = 'assistant'`;
    expect(saved).toEqual({ content: done.content, model: "demo" });
  });
});
