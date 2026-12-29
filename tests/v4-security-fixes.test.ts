import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import { generateVariant } from "@/lib/v4/sympy";
import { decryptSecret } from "@/lib/crypto";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v4_security_test_${process.pid}`;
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
    currentUser: async () => (authState.user as never) ?? null,
  };
});

vi.mock("@/lib/v4/model-router", async (orig) => {
  const actual = await orig<typeof import("@/lib/v4/model-router")>();
  return {
    ...actual,
    callModelSlot: async (input: { slot: string }) => ({
      text: input.slot === "spotcheck" ? "sign_error" : "Which operation undoes your first step, and why does it keep both sides equal?",
      slot: input.slot,
      model: "mock",
      requestedModel: "mock",
      source: "default",
      latencyMs: 1,
      promptTokens: 1,
      completionTokens: 1,
      slotVersionRecord: {},
    }),
  };
});

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;
let attempts: typeof import("@/app/api/v4/attempts/route");
let hint: typeof import("@/app/api/v4/coaching/hint/route");
let spots: typeof import("@/app/api/v4/spot-checks/route");
let uploads: typeof import("@/app/api/v4/uploads/route");
let proctored: typeof import("@/app/api/v4/proctored/route");
let variantRoute: typeof import("@/app/api/v4/templates/[id]/variant/route");
let gradeRoute: typeof import("@/app/api/v4/grade/route");
let readinessRoute: typeof import("@/app/api/v4/readiness/route");
let tokens: typeof import("@/lib/v4/tokens");
let access: typeof import("@/lib/v4/access");

let institutionId: string;
let teacher: string;

function viewer(id: string, role?: string): Viewer {
  return {
    id,
    needsGuardianConsent: false,
    guardianConsentAt: null,
    activeInstitutionId: institutionId,
    memberships: role
      ? [{ id: "m", institutionId, institutionName: "Sec School", institutionKind: "school", institutionStatus: "active", institutionLicensed: true, role, status: "active", accessSource: "x", createdAt: "" }]
      : [],
  } as unknown as Viewer;
}

function post(url: string, body: unknown): Request {
  return new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
function get(url: string): Request {
  return new Request(`http://localhost${url}`);
}
async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

async function makeUser(tag: string, role: string | null = "student"): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`v4s-${tag}-${Date.now()}-${Math.random()}@example.invalid`}, ${tag}) returning id`;
  if (role) {
    await sql`insert into memberships (institution_id, user_id, role, status, access_source) values (${institutionId}, ${u.id}, ${role}, 'active', 'invitation')`;
  }
  return u.id;
}

const LINEAR = "IGCSE-0580-E2.5";
const answerFor = async (key: string, seed: number) => (await generateVariant(key, seed)).answerLatex;
async function wrongFor(key: string, seed: number): Promise<string> {
  const v = await generateVariant(key, seed);
  const n = Number(v.canonicalExpr);
  return Number.isFinite(n) ? String(n + 12345) : "987654321";
}

async function variantTokenFor(templateId: string, seed: number): Promise<string> {
  const r = await json(await variantRoute.GET(get(`/api/v4/templates/${templateId}/variant?seed=${seed}`), ctx(templateId)));
  expect(r.status).toBe(200);
  return r.body.variant.variantToken as string;
}

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
  sql = postgres(process.env.DATABASE_URL!, { max: 4, onnotice: () => {} });
  [institutionId] = (await sql<{ id: string }[]>`insert into institutions (name, kind, slug) values ('Sec School', 'school', ${`sec-${Date.now()}`}) returning id`).map((r) => r.id);
  teacher = await makeUser("teacher", "teacher");
  attempts = await import("@/app/api/v4/attempts/route");
  hint = await import("@/app/api/v4/coaching/hint/route");
  spots = await import("@/app/api/v4/spot-checks/route");
  uploads = await import("@/app/api/v4/uploads/route");
  proctored = await import("@/app/api/v4/proctored/route");
  variantRoute = await import("@/app/api/v4/templates/[id]/variant/route");
  gradeRoute = await import("@/app/api/v4/grade/route");
  readinessRoute = await import("@/app/api/v4/readiness/route");
  tokens = await import("@/lib/v4/tokens");
  access = await import("@/lib/v4/access");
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
describe("server-side 45 s think timer", () => {
  it("issues a signed variantToken bound to user, template and seed", async () => {
    const u = await makeUser("tok");
    authState.user = viewer(u, "student");
    const tok = await variantTokenFor(LINEAR, 5);
    expect(tokens.verifyVariantToken(tok, { userId: u, templateId: LINEAR, seed: 5 })).not.toBeNull();
    expect(tokens.verifyVariantToken(tok, { userId: u, templateId: LINEAR, seed: 6 })).toBeNull();
    expect(tokens.verifyVariantToken(tok + "x", { userId: u, templateId: LINEAR, seed: 5 })).toBeNull();
    const other = await makeUser("tok2");
    expect(tokens.verifyVariantToken(tok, { userId: other, templateId: LINEAR, seed: 5 })).toBeNull();
  });

  it("ignores a client-reported thinkSeconds and unlocks only after 45 s of server time", async () => {
    const u = await makeUser("timer");
    authState.user = viewer(u, "student");
    const seed = 6;
    const fresh = await variantTokenFor(LINEAR, seed);
    const cheat = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, stuck: true, thinkSeconds: 600, variantToken: fresh }), undefined as never));
    expect(cheat.status).toBe(409);
    expect(cheat.body.action).toBe("think_timer_locked");

    const noToken = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, stuck: true, thinkSeconds: 600 }), undefined as never));
    expect(noToken.status).toBe(409);

    const old = tokens.issueVariantToken({ userId: u, templateId: LINEAR, seed, issuedAtMs: Date.now() - 60_000 });
    const ok = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, stuck: true, thinkSeconds: 0, variantToken: old }), undefined as never));
    expect(ok.status).toBe(200);
    expect(ok.body.action).toBe("show_isomorphic_then_fresh_variant");
    expect(typeof ok.body.interventionToken).toBe("string");
  });

  it("does not accept another user's aged variantToken", async () => {
    const a = await makeUser("ta");
    const b = await makeUser("tb");
    const seed = 8;
    const oldA = tokens.issueVariantToken({ userId: a, templateId: LINEAR, seed, issuedAtMs: Date.now() - 120_000 });
    authState.user = viewer(b, "student");
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed, stuck: true, variantToken: oldA }), undefined as never));
    expect(r.status).toBe(409);
  });

  it("still gives the Socratic hint after wrong attempt 1 without any timer", async () => {
    const u = await makeUser("hint1");
    authState.user = viewer(u, "student");
    const seed = 9;
    await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await wrongFor(LINEAR, seed) }), undefined as never);
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed, methodTag: "inverse_operations",
      whyExplanation: "I subtracted the constant from both sides because doing the same to both sides keeps the equation balanced",
    }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.action).toBe("give_socratic_hint");
    expect(typeof r.body.interventionToken).toBe("string");
  });
});

describe("server-verified intervention / walkthroughViewed", () => {
  it("does not trust client walkthroughViewed or intervention to fabricate solo_outcomes", async () => {
    const u = await makeUser("fake");
    authState.user = viewer(u, "student");
    const r = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: 101, submittedLatex: await answerFor(LINEAR, 101), walkthroughViewed: true, intervention: "walkthrough",
    }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.intervention).toBe("none");
    expect(r.body.solvedSolo).toBe(true);
    expect(r.body.soloOutcome).toBeNull();
    const rows = await sql`select id from solo_outcomes where user_id = ${u}`;
    expect(rows).toHaveLength(0);
  });

  it("records the walkthrough outcome only with a valid server-issued interventionToken", async () => {
    const u = await makeUser("wt");
    authState.user = viewer(u, "student");
    const w = await json(await variantRoute.GET(get(`/api/v4/templates/${LINEAR}/variant?seed=111&walkthrough=1`), ctx(LINEAR)));
    expect(w.status).toBe(200);
    const tok = w.body.interventionToken as string;
    expect(typeof tok).toBe("string");

    const forged = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: 112, submittedLatex: await wrongFor(LINEAR, 112), interventionToken: tok.slice(0, -2) + "zz",
    }), undefined as never));
    // u genuinely viewed the walkthrough on line 211, so the server still marks the attempt as helped (not cold),
    // while refusing to fabricate a solo_outcomes row from the tampered token.
    expect(forged.body.intervention).toBe("walkthrough");
    expect(forged.body.solvedSolo).toBe(false);
    expect(forged.body.soloOutcome).toBeNull();

    const solo = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: 113, submittedLatex: await answerFor(LINEAR, 113), interventionToken: tok,
    }), undefined as never));
    expect(solo.body.intervention).toBe("walkthrough");
    expect(solo.body.solvedSolo).toBe(false);
    expect(solo.body.soloOutcome?.solvedFreshSolo).toBe(true);
  });

  it("rejects an interventionToken issued to another user", async () => {
    const a = await makeUser("ia");
    const b = await makeUser("ib");
    const tok = tokens.issueInterventionToken({ userId: a, templateId: LINEAR, seed: 120, intervention: "walkthrough" });
    authState.user = viewer(b, "student");
    const r = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: 121, submittedLatex: await answerFor(LINEAR, 121), interventionToken: tok,
    }), undefined as never));
    expect(r.body.intervention).toBe("none");
    expect(r.body.soloOutcome).toBeNull();
  });

  it("keeps server-recorded hint help on a retry even when the client claims none", async () => {
    const u = await makeUser("retry");
    authState.user = viewer(u, "student");
    const seed = 130;
    await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await wrongFor(LINEAR, seed) }), undefined as never);
    await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed, methodTag: "inverse_operations",
      whyExplanation: "I subtracted the constant from both sides because doing the same to both sides keeps the equation balanced",
    }), undefined as never);
    const r = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed, submittedLatex: await answerFor(LINEAR, seed), intervention: "none",
    }), undefined as never));
    expect(r.body.isCorrect).toBe(true);
    expect(r.body.intervention).toBe("hint");
    expect(r.body.solvedSolo).toBe(false);
  });
});

describe("atomic caps and spot checks", () => {
  it("never lets parallel hint requests exceed the 240 tutor-turn cap", async () => {
    const u = await makeUser("cap");
    authState.user = viewer(u, "student");
    const seed = 140;
    await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: await wrongFor(LINEAR, seed) }), undefined as never);
    await sql`insert into v4_term_usage (user_id, term_key, tutor_turns) values (${u}, ${hint.termKey()}, 238)`;
    const body = {
      templateId: LINEAR, seed, methodTag: "inverse_operations",
      whyExplanation: "I subtracted the constant from both sides because doing the same to both sides keeps the equation balanced",
    };
    const results = await Promise.all(Array.from({ length: 6 }, () => hint.POST(post("/api/v4/coaching/hint", body), undefined as never)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    const [row] = await sql<{ tutor_turns: number }[]>`select tutor_turns from v4_term_usage where user_id = ${u}`;
    expect(row.tutor_turns).toBe(240);
  });

  it("lets only one of several parallel spot-check submissions succeed", async () => {
    const u = await makeUser("spot");
    authState.user = viewer(u, "student");
    const r = await json(await attempts.POST(post("/api/v4/attempts", {
      templateId: LINEAR, seed: 150, submittedLatex: await answerFor(LINEAR, 150), durationMs: 1000,
    }), undefined as never));
    expect(r.body.spotCheck?.reason).toBe("fast_solve");
    const id = r.body.spotCheck.id as string;
    const payload = {
      spotCheckId: id, responseMode: "typed",
      typedExplanation: "I subtracted four from both sides and then divided both sides by two to isolate the variable x",
    };
    const results = await Promise.all(Array.from({ length: 4 }, () => spots.POST(post("/api/v4/spot-checks", payload), undefined as never)));
    const statuses = results.map((x) => x.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409 || s === 400)).toHaveLength(3);
  });
});

describe("readiness bundle confidentiality and replay", () => {
  it("does not expose (template key, seed) in the bundle and refuses a replayed bundle", async () => {
    authState.user = null;
    const start = await json(await readinessRoute.GET(get("/api/v4/readiness?track=nesa-s6"), undefined as never));
    expect(start.status).toBe(200);
    const bundle = start.body.bundle as string;
    expect(bundle.startsWith("v4r1.")).toBe(true);
    for (const part of bundle.split(".")) {
      expect(Buffer.from(part, "base64url").toString("utf8")).not.toContain("items");
    }
    const payload = JSON.parse(decryptSecret(bundle.slice("v4r1.".length)));
    expect(payload.items).toHaveLength(5);

    const first = await json(await readinessRoute.POST(post("/api/v4/readiness", { bundle, answers: ["", "", "", "", ""] }), undefined as never));
    expect(first.status).toBe(200);
    const replay = await json(await readinessRoute.POST(post("/api/v4/readiness", { bundle, answers: ["1", "1", "1", "1", "1"] }), undefined as never));
    expect(replay.status).toBe(409);
  });
});

describe("PDF upload limits", () => {
  it("rejects an oversized Content-Length with 413 before reading the body", async () => {
    const u = await makeUser("up");
    authState.user = viewer(u, "student");
    const req = new Request("http://localhost/api/v4/uploads", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(50 * 1024 * 1024) },
      body: "--x--",
    });
    const r = await uploads.POST(req, undefined as never);
    expect(r.status).toBe(413);
  });

  it("rejects PDFs over 50 pages", async () => {
    const u = await makeUser("pages");
    authState.user = viewer(u, "student");
    const form = new FormData();
    form.set("file", new File([makePdf(51)], "list.pdf", { type: "application/pdf" }));
    const r = await uploads.POST(new Request("http://localhost/api/v4/uploads", { method: "POST", body: form }), undefined as never);
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/too many pages/);
  });

  it("still routes a small PDF", async () => {
    const u = await makeUser("smallpdf");
    authState.user = viewer(u, "student");
    const form = new FormData();
    form.set("file", new File([makePdf(2, "Compound interest")], "list.pdf", { type: "application/pdf" }));
    const r = await json(await uploads.POST(new Request("http://localhost/api/v4/uploads", { method: "POST", body: form }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.topics.some((t: { templateId: string | null }) => t.templateId === "ACC-FIN-2.1")).toBe(true);
  });

  it("still routes pasted JSON text", async () => {
    const u = await makeUser("json");
    authState.user = viewer(u, "student");
    const r = await json(await uploads.POST(post("/api/v4/uploads", { text: "Bond pricing\nPhotosynthesis in plants" }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.topics).toHaveLength(2);
  });
});

describe("proctored quiz anti-gaming", () => {
  let labQuiz: string;
  let futureQuiz: string;
  let learner: string;

  beforeAll(async () => {
    learner = await makeUser("lab");
    authState.user = viewer(teacher, "teacher");
    const lab = await json(await proctored.POST(post("/api/v4/proctored", {
      action: "create", institutionId, title: "Lab", templateIds: [LINEAR], mode: "lab_ai_off", seed: 77,
      opensAt: new Date(Date.now() - 60_000).toISOString(), closesAt: new Date(Date.now() + 3_600_000).toISOString(),
    }), undefined as never));
    labQuiz = lab.body.quizId;
    const fut = await json(await proctored.POST(post("/api/v4/proctored", {
      action: "create", institutionId, title: "Future", templateIds: [LINEAR], mode: "lab_ai_off", seed: 78,
      opensAt: new Date(Date.now() + 3_600_000).toISOString(),
    }), undefined as never));
    futureQuiz = fut.body.quizId;
  });

  it("hides a not-yet-open quiz from learners but lets staff view it", async () => {
    authState.user = viewer(learner, "student");
    const r = await proctored.GET(get(`/api/v4/proctored?quizId=${futureQuiz}`), undefined as never);
    expect(r.status).toBe(403);
    authState.user = viewer(teacher, "teacher");
    const s = await proctored.GET(get(`/api/v4/proctored?quizId=${futureQuiz}`), undefined as never);
    expect(s.status).toBe(200);
    authState.user = viewer(learner, "student");
    expect((await proctored.GET(get(`/api/v4/proctored?quizId=${labQuiz}`), undefined as never)).status).toBe(200);
  });

  it("detects the open quiz server-side", async () => {
    expect(await access.hasOpenProctoredQuiz(learner)).toBe(true);
    expect(await access.hasOpenProctoredQuiz(learner, LINEAR)).toBe(true);
    expect(await access.hasOpenProctoredQuiz(teacher)).toBe(false);
  });

  it("blocks hints, walkthroughs, grade oracle and practice submissions even without quizId", async () => {
    authState.user = viewer(learner, "student");
    const h = await hint.POST(post("/api/v4/coaching/hint", { templateId: LINEAR, seed: 77, stuck: true, thinkSeconds: 999 }), undefined as never);
    expect(h.status).toBe(403);
    const w = await variantRoute.GET(get(`/api/v4/templates/${LINEAR}/variant?seed=77&walkthrough=1`), ctx(LINEAR));
    expect(w.status).toBe(403);
    const wc = await variantRoute.POST(post(`/api/v4/templates/${LINEAR}/variant`, { seed: 77, submittedLatex: "1", gradeCompletion: true }), ctx(LINEAR));
    expect(wc.status).toBe(403);
    const g = await gradeRoute.POST(post("/api/v4/grade", { templateId: LINEAR, seed: 77, submittedLatex: "1" }), undefined as never);
    expect(g.status).toBe(403);
    const a = await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: 77, submittedLatex: "1" }), undefined as never);
    expect(a.status).toBe(403);
  });

  it("rejects a quiz submission with the wrong seed and allows only one submission per question", async () => {
    authState.user = viewer(learner, "student");
    const bad = await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: 5, submittedLatex: "1", quizId: labQuiz }), undefined as never);
    expect(bad.status).toBe(400);
    const ans = await answerFor(LINEAR, 77);
    const results = await Promise.all(Array.from({ length: 3 }, () =>
      attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: 77, submittedLatex: ans, quizId: labQuiz }), undefined as never)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(2);
    const again = await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed: 77, submittedLatex: "2", quizId: labQuiz }), undefined as never);
    expect(again.status).toBe(409);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from attempt_submissions where quiz_id = ${labQuiz} and user_id = ${learner}`;
    expect(n).toBe(1);
  });

  it("re-opens practice once the quiz window has closed", async () => {
    await sql`update v4_proctored_quizzes set closes_at = now() - interval '1 minute' where id = ${labQuiz}`;
    await sql`update v4_proctored_quizzes set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 minute' where id = ${futureQuiz}`;
    authState.user = viewer(learner, "student");
    expect((await proctored.GET(get(`/api/v4/proctored?quizId=${labQuiz}`), undefined as never)).status).toBe(403);
    const g = await gradeRoute.POST(post("/api/v4/grade", { templateId: LINEAR, seed: 3, submittedLatex: "1" }), undefined as never);
    expect(g.status).toBe(200);
  });
});

/** Minimal valid PDF with `pages` pages, each showing `text`. */
function makePdf(pages: number, text = "Topic line"): Uint8Array<ArrayBuffer> {
  const objs: string[] = [];
  const kids: string[] = [];
  const fontId = 3 + pages * 2;
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[fontId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  for (let i = 0; i < pages; i++) {
    const pid = 3 + i * 2;
    const cid = pid + 1;
    kids.push(`${pid} 0 R`);
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
    objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${cid} 0 R >>`;
    objs[cid] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out) as Uint8Array<ArrayBuffer>;
}
