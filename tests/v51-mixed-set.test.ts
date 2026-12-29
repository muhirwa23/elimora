import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant } from "@/lib/v4/sympy";
import { issueMixedItemToken, verifyMixedItemToken } from "@/lib/v4/tokens";
import { buildMethodOptions, computeEscape, computeFade } from "@/lib/v4/mixed-set";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = "elimora_v51_mixed_test_" + process.pid;
process.env.DATABASE_URL = "postgres://elimora:elimora@localhost/" + TEST_DB;

const authState = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth", async (orig) => {
  const actual = await orig<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => {
      if (!authState.user) throw new Error("no user");
      return authState.user;
    },
    currentUser: async () => (authState.user as never) ?? null,
  };
});

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;
let mixed: typeof import("@/app/api/v4/mixed-set/route");
let grade: typeof import("@/app/api/v4/grade/route");

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
}
function viewer(id: string): Viewer {
  return { id, memberships: [] } as unknown as Viewer;
}
async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${"v51m-" + tag + "-" + Date.now() + "-" + Math.random() + "@example.invalid"}, ${tag}) returning id`;
  authState.user = viewer(u.id);
  return u.id;
}
function as(userId: string) {
  authState.user = viewer(userId);
}
function post(url: string, body: unknown): Request {
  return new Request("http://localhost" + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
function get(url: string): Request {
  return new Request("http://localhost" + url, { method: "GET" });
}
async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}
async function tableNames(): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  return rows.map((r) => r.name);
}

/** Mark a template practiced_with_help (mastery is keyed by syllabus_code). */
async function practice(userId: string, templateId: string, state = "practiced_with_help") {
  const [t] = await sql<{ syllabus_code: string }[]>`select syllabus_code from problem_templates where id = ${templateId}`;
  await sql`insert into mastery_records (user_id, syllabus_code, state) values (${userId}, ${t.syllabus_code}, ${state})
            on conflict (user_id, syllabus_code) do update set state = excluded.state`;
}
/** Record a cold solo practice attempt on a template. */
async function coldSolo(userId: string, templateId: string, opts: { hint?: boolean; walkthrough?: boolean } = {}) {
  await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, solved_solo,
              hint_shown, walkthrough_viewed, intervention, flow)
            values (${userId}, ${templateId}, ${Math.floor(Math.random() * 1e9)}, 1, '1', true, ${!opts.hint && !opts.walkthrough},
              ${!!opts.hint}, ${!!opts.walkthrough}, ${opts.hint ? "hint" : opts.walkthrough ? "walkthrough" : "none"}, 'practice')`;
}
async function qualify(userId: string, templateId: string) {
  await practice(userId, templateId);
  await coldSolo(userId, templateId);
}
/** Insert a historical mixed_gate attempt directly. */
async function mixedRow(userId: string, templateId: string, methodTag: string | null, correct: boolean, agoSeconds: number) {
  await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, solved_solo,
              method_tag, flow, created_at)
            values (${userId}, ${templateId}, ${Math.floor(Math.random() * 1e9)}, 1, '1', ${correct}, ${correct}, ${methodTag}, 'mixed_gate',
              now() - (${agoSeconds} || ' seconds')::interval)`;
}

async function getItem(cluster: string) {
  return json(await mixed.GET(get("/api/v4/mixed-set?cluster=" + cluster), undefined as never));
}
async function gradeMixed(body: Record<string, unknown>) {
  return json(await grade.POST(post("/api/v4/grade", { flow: "mixed_gate", ...body }), undefined as never));
}
/** Decode the item token on the server side (test only) to learn which template was served. */
function decode(token: string, userId: string) {
  const p = verifyMixedItemToken(token, { userId });
  if (!p) throw new Error("token did not verify");
  return p;
}
async function rightFor(key: string, seed: number) {
  return (await generateVariant(key, seed)).answerLatex;
}

// equation_types: linear_equation, simultaneous_equations, quadratic_equation, logarithmic_equation
const LINEAR = "IGCSE-0580-E2.5";
const SIMUL = "IGCSE-0580-E2.7";
const QUAD = "IB-AA-SL-2.4";
const LOG = "IB-AA-SL-2.9";
// ratios_returns: current_ratio (+quick_ratio), inventory_turnover, current_yield, holding_period_return
const RATIOS = "acc_current_quick_ratios";

let tablesBefore: string[] = [];

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe("drop database if exists " + TEST_DB);
  await admin.unsafe("create database " + TEST_DB);
  await admin.end();
  migrate();
  sql = postgres(process.env.DATABASE_URL!, { max: 4, onnotice: () => {} });
  mixed = await import("@/app/api/v4/mixed-set/route");
  grade = await import("@/app/api/v4/grade/route");
  await ensureAlgojuaIpTemplatesSeeded(true);
  tablesBefore = await tableNames();
}, 180_000);

afterAll(async () => {
  delete process.env.V51_MIXED_SET;
  await sql?.end();
  try {
    await (await import("@/lib/db")).db().end();
  } catch {
    /* pool may not have been opened */
  }
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe("drop database if exists " + TEST_DB);
  await admin.end();
});

describe("encrypted mixed item token", () => {
  it("is opaque (v5m1 AES-GCM), bound to the user, and expires after 2 hours", () => {
    const tok = issueMixedItemToken({
      userId: "u1",
      cluster: "equation_types",
      templateId: QUAD,
      templateKey: QUAD,
      seed: 42,
      methodFamily: "quadratic_equation",
      acceptedMethodFamilies: ["quadratic_equation", "factoring"],
    });
    expect(tok.startsWith("v5m1.")).toBe(true);
    expect(tok.split(".")).toHaveLength(4);
    const decodedAll = tok
      .split(".")
      .slice(1)
      .map((p) => Buffer.from(p, "base64url").toString("utf8") + Buffer.from(p, "base64url").toString("latin1"))
      .join("|");
    for (const leak of [QUAD, "quadratic_equation", "factoring", "equation_types", "u1"]) expect(decodedAll).not.toContain(leak);
    expect(verifyMixedItemToken(tok, { userId: "u1" })?.templateKey).toBe(QUAD);
    expect(verifyMixedItemToken(tok, { userId: "u2" })).toBeNull();
    expect(verifyMixedItemToken(tok.slice(0, -2) + "xx", { userId: "u1" })).toBeNull();
    expect(verifyMixedItemToken(tok, { userId: "u1" }, Date.now() + 2 * 60 * 60 * 1000 + 5000)).toBeNull();
  });
});

describe("pure rules", () => {
  it("builds 4 shuffled human-readable options including Not sure", () => {
    const opts = buildMethodOptions(
      { methodFamily: "quadratic_equation", acceptedMethodFamilies: ["quadratic_equation", "factoring"], confusableFamilies: ["linear_equation", "simultaneous_equations", "logarithmic_equation"] },
      ["linear_equation", "simultaneous_equations", "quadratic_equation", "logarithmic_equation"],
    );
    expect(opts).toHaveLength(4);
    expect(opts.map((o) => o.id)).toContain("quadratic_equation");
    expect(opts.map((o) => o.id)).toContain("not_sure");
    expect(opts.map((o) => o.id)).not.toContain("factoring");
    for (const o of opts) expect(o.label).not.toMatch(/_/);
  });

  it("fade and escape thresholds", () => {
    const ok = { methodTag: "npv", accepted: ["npv"] };
    const bad = { methodTag: "irr", accepted: ["npv"] };
    expect(computeFade(Array(9).fill(ok))).toBe(false);
    expect(computeFade([...Array(8).fill(ok), bad, bad])).toBe(true);
    expect(computeFade([...Array(7).fill(ok), bad, bad, bad])).toBe(false);
    const h = (methodTag: string | null, isCorrect: boolean) => ({ templateId: "t", methodTag, isCorrect });
    expect(computeEscape([h("not_sure", false), h("not_sure", true)]).reason).toBe("consecutive_not_sure");
    expect(computeEscape([h("not_sure", false), h("npv", true)])).toEqual({ triggered: false });
    expect(computeEscape([h("npv", false), h("npv", false), h("npv", false), h("npv", false), h("npv", true), h("npv", true)]).reason).toBe("low_cold_success");
    expect(computeEscape([h("npv", false), h("npv", false), h("npv", false)])).toEqual({ triggered: false });
    expect(computeEscape([h("npv", true), h("npv", false), h("npv", false), h("npv", true), h("npv", true), h("npv", true)])).toEqual({ triggered: false });
  });
});

describe("unlock gating", () => {
  it("stays locked with 0, 1 or 2 qualified families and unlocks at 3", async () => {
    const u = await makeUser("unlock");
    let list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    expect(list.status).toBe(200);
    expect(list.body.enabled).toBe(true);
    const eq = () => list.body.clusters.find((c: { cluster: string }) => c.cluster === "equation_types");
    expect(eq()).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 0, requiredFamiliesCount: 3, totalFamiliesCount: 4 });

    await qualify(u, LINEAR);
    list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    expect(eq()).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 1 });

    await qualify(u, SIMUL);
    list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    expect(eq()).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 2 });
    const locked = await getItem("equation_types");
    expect(locked.status).toBe(403);
    expect(locked.body.locked).toBe(true);
    expect(locked.body.item).toBeUndefined();

    await qualify(u, QUAD);
    list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    expect(eq()).toMatchObject({ unlocked: true, qualifiedFamiliesCount: 3 });
    const open = await getItem("equation_types");
    expect(open.status).toBe(200);
    expect(open.body.item.itemToken.startsWith("v5m1.")).toBe(true);
  });

  it("does not count a family that is practiced_with_help but has no cold solo attempt", async () => {
    const u = await makeUser("nocold");
    await qualify(u, LINEAR);
    await qualify(u, SIMUL);
    await practice(u, QUAD);
    await coldSolo(u, QUAD, { hint: true });
    await practice(u, LOG);
    await coldSolo(u, LOG, { walkthrough: true });
    const list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    const eq = list.body.clusters.find((c: { cluster: string }) => c.cluster === "equation_types");
    expect(eq).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 2 });
    await coldSolo(u, QUAD);
    const list2 = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    expect(list2.body.clusters.find((c: { cluster: string }) => c.cluster === "equation_types")).toMatchObject({ unlocked: true, qualifiedFamiliesCount: 3 });
  });

  it("does not count a cold solo attempt without practiced_with_help", async () => {
    const u = await makeUser("nomastery");
    await qualify(u, LINEAR);
    await qualify(u, SIMUL);
    await coldSolo(u, QUAD);
    const list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    expect(list.body.clusters.find((c: { cluster: string }) => c.cluster === "equation_types")).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 2 });
  });

  it("excludes unmapped personal_upload templates and keeps cost_of_capital locked (2 families)", async () => {
    const u = await makeUser("personal");
    await sql`insert into problem_templates (id, syllabus_code, subject, topic, title, tier, template_key, owner_user_id,
                method_family, accepted_method_families, confusable_cluster)
              values ('personal-wacc-1', 'personal-wacc-1', 'accounting', 'Cost of capital', 'My WACC', 'personal_upload', 'fin_wacc', ${u},
                'personal_cost_family', '{personal_cost_family}', 'cost_of_capital')`;
    await qualify(u, "fin_wacc");
    await qualify(u, "fin_capm_expected_return");
    await qualify(u, "personal-wacc-1");
    const list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
    const coc = list.body.clusters.find((c: { cluster: string }) => c.cluster === "cost_of_capital");
    expect(coc).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 2, totalFamiliesCount: 2 });
    expect((await getItem("cost_of_capital")).status).toBe(403);
  });
});

describe("zero label leakage", () => {
  it("GET ?cluster= returns no template, topic, title, syllabus or method-family field names or raw keys", async () => {
    const u = await makeUser("leak");
    for (const t of [LINEAR, SIMUL, QUAD, LOG]) await qualify(u, t);
    for (let i = 0; i < 6; i++) {
      const r = await getItem("equation_types");
      expect(r.status).toBe(200);
      const text = JSON.stringify(r.body);
      for (const field of ["topic", "title", "syllabusCode", "templateKey", "templateId", "methodTags", "methodFamily", "acceptedMethodFamilies", "trackTags"]) {
        expect(text).not.toContain(field);
      }
      const keys = await sql<{ k: string; s: string; topic: string; title: string }[]>`select template_key as k, syllabus_code as s, topic, title from problem_templates`;
      for (const row of keys) {
        expect(text).not.toContain(row.k);
        expect(text).not.toContain(row.s);
        expect(text).not.toContain(row.title);
      }
      const token: string = r.body.item.itemToken;
      const decoded = token
        .split(".")
        .map((p) => Buffer.from(p, "base64url").toString("latin1"))
        .join("|");
      for (const row of keys) {
        expect(decoded).not.toContain(row.k);
        expect(decoded).not.toContain(row.s);
      }
      for (const fam of ["linear_equation", "simultaneous_equations", "quadratic_equation", "logarithmic_equation"]) expect(decoded).not.toContain(fam);
      expect(Object.keys(r.body.item).sort()).toEqual(["answerFormat", "cluster", "escapeHatch", "fadeMethodPrompt", "itemToken", "methodOptions", "prompt"]);
      expect(r.body.item.methodOptions).toHaveLength(4);
    }
  });
});

describe("separate grading", () => {
  async function unlockedUser(tag: string) {
    const u = await makeUser(tag);
    for (const t of [LINEAR, SIMUL, QUAD, LOG, RATIOS, "acc_inventory_turnover_days", "fin_current_yield", "fin_holding_period_return"]) await qualify(u, t);
    return u;
  }
  async function itemFor(u: string, cluster: string, templateId: string) {
    for (let i = 0; i < 40; i++) {
      const r = await getItem(cluster);
      expect(r.status).toBe(200);
      const p = decode(r.body.item.itemToken, u);
      if (p.templateId === templateId) return { token: r.body.item.itemToken as string, p };
    }
    throw new Error("template " + templateId + " not served");
  }

  it("accepts a valid alternative method (factoring on quadratic, quick_ratio on current ratio)", async () => {
    const u = await unlockedUser("alt");
    const q = await itemFor(u, "equation_types", QUAD);
    const r = await gradeMixed({ itemToken: q.token, methodTag: "factoring", submittedLatex: await rightFor(QUAD, q.p.seed) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ recognitionCorrect: true, executionCorrect: true, alternativeMethodAccepted: true });

    const c = await itemFor(u, "ratios_returns", RATIOS);
    const r2 = await gradeMixed({ itemToken: c.token, methodTag: "quick_ratio", submittedLatex: await rightFor(RATIOS, c.p.seed) });
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ recognitionCorrect: true, executionCorrect: true });
  });

  it("wrong method + right answer: recognition false, execution true; saves method_tag, why, flow", async () => {
    const u = await unlockedUser("wrongmethod");
    const q = await itemFor(u, "equation_types", QUAD);
    const r = await gradeMixed({
      itemToken: q.token,
      methodTag: "linear_equation",
      whyExplanation: "   " + "x".repeat(400),
      submittedLatex: await rightFor(QUAD, q.p.seed),
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ recognitionCorrect: false, executionCorrect: true });
    const [row] = await sql<{ methodTag: string; why: string; flow: string; isCorrect: boolean }[]>`
      select method_tag, why_explanation as why, flow, is_correct from attempt_submissions where id = ${r.body.submissionId}`;
    expect(row).toMatchObject({ method_tag: "linear_equation", flow: "mixed_gate", is_correct: true });
    expect(row.why).toHaveLength(280);
  });

  it("right method + wrong answer: recognition true, execution false", async () => {
    const u = await unlockedUser("wronganswer");
    const q = await itemFor(u, "equation_types", QUAD);
    const r = await gradeMixed({ itemToken: q.token, methodTag: "quadratic_equation", submittedLatex: "987654321" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ recognitionCorrect: true, executionCorrect: false });
    const again = await gradeMixed({ itemToken: q.token, methodTag: "quadratic_equation", submittedLatex: "1" });
    expect(again.status).toBe(409);
  });

  it("requires a method pick while the picker is shown", async () => {
    const u = await unlockedUser("nomethod");
    const q = await itemFor(u, "equation_types", QUAD);
    const r = await gradeMixed({ itemToken: q.token, submittedLatex: "1" });
    expect(r.status).toBe(400);
  });
});

describe("escape hatch and method-step fade", () => {
  it("triggers after 2 consecutive Not sure picks", async () => {
    const u = await makeUser("notsure");
    for (const t of [LINEAR, SIMUL, QUAD]) await qualify(u, t);
    for (let i = 0; i < 2; i++) {
      const it1 = await getItem("equation_types");
      const r = await gradeMixed({ itemToken: it1.body.item.itemToken, methodTag: "not_sure", submittedLatex: "1" });
      expect(r.status).toBe(200);
      expect(r.body.recognitionCorrect).toBe(false);
      if (i === 0) expect(r.body.escapeHatch.triggered).toBe(false);
      if (i === 1) {
        expect(r.body.escapeHatch).toMatchObject({ triggered: true, reason: "consecutive_not_sure" });
        expect(typeof r.body.escapeHatch.redirectTemplateId).toBe("string");
      }
    }
    const next = await getItem("equation_types");
    expect(next.body.item.escapeHatch.triggered).toBe(true);
  });

  it("triggers when cold success < 50% over the last 6 mixed items", async () => {
    const u = await makeUser("lowcold");
    for (const t of [LINEAR, SIMUL, QUAD]) await qualify(u, t);
    const correct = [false, false, true, false, false, false];
    for (let i = 0; i < 6; i++) await mixedRow(u, [LINEAR, SIMUL, QUAD][i % 3], "linear_equation", correct[i], 600 - i * 10);
    const r = await getItem("equation_types");
    expect(r.body.item.escapeHatch).toMatchObject({ triggered: true, reason: "low_cold_success" });
  });

  it("fades the method step once recognition >= 80% over the last 10 mixed items, staying unlabeled", async () => {
    const u = await makeUser("fade");
    for (const t of [LINEAR, SIMUL, QUAD]) await qualify(u, t);
    const fam: Record<string, string> = { [LINEAR]: "linear_equation", [SIMUL]: "simultaneous_equations", [QUAD]: "quadratic_equation" };
    for (let i = 0; i < 9; i++) {
      const t = [LINEAR, SIMUL, QUAD][i % 3];
      await mixedRow(u, t, fam[t], true, 900 - i * 10);
    }
    let r = await getItem("equation_types");
    expect(r.body.item.fadeMethodPrompt).toBe(false);
    expect(r.body.item.methodOptions).toHaveLength(4);
    const t10 = QUAD;
    await mixedRow(u, t10, "quadratic_equation", true, 100);
    r = await getItem("equation_types");
    expect(r.body.item.fadeMethodPrompt).toBe(true);
    expect(r.body.item.methodOptions).toEqual([]);
    const text = JSON.stringify(r.body);
    for (const field of ["templateKey", "templateId", "methodFamily", "title", "topic"]) expect(text).not.toContain(field);
    // Faded item: no method required, recognition is null, execution still graded.
    const p = decode(r.body.item.itemToken, u);
    const g = await gradeMixed({ itemToken: r.body.item.itemToken, submittedLatex: await rightFor(p.templateKey, p.seed) });
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ recognitionCorrect: null, executionCorrect: true, fadeMethodPrompt: true });
  });
});

describe("security and flags", () => {
  it("rejects another user's item token and forged tokens", async () => {
    const owner = await makeUser("owner");
    for (const t of [LINEAR, SIMUL, QUAD]) await qualify(owner, t);
    const it1 = await getItem("equation_types");
    const token = it1.body.item.itemToken;
    await makeUser("thief");
    const r = await gradeMixed({ itemToken: token, methodTag: "not_sure", submittedLatex: "1" });
    expect([400, 403]).toContain(r.status);
    as(owner);
    const forged = await gradeMixed({ itemToken: token.slice(0, -3) + "abc", methodTag: "not_sure", submittedLatex: "1" });
    expect(forged.status).toBe(400);
    const rows = await sql<{ n: number }[]>`select count(*)::int as n from attempt_submissions where flow = 'mixed_gate' and user_id = ${owner}`;
    expect(rows[0].n).toBe(0);
  });

  it("V51_MIXED_SET=0 disables the route and mixed grading", async () => {
    const u = await makeUser("flag");
    for (const t of [LINEAR, SIMUL, QUAD]) await qualify(u, t);
    const it1 = await getItem("equation_types");
    process.env.V51_MIXED_SET = "0";
    try {
      const list = await json(await mixed.GET(get("/api/v4/mixed-set"), undefined as never));
      expect(list.body).toMatchObject({ enabled: false, clusters: [] });
      const item = await getItem("equation_types");
      expect(item.body.enabled).toBe(false);
      expect(item.body.item).toBeUndefined();
      const g = await gradeMixed({ itemToken: it1.body.item.itemToken, methodTag: "not_sure", submittedLatex: "1" });
      expect(g.status).toBe(404);
    } finally {
      delete process.env.V51_MIXED_SET;
    }
    void u;
  });

  it("adds zero new tables", async () => {
    expect(await tableNames()).toEqual(tablesBefore);
  });
});
