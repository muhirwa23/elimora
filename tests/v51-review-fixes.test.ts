import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import { Rating } from "@/lib/adaptive/fsrs";
import { fsrsRatingForAttempt, loadColdHistory, replayColdHistory, rescheduleRecheckAfterColdAttempt } from "@/lib/v4/fsrs-retention";
import { REQUIRED_FAMILIES } from "@/lib/v4/mixed-set";
import {
  ensureAlgojuaIpTemplatesSeeded,
  generateVariant,
  gradeWithSympy,
  listEngineTemplates,
  localizeStepError,
  MAX_LOCALIZATION_STEP_CHARS,
  validateTemplateMetadata,
} from "@/lib/v4/sympy";
import { issueDailyColdToken } from "@/lib/v4/tokens";
import { scoreTransferCandidates } from "../evals/transfer-eval";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v51_review_fixes_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;
process.env.APP_SECRET = "v51-review-fixes-secret-0123456789abcdef";
process.env.V51_STEP_LOCALIZATION = "1";
process.env.V51_PREREQ_TUNEUP = "1";
process.env.V51_MIXED_SET = "1";
process.env.V51_DAILY_COLD = "1";

const authState: { user: Viewer | null } = { user: null };
const capturedPrompts: Array<{ systemPrompt: string; userPrompt: string }> = [];

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  const { HttpError } = await import("@/lib/http");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (!authState.user) throw new HttpError(401, "Sign in to continue.", "unauthenticated");
      return authState.user;
    }),
    aiAllowed: vi.fn(() => true),
  };
});

vi.mock("@/lib/v4/model-router", () => ({
  callModelSlot: vi.fn(async (input: { systemPrompt: string; userPrompt: string }) => {
    capturedPrompts.push({ systemPrompt: input.systemPrompt, userPrompt: input.userPrompt });
    return {
      text: "Check what operation you applied to both sides in that step.",
      slotVersionRecord: { reasoning: "mock-v1" },
    };
  }),
}));

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;
let hintRoute: typeof import("@/app/api/v4/coaching/hint/route");
let gradeRoute: typeof import("@/app/api/v4/grade/route");
let attemptsRoute: typeof import("@/app/api/v4/attempts/route");
let variantRoute: typeof import("@/app/api/v4/templates/[id]/variant/route");
let mixedRoute: typeof import("@/app/api/v4/mixed-set/route");

const LINEAR = "IGCSE-0580-E2.5";
const QUAD = "IB-AA-SL-2.4";
const SIMUL = "IGCSE-0580-E2.7";
const LOG = "IB-AA-SL-2.9";
const CAPM = "fin_capm_expected_return";
const WACC = "fin_wacc";
const DDM = "fin_ddm_cost_of_equity";

function viewer(id: string): Viewer {
  return { id, email: `${id}@example.invalid`, name: "Learner", memberships: [] } as unknown as Viewer;
}

function post(p: string, body: unknown): Request {
  return new Request(`http://localhost${p}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function get(p: string): Request {
  return new Request(`http://localhost${p}`, { method: "GET" });
}

async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`rev-${tag}-${Date.now()}-${Math.random()}@example.invalid`}, ${tag}) returning id`;
  return u.id;
}

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
  sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });
  await ensureAlgojuaIpTemplatesSeeded(true);
  hintRoute = await import("@/app/api/v4/coaching/hint/route");
  gradeRoute = await import("@/app/api/v4/grade/route");
  attemptsRoute = await import("@/app/api/v4/attempts/route");
  variantRoute = await import("@/app/api/v4/templates/[id]/variant/route");
  mixedRoute = await import("@/app/api/v4/mixed-set/route");
}, 120_000);

afterAll(async () => {
  await sql?.end();
  try {
    await (await import("@/lib/db")).closeDb();
  } catch {
    /* ignore */
  }
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.end();
});

describe("Fix 1: step localization never leaks true solution values", () => {
  it("submitting x = 0 leaks no solution in response JSON, LLM prompt, or UI text", async () => {
    const u = await makeUser("noleak");
    authState.user = viewer(u);
    capturedPrompts.length = 0;
    const seed = 7;
    const v = await generateVariant(LINEAR, seed);
    const trueSolution = v.canonicalExpr.trim();
    // Ensure true solution is non-zero and distinct from "0"
    expect(trueSolution).not.toBe("0");
    // Record a wrong attempt first
    await attemptsRoute.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: "0" }), undefined as never);
    const res = await json(await hintRoute.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR,
      seed,
      originalEq: "3*x + 7 = 40",
      intermediateSteps: ["x = 0"],
    }), undefined as never));
    expect(res.status).toBe(200);
    const loc = res.body.errorLocalization;
    expect(loc.status).toBe("error_localized");
    expect(loc.error_category).toBe("operation_not_equivalent");
    expect(loc.first_error_index).toBe(0);
    // True solution of 3*x + 7 = 40 is 11; it must NEVER appear in response, hint, or LLM prompt
    const stripped = { ...loc, originalEq: undefined, previous_step: undefined, studentSteps: undefined };
    expect(JSON.stringify(stripped)).not.toMatch(/\b11\b|\{11\}/);
    expect(String(res.body.hint)).not.toMatch(/\b11\b|\{11\}/);
    expect(capturedPrompts.length).toBeGreaterThan(0);
    const promptSent = capturedPrompts[capturedPrompts.length - 1];
    expect(promptSent.userPrompt).not.toMatch(/solution set|not the solution|\{11\}|\b11\b/);
    expect(promptSent.systemPrompt).not.toMatch(/\b11\b|\{11\}/);
  });
});

describe("Fix 2: server-derived help prevents cold-solo bypass", () => {
  it("hint -> correct grade on same seed gives solved_solo = false in POST /api/v4/grade", async () => {
    const u = await makeUser("hintbypass");
    authState.user = viewer(u);
    const seed = 31;
    const v = await generateVariant(LINEAR, seed);
    await gradeRoute.POST(post("/api/v4/grade", { templateId: LINEAR, seed, submittedLatex: "99999", flow: "practice" }), undefined as never);
    const h = await json(await hintRoute.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, quickNudge: true }), undefined as never));
    expect(h.status).toBe(200);
    const g = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LINEAR, seed, submittedLatex: v.answerLatex, flow: "practice",
    }), undefined as never));
    expect(g.status).toBe(200);
    expect(g.body.isCorrect).toBe(true);
    expect(g.body.solvedSolo).toBe(false);
    expect(g.body.intervention).toBe("hint");
    const [row] = await sql<{ solved_solo: boolean; hint_shown: boolean; intervention: string }[]>`select solved_solo, hint_shown, intervention from attempt_submissions where id = ${g.body.submissionId}`;
    expect(row).toEqual({ solved_solo: false, hint_shown: true, intervention: "hint" });
  });

  it("walkthrough -> new seed -> correct within 30 min does NOT count as cold (grade & attempts)", async () => {
    const u = await makeUser("wtbypass");
    authState.user = viewer(u);
    const w = await json(await variantRoute.GET(
      get(`/api/v4/templates/${LINEAR}/variant?seed=50&walkthrough=1`),
      { params: Promise.resolve({ id: LINEAR }) } as never,
    ));
    expect(w.status).toBe(200);
    // Submit correct on a brand-new seed WITHOUT sending interventionToken
    const v2 = await generateVariant(LINEAR, 51);
    const g = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LINEAR, seed: 51, submittedLatex: v2.answerLatex, flow: "practice",
    }), undefined as never));
    expect(g.body.isCorrect).toBe(true);
    expect(g.body.solvedSolo).toBe(false);
    expect(g.body.intervention).toBe("walkthrough");
    const coldHistory = await loadColdHistory(u, LINEAR);
    expect(coldHistory).toHaveLength(0);

    // Same check via POST /api/v4/attempts on another new seed without interventionToken
    const v3 = await generateVariant(LINEAR, 52);
    const a = await json(await attemptsRoute.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: 52, submittedLatex: v3.answerLatex,
    }), undefined as never));
    expect(a.body.isCorrect).toBe(true);
    expect(a.body.solvedSolo).toBe(false);
    expect(a.body.intervention).toBe("walkthrough");
    expect(await loadColdHistory(u, LINEAR)).toHaveLength(0);
  });
});

describe("Fix 3: method-neutral mixed-set prompts never leak method or confusable keywords", () => {
  const CLUSTER_FORBIDDEN: Record<string, RegExp[]> = {
    equation_types: [
      /\blinear\b/i, /\bsimultaneous\b/i, /\bquadratic\b/i, /\bdiscriminant\b/i,
      /\bvertex\b/i, /\bturning point\b/i, /b\^2/i, /4ac/i, /\blogarithm/i, /\bexponential\b/i,
    ],
    tvm_discounting: [
      /compound interest/i, /\bnpv\b/i, /net present value/i, /\bannuity\b/i,
      /\birr\b/i, /internal rate of return/i, /\bbond\b/i, /\bcoupon\b/i, /\byield\b/i, /face value/i,
    ],
    ratios_returns: [
      /current yield/i, /holding[- ]period return/i, /\bhpr\b/i, /current ratio/i,
      /quick ratio/i, /acid[- ]test/i, /inventory turnover/i, /days in inventory/i, /\bratio\b/i, /\byield\b/i,
    ],
    cost_of_capital: [
      /\bwacc\b/i, /weighted average cost of capital/i, /\bcapm\b/i, /capital asset pricing/i,
      /dividend growth/i, /\bgordon\b/i, /\bddm\b/i, /dividend discount/i,
    ],
  };

  it("scans all 16 clustered templates across 20 seeds each for zero keyword leakage and clean spacing", async () => {
    const templates = (await listEngineTemplates()).filter((t) => t.confusableCluster);
    expect(templates).toHaveLength(16);
    for (const t of templates) {
      const patterns = CLUSTER_FORBIDDEN[t.confusableCluster!] ?? [];
      expect(patterns.length).toBeGreaterThan(0);
      for (let seed = 1; seed <= 20; seed++) {
        const v = await generateVariant(t.templateKey, seed);
        const stem = v.mixedPromptLatex || v.mixedPrompt || "";
        expect(stem.length, `${t.templateKey}#${seed}`).toBeGreaterThan(10);
        for (const re of patterns) {
          expect(stem, `${t.templateKey}#${seed} matched ${re}: ${stem}`).not.toMatch(re);
        }
        // Ensure no glued words around math spans
        expect(v.mixedPrompt ?? "", `${t.templateKey}#${seed}`).not.toMatch(/xthat|Forf\(/);
      }
    }
  }, 30_000);
});

describe("Fix 4 & Fix 5: mixed-set unlock requires correct cold solos & cost_of_capital has 3 families", () => {
  it("every cluster has at least REQUIRED_FAMILIES (3) distinct method families and DDM works", async () => {
    const templates = await listEngineTemplates();
    const v = validateTemplateMetadata(templates);
    expect(v.ok).toBe(true);
    for (const [cluster, info] of Object.entries(v.clusters)) {
      expect(info.methodFamilies.length, cluster).toBeGreaterThanOrEqual(REQUIRED_FAMILIES);
    }
    for (let s = 0; s < 5; s++) {
      const ddm = await generateVariant(DDM, s);
      const gr = await gradeWithSympy(ddm.answerLatex, ddm.canonicalExpr, ddm.tolerance, ddm.answerKind);
      expect(gr.isCorrect, `DDM seed ${s}`).toBe(true);
    }
  });

  it("a learner with only wrong cold attempts cannot unlock a mixed cluster", async () => {
    const u = await makeUser("wrongcold");
    authState.user = viewer(u);
    for (const tpl of [LINEAR, QUAD, SIMUL]) {
      await sql`insert into mastery_records (user_id, syllabus_code, state) values (${u}, ${tpl}, 'practiced_with_help')`;
      await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, solved_solo, hint_shown, isomorphic_shown, walkthrough_viewed, intervention, flow)
        values (${u}, ${tpl}, 1, 1, '9999', false, false, false, false, false, 'none', 'practice')`;
    }
    const status = await json(await mixedRoute.GET(get("/api/v4/mixed-set"), undefined as never));
    const eq = status.body.clusters.find((c: { cluster: string }) => c.cluster === "equation_types");
    expect(eq).toMatchObject({ unlocked: false, qualifiedFamiliesCount: 0 });
    const item = await json(await mixedRoute.GET(get("/api/v4/mixed-set?cluster=equation_types"), undefined as never));
    expect(item.status).toBe(403);

    // Unlock cost_of_capital with 3 correct cold solos (CAPM, WACC, DDM)
    for (const tpl of [CAPM, WACC, DDM]) {
      await sql`insert into mastery_records (user_id, syllabus_code, state) values (${u}, ${tpl}, 'practiced_with_help')`;
      await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, solved_solo, hint_shown, isomorphic_shown, walkthrough_viewed, intervention, flow)
        values (${u}, ${tpl}, 2, 1, '10', true, true, false, false, false, 'none', 'practice')`;
    }
    const cocItem = await json(await mixedRoute.GET(get("/api/v4/mixed-set?cluster=cost_of_capital"), undefined as never));
    expect(cocItem.status).toBe(200);
    expect(typeof (cocItem.body.item?.itemToken ?? cocItem.body.itemToken)).toBe("string");
  });
});

describe("Fix 6: forged flows are rejected and write nothing to the DB", () => {
  it("rejects forged mixed_gate, micro_repair, and daily_cold in /api/v4/attempts and /api/v4/grade", async () => {
    const u = await makeUser("forgedflow");
    authState.user = viewer(u);
    for (const flow of ["mixed_gate", "micro_repair", "daily_cold"] as const) {
      const r = await json(await attemptsRoute.POST(post("/api/v4/attempts", {
        templateId: LINEAR, seed: 9, submittedLatex: "1", flow,
      }), undefined as never));
      expect([400, 403]).toContain(r.status);
    }
    const gDaily = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LINEAR, seed: 9, submittedLatex: "1", flow: "daily_cold",
    }), undefined as never));
    expect([400, 403]).toContain(gDaily.status);

    const gRepair = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LINEAR, seed: 9, submittedLatex: "1", flow: "micro_repair", tuneupToken: "bad.token",
    }), undefined as never));
    expect([400, 403]).toContain(gRepair.status);

    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from attempt_submissions where user_id = ${u}`;
    expect(n).toBe(0);

    // Valid dailyColdToken issued by /api/v4/daily-cold succeeds
    const tok = issueDailyColdToken({ userId: u, templateId: LINEAR, seed: 9 });
    const okDaily = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LINEAR, seed: 9, submittedLatex: "1", flow: "daily_cold", dailyColdToken: tok,
    }), undefined as never));
    expect(okDaily.status).toBe(200);
    expect(okDaily.body.flow).toBe("daily_cold");
  });
});

describe("Fix 7: localize_first_error math edge cases", () => {
  it("accepts valid squaring and flags extraneous_roots_introduced", async () => {
    const r = await localizeStepError({ originalEq: "sqrt(x+2) = x", studentSteps: ["x + 2 = x^2"] });
    expect(r.status).toBe("all_equivalent");
    expect(r.all_steps_equivalent).toBe(true);
    expect(r.extraneous_roots_introduced).toBe(true);
    expect(r.error_category).toBe("extraneous_roots_introduced");
  });

  it("accepts a valid quadratic branch (x^2 = 4 -> x = 2) and rejects an invalid value", async () => {
    const ok = await localizeStepError({ originalEq: "x^2 = 4", studentSteps: ["x = 2"] });
    expect(ok.status).toBe("all_equivalent");
    expect(ok.branch_selected).toBe(true);
    const bad = await localizeStepError({ originalEq: "x^2 = 4", studentSteps: ["x = 3"] });
    expect(bad.status).toBe("error_localized");
  });

  it("accepts finance answers rounded to 2 decimal places", async () => {
    const ok = await localizeStepError({ originalEq: "1000 * 1.05^3", studentSteps: ["1157.63"] });
    expect(ok.status).toBe("all_equivalent");
    const bad = await localizeStepError({ originalEq: "1000 * 1.05^3", studentSteps: ["1157.50"] });
    expect(bad.status).toBe("error_localized");
  });

  it("aligns originalEq and step length limits at MAX_LOCALIZATION_STEP_CHARS (300)", async () => {
    expect(MAX_LOCALIZATION_STEP_CHARS).toBe(300);
    const eq250 = "x + " + Array(25).fill("0.000000").join(" + ") + " = 5";
    expect(eq250.length).toBeGreaterThan(200);
    expect(eq250.length).toBeLessThanOrEqual(300);
    const ok = await localizeStepError({ originalEq: eq250, studentSteps: ["x = 5"] });
    expect(ok.status).toBe("all_equivalent");
    const tooLong = await localizeStepError({ originalEq: "x".repeat(301), studentSteps: ["x = 5"] });
    expect(tooLong.status).toBe("invalid_input");
  });
});

describe("Fix 8: FSRS retention does not promote on failed daily_cold & maps hinted solves to Hard", () => {
  it("maps failed -> Again, hinted correct -> Hard, cold correct -> Good", () => {
    expect(fsrsRatingForAttempt({ correct: false, helped: false })).toBe(Rating.Again);
    expect(fsrsRatingForAttempt({ correct: false, helped: true })).toBe(Rating.Again);
    expect(fsrsRatingForAttempt({ correct: true, helped: true })).toBe(Rating.Hard);
    expect(fsrsRatingForAttempt({ correct: true, helped: false })).toBe(Rating.Good);
    const coldMem = replayColdHistory([{ at: new Date("2026-12-01T00:00:00Z"), correct: true, helped: false }]);
    const hintedMem = replayColdHistory([{ at: new Date("2026-12-01T00:00:00Z"), correct: true, helped: true }]);
    expect(hintedMem.stability).toBeLessThan(coldMem.stability);
  });

  it("keeps unseen topic at not_started after failed daily_cold, promotes only on correct", async () => {
    const u = await makeUser("fsrsnopromote");
    authState.user = viewer(u);
    const tok = issueDailyColdToken({ userId: u, templateId: LOG, seed: 4 });
    const failRes = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LOG, seed: 4, submittedLatex: "99999", flow: "daily_cold", dailyColdToken: tok,
    }), undefined as never));
    expect(failRes.status).toBe(200);
    expect(failRes.body.isCorrect).toBe(false);
    const [m1] = await sql<{ state: string }[]>`select state from mastery_records where user_id = ${u} and syllabus_code = ${LOG}`;
    expect(m1.state).toBe("not_started");

    // Now pass a daily_cold attempt on the same topic -> promotes to practiced_with_help
    const v = await generateVariant(LOG, 5);
    const tok2 = issueDailyColdToken({ userId: u, templateId: LOG, seed: 5 });
    const passRes = await json(await gradeRoute.POST(post("/api/v4/grade", {
      templateId: LOG, seed: 5, submittedLatex: v.answerLatex, flow: "daily_cold", dailyColdToken: tok2,
    }), undefined as never));
    expect(passRes.body.isCorrect).toBe(true);
    const [m2] = await sql<{ state: string }[]>`select state from mastery_records where user_id = ${u} and syllabus_code = ${LOG}`;
    expect(m2.state).toBe("practiced_with_help");
    // Also verify direct rescheduleRecheckAfterColdAttempt with isCorrect: false on an unseen topic
    const rDirect = await rescheduleRecheckAfterColdAttempt(u, QUAD, new Date(), { isCorrect: false });
    expect(rDirect).not.toBeNull();
    const [m3] = await sql<{ state: string }[]>`select state from mastery_records where user_id = ${u} and syllabus_code = ${QUAD}`;
    expect(m3.state).toBe("not_started");
  });
});

describe("Fix 9: transfer-eval treats 0 delayed checks as missing (null), not 0%", () => {
  it("ranks a new candidate with 0 delayed checks using fresh transfer only without a 40% penalty", () => {
    const candidates = [
      { id: "new-strong", slot: "reasoning" as const, costPerInterventionUsd: 0.01 },
      { id: "old-weaker", slot: "reasoning" as const, costPerInterventionUsd: 0.01 },
    ];
    const rows = [
      { candidateId: "new-strong", topic: "Algebra", solvedFreshSolo: true, delayedRechecks: [] },
      { candidateId: "new-strong", topic: "Algebra", solvedFreshSolo: true, delayedRechecks: [] },
      { candidateId: "old-weaker", topic: "Algebra", solvedFreshSolo: true, delayedRechecks: [{ daysAfter: 7, passed: true, cold: true }] },
      { candidateId: "old-weaker", topic: "Algebra", solvedFreshSolo: false, delayedRechecks: [] },
    ];
    const scored = scoreTransferCandidates(candidates, rows);
    const newCand = scored.find((c) => c.candidateId === "new-strong")!;
    expect(newCand.delayedRetentionChecks).toBe(0);
    expect(newCand.delayedRetentionRate).toBeNull();
    expect(newCand.delayedRetentionMissing).toBe(true);
    expect(newCand.compositeTransferScore).toBe(1);
    expect(scored[0].candidateId).toBe("new-strong");
  });
});

describe("Fix 10: audited prerequisite links", () => {
  it("fixes ECON-MIC-1.5, keeps bond_price -> PV/annuity and current_yield -> bond_price, and passes validation", async () => {
    const templates = await listEngineTemplates();
    const byKey = new Map(templates.map((t) => [t.templateKey, t]));
    expect(byKey.get("ECON-MIC-1.5")?.prerequisiteIds).toEqual(["IGCSE-0580-E3.2", "ECON-MIC-1.2"]);
    expect(byKey.get("ECON-MIC-1.5")?.prerequisiteIds).not.toContain("IB-AA-SL-5.3");
    expect(byKey.get("fin_bond_price")?.prerequisiteIds).toEqual(["ACC-FIN-2.1", "fin_pv_fv_annuity"]);
    expect(byKey.get("fin_current_yield")?.prerequisiteIds).toEqual(["fin_bond_price"]);
    expect(byKey.get("fin_wacc")?.prerequisiteIds).toEqual(["fin_capm_expected_return", "fin_ddm_cost_of_equity"]);
    expect(byKey.get("fin_ddm_cost_of_equity")?.prerequisiteIds).toEqual(["fin_holding_period_return"]);
    expect(validateTemplateMetadata(templates).ok).toBe(true);
  });
});
