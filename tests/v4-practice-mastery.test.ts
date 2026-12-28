import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import { generateVariant } from "@/lib/v4/sympy";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v4_practice_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;

const authState = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth", async (orig) => {
  const actual = await orig<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => {
      if (!authState.user) throw new Error("no user");
      return authState.user;
    },
  };
});

const modelCalls = vi.hoisted(() => ({ calls: [] as { slot: string }[] }));
vi.mock("@/lib/v4/model-router", async (orig) => {
  const actual = await orig<typeof import("@/lib/v4/model-router")>();
  return {
    ...actual,
    callModelSlot: async (input: { slot: string }) => {
      modelCalls.calls.push({ slot: input.slot });
      const text =
        input.slot === "spotcheck"
          ? "sign_error"
          : "Which operation undoes the step you took first, and why does it keep both sides equal?";
      return {
        text,
        slot: input.slot,
        model: `mock-${input.slot}`,
        requestedModel: `mock-${input.slot}`,
        source: "default",
        latencyMs: 1,
        promptTokens: 1,
        completionTokens: 1,
        slotVersionRecord: { [input.slot]: `mock-${input.slot}` },
      };
    },
  };
});

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;

let attempts: typeof import("@/app/api/v4/attempts/route");
let hint: typeof import("@/app/api/v4/coaching/hint/route");
let spots: typeof import("@/app/api/v4/spot-checks/route");
let mastery: typeof import("@/app/api/v4/mastery/route");
let uploads: typeof import("@/app/api/v4/uploads/route");
let proctored: typeof import("@/app/api/v4/proctored/route");
let brief: typeof import("@/app/api/v4/proctored/impact-brief/route");
let variantRoute: typeof import("@/app/api/v4/templates/[id]/variant/route");

let institutionId: string;
let teacher: string;
let student: string;
let student2: string;
let outsider: string;

function viewer(id: string, role?: string): Viewer {
  return {
    id,
    needsGuardianConsent: false,
    guardianConsentAt: null,
    activeInstitutionId: institutionId,
    memberships: role
      ? [{ id: "m", institutionId, institutionName: "Test School", institutionKind: "school", institutionStatus: "active", institutionLicensed: true, role, status: "active", accessSource: "x", createdAt: "" }]
      : [],
  } as unknown as Viewer;
}
const asStudent = () => (authState.user = viewer(student, "student"));
const asTeacher = () => (authState.user = viewer(teacher, "teacher"));

function post(url: string, body: unknown): Request {
  return new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
function get(url: string): Request {
  return new Request(`http://localhost${url}`);
}
async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`v4p-${tag}-${Date.now()}-${Math.random()}@example.invalid`}, ${tag}) returning id`;
  return u.id;
}

const LINEAR = "IGCSE-0580-E2.5";

async function answerFor(key: string, seed: number): Promise<string> {
  return (await generateVariant(key, seed)).answerLatex;
}
async function wrongFor(key: string, seed: number): Promise<string> {
  const v = await generateVariant(key, seed);
  const n = Number(v.canonicalExpr);
  return Number.isFinite(n) ? String(n + 12345) : "987654321";
}

async function masteryOf(userId: string, code: string) {
  const [m] = await sql<{ state: string; help_used_count: number; solo_verified_at: Date | null; recheck_due_at: Date | null; guided_concept_only: boolean }[]>`
    select state, help_used_count, solo_verified_at, recheck_due_at, guided_concept_only from mastery_records
    where user_id = ${userId} and syllabus_code = ${code}`;
  return m;
}

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
  sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });

  [institutionId] = (await sql<{ id: string }[]>`insert into institutions (name, kind, slug) values ('Practice School', 'school', ${`practice-${Date.now()}`}) returning id`).map((r) => r.id);
  teacher = await makeUser("teacher");
  student = await makeUser("student");
  student2 = await makeUser("student2");
  outsider = await makeUser("outsider");
  const [s2email] = await sql<{ email: string }[]>`select email from users where id = ${student2}`;
  void s2email;
  for (const [u, role] of [[teacher, "teacher"], [student, "student"], [student2, "student"]] as const) {
    await sql`insert into memberships (institution_id, user_id, role, status, access_source) values (${institutionId}, ${u}, ${role}, 'active', 'invitation')`;
  }

  attempts = await import("@/app/api/v4/attempts/route");
  hint = await import("@/app/api/v4/coaching/hint/route");
  spots = await import("@/app/api/v4/spot-checks/route");
  mastery = await import("@/app/api/v4/mastery/route");
  uploads = await import("@/app/api/v4/uploads/route");
  proctored = await import("@/app/api/v4/proctored/route");
  brief = await import("@/app/api/v4/proctored/impact-brief/route");
  variantRoute = await import("@/app/api/v4/templates/[id]/variant/route");
}, 180_000);

afterAll(async () => {
  await sql?.end();
  try {
    await (await import("@/lib/db")).db().end();
  } catch {
    /* pool may not have been opened */
  }
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.end();
});

describe("practice attempts & mastery", () => {
  it("records a wrong attempt and never grants verified_solo for correct unproctored home practice", async () => {
    asStudent();
    const seed = 11;
    const wrong = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await wrongFor(LINEAR, seed) }), undefined as never));
    expect(wrong.status).toBe(200);
    expect(wrong.body.isCorrect).toBe(false);
    expect(wrong.body.attemptNumber).toBe(1);
    expect((await masteryOf(student, LINEAR)).state).toBe("practiced_with_help");

    const ok = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await answerFor(LINEAR, seed) }), undefined as never));
    expect(ok.body.isCorrect).toBe(true);
    expect(ok.body.attemptNumber).toBe(2);
    expect(ok.body.solvedSolo).toBe(true);
    expect(ok.body.masteryState).not.toBe("verified_solo");
    const m = await masteryOf(student, LINEAR);
    expect(m.state).toBe("practiced_with_help");
    expect(m.solo_verified_at).toBeNull();
  });

  it("GET /api/v4/mastery reports states and hides guided concepts from mastery", async () => {
    asStudent();
    const r = await json(await mastery.GET(get("/api/v4/mastery"), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.records.find((x: { syllabusCode: string }) => x.syllabusCode === LINEAR).state).toBe("practiced_with_help");
    expect(r.body.note).toMatch(/proctored/i);
  });

  it("refuses dropout alerts to non-staff and returns them to staff", async () => {
    asStudent();
    const denied = await mastery.GET(get(`/api/v4/mastery?institutionId=${institutionId}`), undefined as never);
    expect(denied.status).toBe(403);
    await sql`update mastery_records set last_active_at = now() - interval '12 days' where user_id = ${student}`;
    asTeacher();
    const r = await json(await mastery.GET(get(`/api/v4/mastery?institutionId=${institutionId}`), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.dropoutAlerts.some((d: { userId: string }) => d.userId === student)).toBe(true);
    await sql`update mastery_records set last_active_at = now() where user_id = ${student}`;
  });
});

describe("anti-gaming gate & 2-step coaching loop", () => {
  const seed = 21;

  it("requires the method tag and a >=10-word why before the hint", async () => {
    asStudent();
    await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await wrongFor(LINEAR, seed) }), undefined as never);
    const noTag = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, whyExplanation: "I moved the number across and changed the sign because that keeps it balanced" }), undefined as never));
    expect(noTag.status).toBe(422);
    expect(noTag.body.action).toBe("require_why_gate");
    const short = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, methodTag: "inverse_operations", whyExplanation: "because it works" }), undefined as never));
    expect(short.status).toBe(422);
  });

  it("gives one sanitized Socratic hint via MODEL_REASONING and logs the slot", async () => {
    asStudent();
    modelCalls.calls.length = 0;
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed, methodTag: "inverse_operations",
      whyExplanation: "I subtracted the constant from both sides because doing the same to both sides keeps the equation balanced",
    }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.action).toBe("give_socratic_hint");
    expect(r.body.hint.split(/\s+/).length).toBeLessThan(70);
    const answer = await answerFor(LINEAR, seed);
    if (answer.length > 1) expect(r.body.hint).not.toContain(answer);
    expect(modelCalls.calls.map((c) => c.slot)).toContain("reasoning");
    const [row] = await sql<{ intervention: string; hint_shown: boolean; model_slot_versions: Record<string, string> }[]>`
      select intervention, hint_shown, model_slot_versions from attempt_submissions
      where user_id = ${student} and template_id = ${LINEAR} and seed = ${seed} order by created_at desc limit 1`;
    expect(row.intervention).toBe("hint");
    expect(row.hint_shown).toBe(true);
    expect(row.model_slot_versions.reasoning).toBe("mock-reasoning");
    expect((await masteryOf(student, LINEAR)).help_used_count).toBeGreaterThan(0);
  });

  it("locks 'I'm stuck' before 45 s and returns the isomorphic worked example after", async () => {
    asStudent();
    const locked = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, stuck: true, thinkSeconds: 20 }), undefined as never));
    expect(locked.status).toBe(409);
    expect(locked.body.action).toBe("think_timer_locked");
    // The 45 s timer is now measured on the server: age the first attempt on this problem past 45 s.
    // (A client-reported thinkSeconds of 50 is ignored.)
    await sql`update attempt_submissions set created_at = created_at - interval '60 seconds'
      where user_id = ${student} and template_id = ${LINEAR} and seed = ${seed}`;
    const ok = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, stuck: true, thinkSeconds: 50 }), undefined as never));
    expect(ok.status).toBe(200);
    expect(ok.body.action).toBe("show_isomorphic_then_fresh_variant");
    expect(ok.body.workedExample.steps.length).toBeGreaterThan(0);
    expect(ok.body.freshSeed).not.toBe(seed);
  });

  it("after attempt 2 wrong, returns the worked example; the fresh-seed solo attempt is logged in solo_outcomes", async () => {
    asStudent();
    await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await wrongFor(LINEAR, seed) }), undefined as never);
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed }), undefined as never));
    expect(r.body.action).toBe("show_isomorphic_then_fresh_variant");
    const fresh = r.body.freshSeed as number;
    const solo = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: fresh, submittedLatex: await answerFor(LINEAR, fresh) }), undefined as never));
    expect(solo.body.isCorrect).toBe(true);
    expect(solo.body.soloOutcome?.solvedFreshSolo).toBe(true);
    expect(solo.body.masteryState).toBe("practiced_with_help");
    const rows = await sql<{ solved_fresh_solo: boolean; proctored: boolean }[]>`select solved_fresh_solo, proctored from solo_outcomes where user_id = ${student}`;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.proctored === false)).toBe(true);
  });

  it("enforces the 240 tutor-turn term cap", async () => {
    const capped = await makeUser("capped");
    authState.user = viewer(capped, "student");
    const s = 31;
    await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: s, submittedLatex: await wrongFor(LINEAR, s) }), undefined as never);
    await sql`insert into v4_term_usage (user_id, term_key, tutor_turns) values (${capped}, ${hint.termKey()}, 240)`;
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed: s, methodTag: "inverse_operations",
      whyExplanation: "I subtracted the constant from both sides because doing the same to both sides keeps the equation balanced",
    }), undefined as never));
    expect(r.status).toBe(429);
    expect(r.body.action).toBe("term_cap_reached");
  });
});

describe("novice walkthrough (Learn-Then-Prove)", () => {
  it("serves <=3 concept lines without answer keys, grades the completion, and logs the walkthrough outcome", async () => {
    const novice = await makeUser("novice");
    authState.user = viewer(novice, "student");
    const seed = 41;
    const w = await json(await variantRoute.GET(get(`/api/v4/templates/${LINEAR}/variant?seed=${seed}&walkthrough=1`), { params: Promise.resolve({ id: LINEAR }) } as never));
    expect(w.status).toBe(200);
    expect(w.body.walkthrough.conceptLines.length).toBeLessThanOrEqual(3);
    expect(w.body.walkthrough.workedExample.steps.length).toBeGreaterThan(0);
    expect(JSON.stringify(w.body)).not.toContain("completionAnswerExpr");
    expect(w.body.variant.canonicalExpr).toBeUndefined();

    const v = await generateVariant(LINEAR, seed);
    const done = await json(await variantRoute.POST(
      post(`/api/v4/templates/${LINEAR}/variant`, { seed, submittedLatex: v.walkthrough.completionAnswerLatex, gradeCompletion: true }),
      { params: Promise.resolve({ id: LINEAR }) } as never,
    ));
    expect(done.body.isCorrect).toBe(true);
    expect(done.body.completion).toBe(true);

    // Straight into a fresh-seed solo attempt.
    const fresh = seed + 1000;
    // walkthroughViewed is client-reported and ignored; the server-issued interventionToken proves the walkthrough.
    const interventionToken = (done.body.interventionToken ?? w.body.interventionToken) as string;
    expect(typeof interventionToken).toBe("string");
    const solo = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: fresh, submittedLatex: await answerFor(LINEAR, fresh), walkthroughViewed: true, interventionToken,
    }), undefined as never));
    expect(solo.body.intervention).toBe("walkthrough");
    expect(solo.body.solvedSolo).toBe(false);
    expect(solo.body.masteryState).toBe("practiced_with_help");
    const [a] = await sql<{ walkthrough_viewed: boolean }[]>`select walkthrough_viewed from attempt_submissions where id = ${solo.body.submissionId}`;
    expect(a.walkthrough_viewed).toBe(true);
    const outcomes = await sql<{ solved_fresh_solo: boolean }[]>`select solved_fresh_solo from solo_outcomes where user_id = ${novice}`;
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].solved_fresh_solo).toBe(true);
  });
});

describe("spot checks", () => {
  it("triggers on a fast correct solve, stores the edited transcript, flags a misconception, never changes the grade", async () => {
    const u = await makeUser("spot");
    authState.user = viewer(u, "student");
    const seed = 51;
    const r = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await answerFor(LINEAR, seed), durationMs: 3000 }), undefined as never));
    expect(r.body.isCorrect).toBe(true);
    expect(r.body.spotCheck?.reason).toBe("fast_solve");
    const id = r.body.spotCheck.id as string;

    const short = await spots.POST(post("/api/v4/spot-checks", { spotCheckId: id, responseMode: "typed", typedExplanation: "I solved it" }), undefined as never);
    expect(short.status).toBe(400);

    modelCalls.calls.length = 0;
    const sub = await json(await spots.POST(post("/api/v4/spot-checks", {
      spotCheckId: id, responseMode: "voice", durationSeconds: 50,
      rawTranscript: "i subtracted four from both sides then divided by too",
      editedTranscript: "I subtracted four from both sides and then divided both sides by two to isolate x",
    }), undefined as never));
    expect(sub.status).toBe(200);
    expect(sub.body.misconceptionTag).toBe("sign_error");
    expect(sub.body.gradeUnchanged).toBe(true);
    expect(modelCalls.calls.map((c) => c.slot)).toEqual(["spotcheck"]);
    const [row] = await sql<{ raw_transcript: string; edited_transcript: string; status: string }[]>`select raw_transcript, edited_transcript, status from spot_checks where id = ${id}`;
    expect(row.edited_transcript).toMatch(/divided both sides by two/);
    expect(row.raw_transcript).toMatch(/divided by too/);
    expect(row.status).toBe("submitted");
    const [a] = await sql<{ is_correct: boolean }[]>`select is_correct from attempt_submissions where id = ${r.body.submissionId}`;
    expect(a.is_correct).toBe(true);
  });

  it("enforces the 10 voice-note term cap", async () => {
    const u = await makeUser("voice");
    authState.user = viewer(u, "student");
    const seed = 52;
    const r = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await answerFor(LINEAR, seed), durationMs: 2000 }), undefined as never));
    await sql`insert into v4_term_usage (user_id, term_key, voice_notes) values (${u}, ${spots.termKey()}, 10)`;
    const sub = await spots.POST(post("/api/v4/spot-checks", {
      spotCheckId: r.body.spotCheck.id, responseMode: "voice", durationSeconds: 50,
      rawTranscript: "I subtracted four from both sides and then divided by two",
    }), undefined as never);
    expect(sub.status).toBe(429);
  });

  it("gives lecturers a misconception digest and refuses students", async () => {
    authState.user = viewer(student, "student");
    expect((await spots.GET(get(`/api/v4/spot-checks?digest=1&institutionId=${institutionId}`), undefined as never)).status).toBe(403);
    asTeacher();
    const d = await json(await spots.GET(get(`/api/v4/spot-checks?digest=1&institutionId=${institutionId}`), undefined as never));
    expect(d.status).toBe(200);
    expect(Array.isArray(d.body.misconceptions)).toBe(true);
    expect(d.body.note).toMatch(/never change/i);
  });

  it("triggers on roughly 1 in 4 correct answers", async () => {
    const { shouldTriggerSpotCheck } = await import("@/lib/v4/coaching");
    let n = 0;
    for (let i = 0; i < 1000; i++) if (shouldTriggerSpotCheck({ isCorrect: true, durationMs: 60_000, rngValue: i / 1000 }).trigger) n++;
    expect(n).toBe(250);
    expect(shouldTriggerSpotCheck({ isCorrect: false, durationMs: 1000, rngValue: 0 }).trigger).toBe(false);
  });
});

describe("solo upload routing", () => {
  it("routes matched topics to the Verified Quant Track and unmatched to private Guided Concept Mode", async () => {
    const u = await makeUser("uploader");
    authState.user = viewer(u);
    const r = await json(await uploads.POST(post("/api/v4/uploads", { text: "Compound interest\nBond pricing\nPhotosynthesis in plants\nCurrent ratio" }), undefined as never));
    expect(r.status).toBe(200);
    const byTopic = Object.fromEntries(r.body.topics.map((t: { topic: string }) => [t.topic, t]));
    expect(byTopic["Compound interest"].mode).toBe("verified_quant_track");
    expect(byTopic["Compound interest"].templateId).toBe("ACC-FIN-2.1");
    expect(byTopic["Compound interest"].practiceUrl).toContain("/app/practice?template=");
    expect(byTopic["Bond pricing"].templateId).toBe("fin_bond_price");
    expect(byTopic["Current ratio"].templateId).toBe("acc_current_quick_ratios");
    expect(byTopic["Photosynthesis in plants"].mode).toBe("guided_concept_mode");
    expect(byTopic["Photosynthesis in plants"].graded).toBe(false);

    const personal = await sql<{ id: string; owner_user_id: string; tier: string }[]>`select id, owner_user_id, tier from problem_templates where tier = 'personal_upload' and owner_user_id = ${u}`;
    expect(personal).toHaveLength(1);
    const guided = await sql<{ guided_concept_only: boolean; state: string }[]>`select guided_concept_only, state from mastery_records where user_id = ${u}`;
    expect(guided).toHaveLength(1);
    expect(guided[0].guided_concept_only).toBe(true);
    expect(guided[0].state).toBe("not_started");

    // Personal uploads are never graded.
    const graded = await attempts.POST(post("/api/v4/attempts", { templateId: personal[0].id, seed: 1, submittedLatex: "1" }), undefined as never);
    expect(graded.status).toBe(400);

    // Private: another learner cannot see it.
    authState.user = viewer(outsider);
    const other = await json(await uploads.GET(get("/api/v4/uploads"), undefined as never));
    expect(other.body.guidedConcepts).toHaveLength(0);
  });

  it("matches deterministically", async () => {
    const templates = [
      { id: "ACC-FIN-2.3", topic: "Investment appraisal", title: "Net present value of cash flows", methodTags: ["discount_cash_flows"], syllabusCode: "ACC-FIN-2.3" },
    ];
    expect(uploads.matchTopic("NPV of a project", templates)?.template.id).toBe("ACC-FIN-2.3");
    expect(uploads.matchTopic("History of Rwanda", templates)).toBeNull();
    expect(uploads.extractTopics("1. Limits\n- Limits\n• Bayes theorem")).toEqual(["Limits", "Bayes theorem"]);
  });
});

describe("proctored quizzes, CSV import & impact brief", () => {
  let paperQuiz: string;
  let labQuiz: string;

  it("lets staff create quizzes, refuses students", async () => {
    authState.user = viewer(student, "student");
    const denied = await proctored.POST(post("/api/v4/proctored", { action: "create", institutionId, title: "Nope", templateIds: [LINEAR] }), undefined as never);
    expect(denied.status).toBe(403);

    asTeacher();
    const paper = await json(await proctored.POST(post("/api/v4/proctored", { action: "create", institutionId, title: "Week 1 baseline", templateIds: [LINEAR, "ACC-FIN-2.1"], kind: "baseline", mode: "paper_csv" }), undefined as never));
    expect(paper.status).toBe(201);
    paperQuiz = paper.body.quizId;
    const lab = await json(await proctored.POST(post("/api/v4/proctored", { action: "create", institutionId, title: "Week 6 transfer", templateIds: [LINEAR], kind: "transfer", mode: "lab_ai_off", seed: 77 }), undefined as never));
    expect(lab.status).toBe(201);
    labQuiz = lab.body.quizId;
  });

  it("imports CSV paper scores and promotes only passing learners to verified_solo with a 14–21 day re-check", async () => {
    asTeacher();
    const [s1] = await sql<{ email: string }[]>`select email from users where id = ${student}`;
    const [s2] = await sql<{ email: string }[]>`select email from users where id = ${student2}`;
    const csv = `email,score,max_score\n${s1.email},9,10\n${s2.email},4,10\nunknown@example.invalid,10,10`;
    const r = await json(await proctored.POST(post("/api/v4/proctored", { action: "import_csv", quizId: paperQuiz, csv }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.imported).toHaveLength(2);
    expect(r.body.skipped).toEqual(["unknown@example.invalid"]);

    for (const code of [LINEAR, "ACC-FIN-2.1"]) {
      const m = await masteryOf(student, code);
      expect(m.state).toBe("verified_solo");
      expect(m.solo_verified_at).not.toBeNull();
      const days = (new Date(m.recheck_due_at!).getTime() - new Date(m.solo_verified_at!).getTime()) / 86_400_000;
      expect(days).toBeGreaterThanOrEqual(14);
      expect(days).toBeLessThanOrEqual(21);
    }
    expect((await masteryOf(student2, LINEAR))?.state ?? "not_started").not.toBe("verified_solo");
    const scores = await sql<{ source: string }[]>`select source from v4_quiz_scores where quiz_id = ${paperQuiz}`;
    expect(scores.every((s) => s.source === "csv")).toBe(true);
  });

  it("runs lab quizzes AI-off: help refused, pass promotes to verified_solo", async () => {
    authState.user = viewer(student2, "student");
    const help = await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed: 77, stuck: true, thinkSeconds: 90, quizId: labQuiz }), undefined as never);
    expect(help.status).toBe(403);
    const cheat = await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: 77, submittedLatex: "1", quizId: labQuiz, intervention: "hint" }), undefined as never);
    expect(cheat.status).toBe(403);

    const q = await json(await proctored.GET(get(`/api/v4/proctored?quizId=${labQuiz}`), undefined as never));
    expect(q.body.aiOff).toBe(true);
    expect(q.body.problems).toHaveLength(1);
    expect(q.body.problems[0].seed).toBe(77);
    expect(JSON.stringify(q.body)).not.toContain("canonicalExpr");

    const r = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: 77, submittedLatex: await answerFor(LINEAR, 77), quizId: labQuiz }), undefined as never));
    expect(r.body.isCorrect).toBe(true);
    expect(r.body.proctored).toBe(true);
    expect(r.body.spotCheck).toBeNull();
    expect(r.body.masteryState).toBe("verified_solo");
    expect((await masteryOf(student2, LINEAR)).state).toBe("verified_solo");
  });

  it("returns the Impact Brief to staff only, comparing baseline vs transfer", async () => {
    authState.user = viewer(student, "student");
    expect((await brief.GET(get(`/api/v4/proctored/impact-brief?institutionId=${institutionId}`), undefined as never)).status).toBe(403);
    asTeacher();
    const r = await json(await brief.GET(get(`/api/v4/proctored/impact-brief?institutionId=${institutionId}`), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.brief.baseline.learners).toBe(2);
    expect(r.body.brief.transfer.learners).toBe(1);
    expect(r.body.brief.baseline.avgPercent).toBeCloseTo(65, 0);
    expect(r.body.brief.transfer.avgPercent).toBeCloseTo(100, 0);
    expect(r.body.brief.changePoints).toBeCloseTo(35, 0);
    expect(r.body.brief.mastery.verifiedSolo).toBeGreaterThanOrEqual(2);
    const html = await brief.GET(get(`/api/v4/proctored/impact-brief?institutionId=${institutionId}&format=html`), undefined as never);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(await html.text()).toContain("Impact Brief");
  });
});

describe("guardrails", () => {
  it("has no exam-body branding or gamification copy in the new files", async () => {
    const fs = await import("node:fs");
    const files = [
      "src/app/api/v4/attempts/route.ts", "src/app/api/v4/coaching/hint/route.ts", "src/app/api/v4/spot-checks/route.ts",
      "src/app/api/v4/mastery/route.ts", "src/app/api/v4/uploads/route.ts", "src/app/api/v4/proctored/route.ts",
      "src/app/api/v4/proctored/impact-brief/route.ts", "src/components/v4/NoviceWalkthrough.tsx",
      "src/components/v4/SpotCheckModal.tsx", "src/components/v4/PracticeArena.tsx", "src/app/app/practice/page.tsx",
      "src/app/app/upload/page.tsx", "src/app/app/proctored/page.tsx",
    ];
    for (const f of files) {
      const s = fs.readFileSync(f, "utf8");
      expect(s, f).not.toMatch(/\bCFA\b|\bACCA\b|\bAICPA\b|\bCPA\b/);
      expect(s, f).not.toMatch(/certificate|open badge|leaderboard|\bstreak|\bXP\b/i);
    }
  });
});
