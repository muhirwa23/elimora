// The team console's AI usage page: only platform admins get numbers; everyone else gets 404.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, addPerson, newInstitution, registerVerified, sql } from "./helpers";

let platform: Client;
let platformUserId: string;
let institutionId: string;
let studentId: string;
const purpose = `chat`;
const model = `test-usage-${Math.random().toString(36).slice(2, 8)}`;

beforeAll(async () => {
  platform = new Client();
  const e = await registerVerified(platform, { mode: "personal" });
  const [u] = await sql<{ id: string }[]>`update users set platform_role = 'platform_admin' where lower(email) = ${e} returning id`;
  platformUserId = u.id;
  const inst = await newInstitution("school");
  institutionId = inst.institutionId;
  const student = await addPerson(inst.owner, "student", { birthYear: new Date().getFullYear() - 18 });
  const [s] = await sql<{ id: string }[]>`select id from users where lower(email) = ${student.email}`;
  studentId = s.id;
  // The page applies migration 0015 itself; a first call makes sure the columns exist before rows go in.
  expect((await platform.get("/api/platform/ai-usage?range=7d")).status).toBe(200);
  const row = (o: { ms: number; first: number | null; ok?: boolean; fallback?: boolean; cost?: number | null; tokens?: [number, number]; user?: string | null; when?: string }) => ({
    institution_id: institutionId, user_id: o.user === undefined ? studentId : o.user, purpose, model, provider: "Test",
    prompt_tokens: o.tokens?.[0] ?? 100, completion_tokens: o.tokens?.[1] ?? 50, ms_total: o.ms, ms_first_token: o.first,
    ok: o.ok ?? true, fallback: o.fallback ?? false, cost_usd_micros: o.cost === undefined ? 1000 : o.cost,
    created_at: o.when ?? new Date().toISOString(),
  });
  await sql`insert into ai_usage ${sql([
    row({ ms: 3000, first: 400 }),
    row({ ms: 5000, first: 600, fallback: true }),
    row({ ms: 900, first: null, ok: false, tokens: [0, 0], cost: 0 }),
    row({ ms: 4000, first: 500, user: platformUserId, cost: null }),
    // Older than 7 days, inside 30.
    row({ ms: 9000, first: 900, when: new Date(Date.now() - 10 * 864e5).toISOString() }),
  ], "institution_id", "user_id", "purpose", "model", "provider", "prompt_tokens", "completion_tokens", "ms_total", "ms_first_token", "ok", "fallback", "cost_usd_micros", "created_at")}`;
});

afterAll(async () => {
  await sql`delete from ai_usage where model = ${model}`;
});

describe("GET /api/platform/ai-usage", () => {
  it("is hidden from anyone who isn't on the Algojua team", async () => {
    const outsider = new Client();
    await registerVerified(outsider, { mode: "personal" });
    expect((await outsider.get("/api/platform/ai-usage")).status).toBe(404);
    expect((await new Client().get("/api/platform/ai-usage")).status).toBe(401);
  });

  it("gives the team requests, tokens, cost, errors and fallbacks by model and purpose", async () => {
    const r = await platform.get("/api/platform/ai-usage?range=7d");
    expect(r.status).toBe(200);
    expect(r.body.range).toEqual({ key: "7d", days: 7 });
    const mine = r.body.rows.find((x: { model: string; purpose: string }) => x.model === model && x.purpose === purpose);
    expect(mine).toMatchObject({ requests: 4, promptTokens: 300, completionTokens: 150, costUsd: 0.002, unpriced: 1, errors: 1, fallbacks: 1 });
    expect(r.body.totals.requests).toBeGreaterThanOrEqual(4);
    expect(r.body.totals.errorRate).toBeGreaterThan(0);
    expect(r.body.chatSpeed.samples).toBeGreaterThanOrEqual(3);
    expect(r.body.perStudent.map((g: { group: string }) => g.group)).toEqual(["school", "university", "other", "all"]);
    const school = r.body.perStudent[0];
    // The student counts; the platform admin, who isn't a student there, doesn't.
    expect(school.students).toBeGreaterThanOrEqual(1);
    expect(school.targetRwf).toBe(1200);
    expect(r.body).toHaveProperty("usdRwf");
  });

  it("widens with the range and falls back to 30 days for an unknown one", async () => {
    const wide = await platform.get("/api/platform/ai-usage?range=30d");
    const mine = wide.body.rows.find((x: { model: string }) => x.model === model);
    expect(mine.requests).toBe(5);
    expect((await platform.get("/api/platform/ai-usage?range=term")).body.range.days).toBe(120);
    expect((await platform.get("/api/platform/ai-usage?range=forever")).body.range.key).toBe("30d");
  });
});
