import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant } from "@/lib/v4/sympy";
import { decideTuneup, selectPrerequisite, tuneupCopy, type PrereqCandidate } from "@/lib/v4/prereq-tuneup";
import { issueTuneupToken, verifyTuneupToken } from "@/lib/v4/tokens";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = "elimora_v51_tuneup_test_" + process.pid;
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
let attempts: typeof import("@/app/api/v4/attempts/route");
let grade: typeof import("@/app/api/v4/grade/route");
let tuneup: typeof import("@/app/api/v4/tuneup/route");

// B with one prerequisite A = IGCSE-0580-E2.5
const B_QUAD = "IB-AA-SL-2.4";
const A_LINEAR = "IGCSE-0580-E2.5";
// B with two prerequisites: ACC-FIN-2.3 (npv) and IB-AA-SL-2.4 (quadratic_equation)
const B_IRR = "fin_irr_two_period";

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
}

function viewer(id: string): Viewer {
  return { id, memberships: [] } as unknown as Viewer;
}

async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${"v51t-" + tag + "-" + Date.now() + "-" + Math.random() + "@example.invalid"}, ${tag}) returning id`;
  authState.user = viewer(u.id);
  return u.id;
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

async function wrongFor(key: string, seed: number): Promise<string> {
  const v = await generateVariant(key, seed);
  const n = Number(v.canonicalExpr);
  return Number.isFinite(n) ? String(n + 12345) : "987654321";
}
async function rightFor(key: string, seed: number): Promise<string> {
  return (await generateVariant(key, seed)).answerLatex;
}

/** A failed practice attempt on B through the recorded attempts route (what PracticeArena uses). */
async function failB(templateId: string, seed: number) {
  return json(await attempts.POST(post("/api/v4/attempts", { templateId, seed, submittedLatex: await wrongFor(templateId, seed) }), undefined as never));
}
async function getOffer(templateId: string, tag?: string) {
  const q = "?templateId=" + encodeURIComponent(templateId) + (tag ? "&misconceptionTag=" + encodeURIComponent(tag) : "");
  return json(await tuneup.GET(get("/api/v4/tuneup" + q), undefined as never));
}

async function tableNames(): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  return rows.map((r) => r.name);
}

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe("drop database if exists " + TEST_DB);
  await admin.unsafe("create database " + TEST_DB);
  await admin.end();
  migrate();
  sql = postgres(process.env.DATABASE_URL!, { max: 4, onnotice: () => {} });
  attempts = await import("@/app/api/v4/attempts/route");
  grade = await import("@/app/api/v4/grade/route");
  tuneup = await import("@/app/api/v4/tuneup/route");
  await ensureAlgojuaIpTemplatesSeeded(true);
}, 180_000);

afterAll(async () => {
  delete process.env.V51_PREREQ_TUNEUP;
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

describe("pure rules", () => {
  const base = {
    enabled: true,
    proctored: false,
    flow: "practice" as const,
    prerequisiteCount: 1,
    history: { failedAttempts7d: 2, offeredWithin24h: false, skippedWithin7d: false, passedBefore: false },
  };
  it("requires the flag, 2 failures, prerequisites, no proctored quiz and no micro_repair flow", () => {
    expect(decideTuneup(base).eligible).toBe(true);
    expect(decideTuneup({ ...base, enabled: false }).eligible).toBe(false);
    expect(decideTuneup({ ...base, history: { ...base.history, failedAttempts7d: 1 } }).eligible).toBe(false);
    expect(decideTuneup({ ...base, prerequisiteCount: 0 }).reason).toBe("no_prerequisites");
    expect(decideTuneup({ ...base, proctored: true }).eligible).toBe(false);
    expect(decideTuneup({ ...base, flow: "micro_repair" })).toMatchObject({ eligible: false, reason: "inside_micro_repair" });
    expect(decideTuneup({ ...base, history: { ...base.history, offeredWithin24h: true } }).reason).toBe("daily_limit");
    expect(decideTuneup({ ...base, history: { ...base.history, skippedWithin7d: true } }).reason).toBe("skip_cooldown");
    expect(decideTuneup({ ...base, history: { ...base.history, passedBefore: true } })).toMatchObject({
      eligible: false,
      fallback: "walkthrough",
      reason: "already_tuned_up",
    });
  });

  it("misconception tag only selects between listed prerequisites", () => {
    const c = (id: string, fam: string): PrereqCandidate => ({ id, title: id, methodFamily: fam, acceptedMethodFamilies: [], methodTags: [], topic: "" });
    const two = [c("ACC-FIN-2.3", "npv"), c("IB-AA-SL-2.4", "quadratic_equation")];
    expect(selectPrerequisite(two, null)?.id).toBe("ACC-FIN-2.3");
    expect(selectPrerequisite(two, "quadratic_formula_error")?.id).toBe("IB-AA-SL-2.4");
    expect(selectPrerequisite(two, "npv_sign")?.id).toBe("ACC-FIN-2.3");
    expect(selectPrerequisite(two, "unrelated")?.id).toBe("ACC-FIN-2.3");
    expect(selectPrerequisite([c("X", "x_fam")], "anything")).toMatchObject({ id: "X" });
    expect(tuneupCopy("Linear equations", "Quadratics")).toBe("Quick 2-min tune-up on Linear equations so Quadratics clicks");
  });

  it("tune-up token binds user, B and A and expires", () => {
    const t = issueTuneupToken({ userId: "u1", targetTemplateId: "B", prereqTemplateId: "A" });
    expect(verifyTuneupToken(t, { userId: "u1", prereqTemplateId: "A", targetTemplateId: "B" })).not.toBeNull();
    expect(verifyTuneupToken(t, { userId: "u2" })).toBeNull();
    expect(verifyTuneupToken(t, { userId: "u1", prereqTemplateId: "B" })).toBeNull();
    expect(verifyTuneupToken(t + "x", { userId: "u1" })).toBeNull();
    expect(verifyTuneupToken(t, { userId: "u1" }, Date.now() + 3 * 60 * 60 * 1000)).toBeNull();
  });
});

describe("trigger rule", () => {
  it("0 or 1 failure in 7 days is not eligible; 2 failures is eligible with the exact copy", async () => {
    await makeUser("trigger");
    let r = await getOffer(B_QUAD);
    expect(r.body).toMatchObject({ eligible: false, reason: "fewer_than_2_failures_in_7_days" });
    await failB(B_QUAD, 11);
    r = await getOffer(B_QUAD);
    expect(r.body.eligible).toBe(false);
    const f2 = await failB(B_QUAD, 12);
    expect(f2.body.tuneupOffer).toBeTruthy();
    const offer = f2.body.tuneupOffer;
    expect(offer.prereqTemplateId).toBe(A_LINEAR);
    expect(offer.targetTemplateId).toBe(B_QUAD);
    const [a] = await sql<{ title: string }[]>`select title from problem_templates where id = ${A_LINEAR}`;
    const [b] = await sql<{ title: string }[]>`select title from problem_templates where id = ${B_QUAD}`;
    expect(offer.copy).toBe("Quick 2-min tune-up on " + a.title + " so " + b.title + " clicks");
    expect(offer.tuneupToken).toBeTruthy();
    expect(offer.workedExample.steps.length).toBeGreaterThan(0);
    expect(offer.freshSoloVariant.templateId).toBe(A_LINEAR);
    expect(offer.freshSoloVariantToken).toBeTruthy();
    expect(JSON.stringify(offer.freshSoloVariant)).not.toMatch(/canonical|answerLatex/i);
  });

  it("failures older than 7 days do not count", async () => {
    const u = await makeUser("old");
    await failB(B_QUAD, 21);
    await failB(B_QUAD, 22);
    await sql`update attempt_submissions set created_at = now() - interval '8 days' where user_id = ${u}`;
    await sql`delete from solo_outcomes where user_id = ${u}`;
    const r = await getOffer(B_QUAD);
    expect(r.body.eligible).toBe(false);
    await failB(B_QUAD, 23);
    expect((await getOffer(B_QUAD)).body.eligible).toBe(false);
    const second = await failB(B_QUAD, 24);
    expect(second.body.tuneupOffer).toBeTruthy();
  });

  it("a template without prerequisites is never offered a tune-up", async () => {
    await makeUser("noprereq");
    await failB(A_LINEAR, 31);
    const f = await failB(A_LINEAR, 32);
    expect(f.body.tuneupOffer).toBeUndefined();
    expect((await getOffer(A_LINEAR)).body).toMatchObject({ eligible: false, reason: "no_prerequisites" });
  });

  it("misconception tag alone with fewer than 2 failures never triggers; with 2 failures it selects between 2 prerequisites", async () => {
    await makeUser("misconception");
    await failB(B_IRR, 41);
    const one = await getOffer(B_IRR, "quadratic_equation");
    expect(one.body.eligible).toBe(false);
    await failB(B_IRR, 42);

    const u2 = await makeUser("misconception2");
    for (const seed of [43, 44]) {
      await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct)
                values (${u2}, ${B_IRR}, ${seed}, 1, '1', false)`;
    }
    const pick = await getOffer(B_IRR, "confused_quadratic");
    expect(pick.body.eligible).toBe(true);
    expect(pick.body.offer.prereqTemplateId).toBe("IB-AA-SL-2.4");

    const u3 = await makeUser("misconception3");
    for (const seed of [45, 46]) {
      await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct)
                values (${u3}, ${B_IRR}, ${seed}, 1, '1', false)`;
    }
    const dflt = await getOffer(B_IRR);
    expect(dflt.body.offer.prereqTemplateId).toBe("ACC-FIN-2.3");
  });
});

describe("hard limits", () => {
  it("max 1 per day per B", async () => {
    await makeUser("daily");
    await failB(B_QUAD, 51);
    const f = await failB(B_QUAD, 52);
    expect(f.body.tuneupOffer).toBeTruthy();
    const again = await getOffer(B_QUAD);
    expect(again.body).toMatchObject({ eligible: false, reason: "daily_limit" });
    const f3 = await failB(B_QUAD, 53);
    expect(f3.body.tuneupOffer).toBeUndefined();
  });

  it("7-day cooldown after Skip", async () => {
    const u = await makeUser("skip");
    await failB(B_QUAD, 61);
    await failB(B_QUAD, 62);
    const s = await json(await tuneup.POST(post("/api/v4/tuneup", { action: "skip", templateId: B_QUAD }), undefined as never));
    expect(s.status).toBe(200);
    expect(s.body.ok).toBe(true);
    expect((await getOffer(B_QUAD)).body).toMatchObject({ eligible: false, reason: "skip_cooldown" });
    await sql`update solo_outcomes set created_at = now() - interval '6 days' where user_id = ${u}`;
    expect((await getOffer(B_QUAD)).body.reason).toBe("skip_cooldown");
    await sql`update solo_outcomes set created_at = now() - interval '8 days' where user_id = ${u}`;
    expect((await getOffer(B_QUAD)).body.eligible).toBe(true);
  });

  it("max 1 hop: never offers a tune-up during micro_repair, even after 2 failures on A", async () => {
    const u = await makeUser("hop");
    // B_QUAD is the prerequisite A of NESA-S6-MATH-C1, and B_QUAD has its own prerequisite.
    const target = "NESA-S6-MATH-C1";
    await failB(target, 71);
    const f = await failB(target, 72);
    expect(f.body.tuneupOffer?.prereqTemplateId).toBe(B_QUAD);
    const token = f.body.tuneupOffer.tuneupToken as string;
    const solo = f.body.tuneupOffer.freshSoloVariant;
    for (const seed of [solo.seed, solo.seed + 1]) {
      const g = await json(await grade.POST(post("/api/v4/grade", {
        templateId: B_QUAD, seed, submittedLatex: await wrongFor(B_QUAD, seed), flow: "micro_repair", tuneupToken: token,
      }), undefined as never));
      expect(g.status).toBe(200);
      expect(g.body.isCorrect).toBe(false);
      expect(g.body.tuneupOffer).toBeUndefined();
      expect(g.body.returnToTargetTemplateId).toBe(target);
    }
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from attempt_submissions where user_id = ${u} and flow = 'micro_repair'`;
    expect(n).toBe(2);
    const viaGet = await json(await tuneup.GET(get("/api/v4/tuneup?templateId=" + B_QUAD + "&flow=micro_repair"), undefined as never));
    expect(viaGet.body).toMatchObject({ eligible: false, reason: "inside_micro_repair" });
  });

  it("respects proctored quiz locks", async () => {
    const u = await makeUser("proctored");
    await failB(B_QUAD, 81);
    await failB(B_QUAD, 82);
    const [inst] = await sql<{ id: string }[]>`insert into institutions (name, kind, slug) values ('Tuneup School', 'school', ${"tuneup-" + Date.now()}) returning id`;
    await sql`insert into memberships (institution_id, user_id, role, status) values (${inst.id}, ${u}, 'student', 'active')`;
    await sql`insert into v4_proctored_quizzes (institution_id, title, syllabus_codes, mode, opens_at, closes_at)
              values (${inst.id}, 'Lab', '{}', 'lab_ai_off', now() - interval '1 minute', now() + interval '1 hour')`;
    const r = await getOffer(B_QUAD);
    expect(r.body).toMatchObject({ eligible: false, reason: "proctored_quiz_open" });
  });
});

describe("end-to-end flow", () => {
  it("2 fails on B -> offer A -> solo on A (micro_repair) -> return on B -> solo_outcomes links them; no repeat afterwards", async () => {
    const u = await makeUser("e2e");
    await failB(B_QUAD, 91);
    const f = await failB(B_QUAD, 92);
    const offer = f.body.tuneupOffer;
    expect(offer).toBeTruthy();

    const solo = offer.freshSoloVariant;
    const g = await json(await grade.POST(post("/api/v4/grade", {
      templateId: A_LINEAR, seed: solo.seed, submittedLatex: await rightFor(A_LINEAR, solo.seed), flow: "micro_repair", tuneupToken: offer.tuneupToken,
    }), undefined as never));
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ isCorrect: true, tuneupPassed: true, returnToTargetTemplateId: B_QUAD, flow: "micro_repair" });
    const [mr] = await sql<{ flow: string }[]>`select flow from attempt_submissions where id = ${g.body.submissionId}`;
    expect(mr.flow).toBe("micro_repair");

    const ret = await json(await tuneup.POST(post("/api/v4/tuneup", { action: "complete_return", tuneupToken: offer.tuneupToken }), undefined as never));
    expect(ret.status).toBe(200);
    expect(ret.body.targetTemplateId).toBe(B_QUAD);
    expect(ret.body.variantToken).toBeTruthy();
    expect(ret.body.interventionToken).toBeTruthy();
    expect([91, 92]).not.toContain(ret.body.seed);

    const back = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: B_QUAD, seed: ret.body.seed, submittedLatex: await rightFor(B_QUAD, ret.body.seed), tuneupToken: ret.body.interventionToken,
    }), undefined as never));
    expect(back.status).toBe(200);
    expect(back.body.tuneupReturn).toMatchObject({ linked: true, solvedFreshSolo: true, tuneupPassed: true });
    const linked = await sql<{ intervention_submission_id: string; fresh_solo_submission_id: string; solved: boolean }[]>`
      select intervention_submission_id, fresh_solo_submission_id, solved_fresh_solo as solved from solo_outcomes
      where user_id = ${u} and topic = ${"prereq_tuneup:returned:" + B_QUAD}`;
    expect(linked).toHaveLength(1);
    expect(linked[0].intervention_submission_id).toBe(g.body.submissionId);
    expect(linked[0].fresh_solo_submission_id).toBe(back.body.submissionId);
    expect(linked[0].solved).toBe(true);

    // No repeat after a passed tune-up: failing B twice again offers B's walkthrough instead.
    await sql`update solo_outcomes set created_at = now() - interval '2 days' where user_id = ${u} and topic like 'prereq_tuneup:offered:%'`;
    const again = await failB(B_QUAD, 95);
    expect(again.body.tuneupOffer).toBeUndefined();
    expect(again.body.tuneupFallback).toBe("walkthrough");
    const viaGet = await getOffer(B_QUAD);
    expect(viaGet.body).toMatchObject({ eligible: false, fallback: "walkthrough", reason: "already_tuned_up" });
  });

  it("rejects a micro_repair token issued to another user", async () => {
    await makeUser("owner");
    await failB(B_QUAD, 101);
    const f = await failB(B_QUAD, 102);
    const token = f.body.tuneupOffer.tuneupToken as string;
    await makeUser("intruder");
    const g = await json(await grade.POST(post("/api/v4/grade", {
      templateId: A_LINEAR, seed: 5, submittedLatex: "1", flow: "micro_repair", tuneupToken: token,
    }), undefined as never));
    expect(g.status).toBe(400);
  });

  it("grade stores the flow and defaults to practice; legacy grade calls are not recorded", async () => {
    const u = await makeUser("flow");
    const legacy = await json(await grade.POST(post("/api/v4/grade", { templateId: B_QUAD, seed: 3, submittedLatex: "1" }), undefined as never));
    expect(legacy.status).toBe(200);
    let [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from attempt_submissions where user_id = ${u}`;
    expect(n).toBe(0);
    const rec = await json(await grade.POST(post("/api/v4/grade", { templateId: B_QUAD, seed: 4, submittedLatex: "1", flow: "practice" }), undefined as never));
    expect(rec.body.flow).toBe("practice");
    [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from attempt_submissions where user_id = ${u}`;
    expect(n).toBe(1);
    const bad = await json(await grade.POST(post("/api/v4/grade", { templateId: B_QUAD, seed: 4, submittedLatex: "1", flow: "exam" }), undefined as never));
    expect(bad.status).toBe(400);
  });
});

describe("feature flag and schema", () => {
  it("V51_PREREQ_TUNEUP=0 disables tune-up offers", async () => {
    await makeUser("flag");
    await failB(B_QUAD, 111);
    process.env.V51_PREREQ_TUNEUP = "0";
    try {
      const f = await failB(B_QUAD, 112);
      expect(f.body.tuneupOffer).toBeUndefined();
      expect(f.body.tuneupFallback).toBeUndefined();
      expect((await getOffer(B_QUAD)).body).toMatchObject({ eligible: false, reason: "disabled" });
    } finally {
      delete process.env.V51_PREREQ_TUNEUP;
    }
    expect((await getOffer(B_QUAD)).body.eligible).toBe(true);
  });

  it("adds zero new tables", async () => {
    const before = await tableNames();
    for (const f of fs.readdirSync(path.join(process.cwd(), "db/migrations")).filter((x) => x >= "0017")) {
      const body = fs.readFileSync(path.join(process.cwd(), "db/migrations", f), "utf8");
      expect(body, f).not.toMatch(/create\s+table/i);
    }
    migrate();
    expect(await tableNames()).toEqual(before);
    const src = fs.readFileSync(path.join(process.cwd(), "src/lib/v4/prereq-tuneup.ts"), "utf8");
    expect(src).not.toMatch(/certificate|badge|streak|leaderboard|\bxp\b|\bcfa\b|\bacca\b|\bcpa\b/i);
  });
});
