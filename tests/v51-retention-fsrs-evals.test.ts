import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant } from "@/lib/v4/sympy";
import {
  computeFsrsNextRecheck,
  fsrsRetrievability,
  replayColdHistory,
  scaffoldingFadeLevel,
  type ColdReview,
} from "@/lib/v4/fsrs-retention";
import {
  COMEBACK_MESSAGE,
  COMEBACK_MESSAGE_NO_DUE,
  COMEBACK_MESSAGE_PADDED,
  comebackMessage,
  calibrateFromRates,
  coldComparisonSummary,
  summarizeColdSolveProgress,
} from "@/lib/v4/daily-cold";
import {
  DEFAULT_TRANSFER_FIXTURES,
  buildTransferEvalReport,
  isCountedOutcomeTopic,
  scoreTransferCandidates,
} from "../evals/transfer-eval";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = "elimora_v51_retention_test_" + process.pid;
process.env.DATABASE_URL = "postgres://elimora:elimora@localhost/" + TEST_DB;
const ROOT = path.resolve(__dirname, "..");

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
let daily: typeof import("@/app/api/v4/daily-cold/route");
let grade: typeof import("@/app/api/v4/grade/route");
let lib: typeof import("@/lib/v4/daily-cold");

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
}
function viewer(id: string): Viewer {
  return { id, memberships: [] } as unknown as Viewer;
}
async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${"v51r-" + tag + "-" + Date.now() + "-" + Math.random() + "@example.invalid"}, ${tag}) returning id`;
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
async function tableNames(): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  return rows.map((r) => r.name);
}

interface AttemptOpts {
  correct?: boolean;
  daysAgo?: number;
  hint?: boolean;
  isomorphic?: boolean;
  walkthrough?: boolean;
  quizId?: string;
  flow?: string;
}
async function attempt(userId: string, templateId: string, o: AttemptOpts = {}) {
  const correct = o.correct ?? true;
  const intervention = o.hint ? "hint" : o.isomorphic ? "worked_example" : o.walkthrough ? "walkthrough" : "none";
  await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, solved_solo,
      hint_shown, isomorphic_shown, walkthrough_viewed, intervention, quiz_id, flow, created_at)
    values (${userId}, ${templateId}, ${Math.floor(Math.random() * 1e9)}, 1, '1', ${correct}, ${correct && intervention === "none" && !o.quizId},
      ${!!o.hint}, ${!!o.isomorphic}, ${!!o.walkthrough}, ${intervention}, ${o.quizId ?? null}, ${o.flow ?? "practice"},
      now() - (${(o.daysAgo ?? 0) * 86400} || ' seconds')::interval)`;
}

const LINEAR = "IGCSE-0580-E2.5";
const QUAD = "IB-AA-SL-2.4";

let tablesBefore: string[] = [];

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe("drop database if exists " + TEST_DB);
  await admin.unsafe("create database " + TEST_DB);
  await admin.end();
  migrate();
  migrate(); // idempotent double-migrate
  sql = postgres(process.env.DATABASE_URL!, { max: 4, onnotice: () => {} });
  daily = await import("@/app/api/v4/daily-cold/route");
  grade = await import("@/app/api/v4/grade/route");
  lib = await import("@/lib/v4/daily-cold");
  await ensureAlgojuaIpTemplatesSeeded(true);
  tablesBefore = await tableNames();
}, 180_000);

afterAll(async () => {
  delete process.env.V51_DAILY_COLD;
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

/* ------------------------------------------------------------------ */
/* 1. Strict UI copy grep                                              */
/* ------------------------------------------------------------------ */

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Remove comments while keeping string / template literal contents intact. */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      out += " ";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      out += c;
      i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === "\\") {
          out += src[i] + (src[i + 1] ?? "");
          i += 2;
          continue;
        }
        out += src[i];
        i++;
      }
      out += q;
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** User-facing copy candidates: string literals, template literal text, and JSX text nodes. */
function copyCandidates(src: string): string[] {
  const clean = stripComments(src);
  const out: string[] = [];
  const strRe = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  let m: RegExpExecArray | null;
  while ((m = strRe.exec(clean))) {
    const before = clean.slice(Math.max(0, m.index - 40), m.index);
    // Import specifiers and class names are not copy.
    if (/\b(from|import|require\()\s*$/.test(before)) continue;
    if (/className\s*=\s*\{?\s*$/.test(before)) continue;
    out.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  const jsxRe = />([^<>{}]+)</g;
  while ((m = jsxRe.exec(clean))) out.push(m[1]);
  return out;
}

const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: "streak", re: /\bstreaks?\b/i },
  { name: "open badge", re: /\bopen badges?\b/i },
  { name: "badge", re: /\bbadges?\b/i },
  { name: "certificate", re: /\bcertificates?\b|\bcertifications?\b/i },
  { name: "leaderboard", re: /\bleaderboards?\b/i },
  { name: "xp", re: /\bxp\b/i },
  { name: "branded exam track", re: /\b(cfa|cpa|acca)\b/i },
];

describe("zero gamification / zero credential UI copy", () => {
  it("finds no user-facing streaks, badges, certificates, leaderboards, XP or CFA/CPA/ACCA copy", () => {
    const files = [...walk(path.join(ROOT, "src/app")), ...walk(path.join(ROOT, "src/components"))];
    expect(files.length).toBeGreaterThan(20);
    const hits: string[] = [];
    for (const f of files) {
      for (const text of copyCandidates(readFileSync(f, "utf8"))) {
        for (const rule of FORBIDDEN) {
          if (rule.re.test(text)) hits.push(`${path.relative(ROOT, f)} [${rule.name}]: ${text.trim().slice(0, 120)}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("does not false-positive on Badge component names but catches real copy", () => {
    const sample = `import { Badge } from "@/components/ui";
      // streaks are fine in comments
      export const X = () => <Badge tone="mint" className="badge">Ready</Badge>;`;
    const texts = copyCandidates(sample);
    expect(texts.some((t) => /\bbadges?\b/i.test(t))).toBe(false);
    expect(texts.some((t) => /streak/i.test(t))).toBe(false);
    const bad = copyCandidates(`<p>Keep your streak alive!</p><span>{"Earn a certificate"}</span>`);
    expect(bad.some((t) => /\bstreaks?\b/i.test(t))).toBe(true);
    expect(bad.some((t) => /\bcertificates?\b/i.test(t))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 5. FSRS                                                             */
/* ------------------------------------------------------------------ */

const DAY = 86_400_000;
const T0 = new Date("2026-10-01T08:00:00Z");
function reviews(pattern: boolean[], spacingDays = 3): ColdReview[] {
  return pattern.map((correct, i) => ({ at: new Date(T0.getTime() + i * spacingDays * DAY), correct }));
}

describe("FSRS adaptive re-checks", () => {
  it("uses the FSRS-5 curve R(t) = (1 + F t / S)^C with R(S) = 0.9 and decays monotonically", () => {
    expect(fsrsRetrievability(10, 10)).toBeCloseTo(0.9, 6);
    let prev = 1;
    for (let t = 0; t <= 120; t += 1) {
      const r = fsrsRetrievability(t, 15);
      expect(r).toBeLessThanOrEqual(prev + 1e-12);
      prev = r;
    }
    expect(fsrsRetrievability(0, 15)).toBe(1);
  });

  it("defaults to the legacy 18-day interval with no cold history", () => {
    const r = computeFsrsNextRecheck({ history: [], now: T0 });
    expect(r.intervalDays).toBeCloseTo(18, 1);
    expect((r.nextRecheckAt.getTime() - T0.getTime()) / DAY).toBeCloseTo(18, 1);
  });

  it("grows the interval on cold solo success and shrinks it on a lapse", () => {
    const two = computeFsrsNextRecheck({ history: reviews([true, true]) });
    const three = computeFsrsNextRecheck({ history: reviews([true, true, true]) });
    const four = computeFsrsNextRecheck({ history: reviews([true, true, true, true]) });
    expect(three.stability).toBeGreaterThan(two.stability);
    expect(four.intervalDays).toBeGreaterThan(three.intervalDays);
    const lapse = computeFsrsNextRecheck({ history: reviews([true, true, true, true, false]) });
    expect(lapse.stability).toBeLessThan(four.stability);
    expect(lapse.intervalDays).toBeLessThan(four.intervalDays);
    expect(lapse.lapses).toBe(1);
  });

  it("fades scaffolding as stability rises", () => {
    expect(computeFsrsNextRecheck({ history: [], now: T0 }).scaffoldingFadeLevel).toBe("faded");
    expect(computeFsrsNextRecheck({ history: reviews([false]) }).scaffoldingFadeLevel).toBe("full");
    const strong = computeFsrsNextRecheck({ history: reviews([true, true, true, true], 10) });
    expect(strong.stability).toBeGreaterThanOrEqual(21);
    expect(strong.scaffoldingFadeLevel).toBe("cold_only");
    expect(scaffoldingFadeLevel(30, 0.5)).toBe("full");
    expect(scaffoldingFadeLevel(10, 0.9)).toBe("faded");
    expect(replayColdHistory(reviews([true])).reps).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Cold-solve progress                                              */
/* ------------------------------------------------------------------ */

describe("cold-solve progress", () => {
  it("neutral copy on flat and down weeks, no trend when under 5 per period", () => {
    expect(
      coldComparisonSummary({ displayReady: true, trend: "flat", thisWeekCount: 5, thisWeekSolved: 4, lastWeekCount: 5, lastWeekSolved: 4 }),
    ).toBe("Steady at 4/5 cold this week (4/5 cold last week).");
    const down = coldComparisonSummary({ displayReady: true, trend: "down", thisWeekCount: 5, thisWeekSolved: 3, lastWeekCount: 5, lastWeekSolved: 4 });
    expect(down).toContain("3/5 cold this week vs 4/5 cold last week");
    expect(down).not.toMatch(/streak|lose|lost|fail/i);
    const few = summarizeColdSolveProgress([
      { family: "linear", difficulty: 2, isCorrect: true, solvedSolo: true, createdAt: new Date() },
    ]);
    expect(few.label).toBe("Self-tested, not proctored");
    expect(few.comparisons[0].displayReady).toBe(false);
    expect(few.comparisons[0].trend).toBeNull();
  });

  it("compares same method family and difficulty band, cold attempts only, needing >= 5 per period", async () => {
    const u = await makeUser("progress");
    const [lin] = await sql<{ method_family: string | null; difficulty: number }[]>`select method_family, difficulty from problem_templates where id = ${LINEAR}`;
    // 5 cold this week (4 solved) and 5 cold last week (4 solved) on LINEAR
    for (let i = 0; i < 5; i++) await attempt(u, LINEAR, { daysAgo: 1 + i * 0.5, correct: i !== 0 });
    for (let i = 0; i < 5; i++) await attempt(u, LINEAR, { daysAgo: 8 + i * 0.5, correct: i !== 0 });
    // Non-cold attempts must be ignored
    for (let i = 0; i < 6; i++) await attempt(u, LINEAR, { daysAgo: 2, hint: true, correct: false });
    for (let i = 0; i < 6; i++) await attempt(u, LINEAR, { daysAgo: 2, walkthrough: true, correct: false });
    for (let i = 0; i < 6; i++) await attempt(u, LINEAR, { daysAgo: 9, isomorphic: true, correct: false });
    // A different family stays separate and is not display-ready
    await attempt(u, QUAD, { daysAgo: 2 });
    await attempt(u, QUAD, { daysAgo: 9 });

    const p = await lib.getColdSolveProgress(u);
    expect(p.label).toBe("Self-tested, not proctored");
    expect(p.minRequired).toBe(5);
    const linFamily = lin.method_family ?? null;
    const linCmp = p.comparisons.find((c) => (linFamily ? c.methodFamily === linFamily : true) && c.thisWeekCount === 5);
    expect(linCmp).toBeDefined();
    expect(linCmp!.lastWeekCount).toBe(5);
    expect(linCmp!.thisWeekSolved).toBe(4);
    expect(linCmp!.lastWeekSolved).toBe(4);
    expect(linCmp!.displayReady).toBe(true);
    expect(linCmp!.trend).toBe("flat");
    expect(linCmp!.summary).toMatch(/^Steady at 4\/5 cold/);
    const quad = p.comparisons.find((c) => c !== linCmp);
    expect(quad?.displayReady ?? false).toBe(false);
    expect(p.thisWeekCount).toBe(6);
    expect(p.lastWeekCount).toBe(6);

    const api = await json(await daily.GET(get("/api/v4/daily-cold?view=progress"), undefined as never));
    expect(api.status).toBe(200);
    expect(api.body.enabled).toBe(true);
    expect(api.body.progress.label).toBe("Self-tested, not proctored");
  });

  it("excludes proctored quiz attempts", async () => {
    const u = await makeUser("quiz");
    const [q] = await sql<{ id: string }[]>`insert into v4_proctored_quizzes (title) values ('t') returning id`;
    for (let i = 0; i < 6; i++) await attempt(u, LINEAR, { daysAgo: 1, quizId: q.id });
    const p = await lib.getColdSolveProgress(u);
    expect(p.thisWeekCount).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Difficulty calibration                                           */
/* ------------------------------------------------------------------ */

describe("productive-struggle difficulty calibration", () => {
  it("starts at 0.80 and tunes inside 0.75–0.85", () => {
    const start = calibrateFromRates({ coldAttempts: 0, coldSolved: 0, freshSoloOutcomes: 0, freshSoloSolved: 0 });
    expect(start.targetSuccessRate).toBe(0.8);
    expect(start.recommendedBand).toBe("standard");
    const high = calibrateFromRates({ coldAttempts: 40, coldSolved: 39, freshSoloOutcomes: 10, freshSoloSolved: 10 });
    expect(high.recommendedBand).toBe("stretch");
    expect(high.targetSuccessRate).toBeGreaterThan(0.8);
    expect(high.targetSuccessRate).toBeLessThanOrEqual(0.85);
    const low = calibrateFromRates({ coldAttempts: 30, coldSolved: 12, freshSoloOutcomes: 0, freshSoloSolved: 0 });
    expect(low.recommendedBand).toBe("foundation");
    expect(low.targetSuccessRate).toBeGreaterThanOrEqual(0.75);
    expect(low.targetSuccessRate).toBeLessThan(0.8);
    const mid = calibrateFromRates({ coldAttempts: 20, coldSolved: 16, freshSoloOutcomes: 0, freshSoloSolved: 0 });
    expect(mid.recommendedBand).toBe("standard");
  });

  it("reads recent solo_outcomes and cold attempts from the DB", async () => {
    const u = await makeUser("calib");
    for (let i = 0; i < 10; i++) await attempt(u, LINEAR, { daysAgo: 1, correct: i < 7 });
    const c = await lib.calibrateTargetDifficulty(u);
    expect(c.sampleSize).toBe(10);
    expect(c.observedColdRate).toBeCloseTo(0.7, 5);
    expect(c.recommendedBand).toBe("foundation");
    expect(c.targetSuccessRate).toBeGreaterThanOrEqual(0.75);
    expect(c.targetSuccessRate).toBeLessThanOrEqual(0.85);
  });
});

/* ------------------------------------------------------------------ */
/* 4. Daily cold session                                               */
/* ------------------------------------------------------------------ */

describe("daily cold session", () => {
  it("returns a bounded 3–5 problem session and records flow = daily_cold with an FSRS re-check", async () => {
    const u = await makeUser("daily");
    await attempt(u, LINEAR, { daysAgo: 1 });
    await attempt(u, QUAD, { daysAgo: 2 });
    const r = await json(await daily.GET(get("/api/v4/daily-cold"), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.enabled).toBe(true);
    const s = r.body.session;
    expect(s.flow).toBe("daily_cold");
    expect(s.isComeback).toBe(false);
    expect(s.items.length).toBeGreaterThanOrEqual(3);
    expect(s.items.length).toBeLessThanOrEqual(5);
    expect(s.completionMessage).toBe("Done for today");
    expect(s.label).toBe("Self-tested, not proctored");
    expect(JSON.stringify(s)).not.toMatch(/canonicalExpr|answerLatex/);

    const item = s.items[0];
    const [t] = await sql<{ template_key: string; syllabus_code: string }[]>`select template_key, syllabus_code from problem_templates where id = ${item.templateId}`;
    const right = (await generateVariant(t.template_key, item.seed)).answerLatex;
    const g = await json(await grade.POST(post("/api/v4/grade", { templateId: item.templateId, seed: item.seed, submittedLatex: right, flow: "daily_cold", dailyColdToken: item.dailyColdToken }), undefined as never));
    expect(g.status).toBe(200);
    expect(g.body.isCorrect).toBe(true);
    expect(g.body.flow).toBe("daily_cold");
    expect(g.body.recheckDueAt).toBeTruthy();
    const [row] = await sql<{ flow: string }[]>`select flow from attempt_submissions where id = ${g.body.submissionId}`;
    expect(row.flow).toBe("daily_cold");
    const [m] = await sql<{ recheck_due_at: Date | null; state: string }[]>`select recheck_due_at, state from mastery_records where user_id = ${u} and syllabus_code = ${t.syllabus_code}`;
    expect(m.recheck_due_at).not.toBeNull();
    expect(m.state).not.toBe("verified_solo");
  });

  it("prioritises due FSRS re-checks", async () => {
    const u = await makeUser("due");
    const [t] = await sql<{ syllabus_code: string }[]>`select syllabus_code from problem_templates where id = ${QUAD}`;
    await attempt(u, LINEAR, { daysAgo: 1 });
    await sql`insert into mastery_records (user_id, syllabus_code, state, recheck_due_at) values (${u}, ${t.syllabus_code}, 'practiced_with_help', now() - interval '1 day')`;
    const r = await json(await daily.GET(get("/api/v4/daily-cold"), undefined as never));
    expect(r.body.session.items[0].source).toBe("due_recheck");
    expect(r.body.session.items[0].templateId).toBe(QUAD);
  });

  it("offers a short 3-problem comeback after >= 7 days away, with no backlog or guilt", async () => {
    const u = await makeUser("comeback");
    const [t] = await sql<{ syllabus_code: string }[]>`select syllabus_code from problem_templates where id = ${LINEAR}`;
    await attempt(u, LINEAR, { daysAgo: 9 });
    await sql`insert into mastery_records (user_id, syllabus_code, state, recheck_due_at) values (${u}, ${t.syllabus_code}, 'practiced_with_help', now() - interval '3 days')`;
    const r = await json(await daily.GET(get("/api/v4/daily-cold"), undefined as never));
    const s = r.body.session;
    expect(s.isComeback).toBe(true);
    expect(s.items.length).toBe(3);
    // Only 1 re-check is due, so the warm-up is padded with calibrated practice: say so accurately.
    expect(s.items.filter((i: { source: string }) => i.source === "due_recheck").length).toBe(1);
    expect(s.message).toBe(COMEBACK_MESSAGE_PADDED);
    expect(s.message).toBe("Welcome back — here's a short 3-problem warm-up starting with your due re-checks.");
    expect(s).not.toHaveProperty("backlogCount");
    expect(JSON.stringify(s)).not.toMatch(/missed|backlog|behind/i);
  });

  it("uses accurate comeback copy for 0, 1–2 and 3+ due re-checks", async () => {
    expect(comebackMessage(0)).toBe("Welcome back — here's a short 3-problem warm-up to get back into rhythm.");
    expect(comebackMessage(1)).toBe(COMEBACK_MESSAGE_PADDED);
    expect(comebackMessage(2)).toBe(COMEBACK_MESSAGE_PADDED);
    expect(comebackMessage(3)).toBe(COMEBACK_MESSAGE);
    const u = await makeUser("comeback-nodue");
    await attempt(u, LINEAR, { daysAgo: 9 });
    const r = await json(await daily.GET(get("/api/v4/daily-cold"), undefined as never));
    const s = r.body.session;
    expect(s.isComeback).toBe(true);
    expect(s.items.length).toBe(3);
    expect(s.items.every((i: { source: string }) => i.source === "calibrated_practice")).toBe(true);
    expect(s.message).toBe(COMEBACK_MESSAGE_NO_DUE);
  });

  it("respects V51_DAILY_COLD=0", async () => {
    const u = await makeUser("flag");
    await attempt(u, LINEAR, { daysAgo: 1 });
    process.env.V51_DAILY_COLD = "0";
    try {
      const r = await json(await daily.GET(get("/api/v4/daily-cold"), undefined as never));
      expect(r.status).toBe(200);
      expect(r.body.enabled).toBe(false);
      expect(r.body.session).toBeUndefined();
      const g = await json(await grade.POST(post("/api/v4/grade", { templateId: LINEAR, seed: 3, submittedLatex: "1", flow: "daily_cold" }), undefined as never));
      expect(g.status).toBe(403);
    } finally {
      delete process.env.V51_DAILY_COLD;
    }
  });

  it("adds zero new tables", async () => {
    expect(await tableNames()).toEqual(tablesBefore);
  });
});

/* ------------------------------------------------------------------ */
/* 6. Closed-loop transfer evals                                       */
/* ------------------------------------------------------------------ */

describe("closed-loop transfer evals", () => {
  it("excludes prereq_tuneup marker rows except :returned: rows", () => {
    expect(isCountedOutcomeTopic("linear equations")).toBe(true);
    expect(isCountedOutcomeTopic("prereq_tuneup:offered:B")).toBe(false);
    expect(isCountedOutcomeTopic("prereq_tuneup:skipped:B")).toBe(false);
    expect(isCountedOutcomeTopic("prereq_tuneup:passed:B")).toBe(false);
    expect(isCountedOutcomeTopic("prereq_tuneup:returned:B")).toBe(true);
  });

  it("ranks primarily by composite transfer score, using transfer per dollar only as a near-tie efficiency tie-breaker", () => {
    // 76% fresh transfer (composite 0.756) must outrank a much cheaper 40% model (composite 0.40).
    const strong = Array.from({ length: 100 }, (_, i) => ({
      candidateId: "strong-76",
      topic: "t",
      solvedFreshSolo: i < 76,
      delayedRechecks: i < 76 ? [{ passed: i < 57, daysAfter: 5 }] : [],
    }));
    const weak = Array.from({ length: 100 }, (_, i) => ({
      candidateId: "weak-cheap-40",
      topic: "t",
      solvedFreshSolo: i < 40,
      delayedRechecks: i < 40 ? [{ passed: i < 16, daysAfter: 5 }] : [],
    }));
    const ranked = scoreTransferCandidates(
      [
        { id: "weak-cheap-40", slot: "spotcheck", costPerInterventionUsd: 0.0005 },
        { id: "strong-76", slot: "explainer", costPerInterventionUsd: 0.01 },
      ],
      [...strong, ...weak],
    );
    expect(ranked.map((r) => r.candidateId)).toEqual(["strong-76", "weak-cheap-40"]);
    expect(ranked[0].compositeTransferScore).toBeCloseTo(0.76 * 0.6 + 0.75 * 0.4, 3);
    expect(ranked[1].compositeTransferScore).toBeCloseTo(0.4 * 0.6 + 0.4 * 0.4, 3);
    // Efficiency is still reported alongside the composite.
    for (const r of ranked) {
      expect(r.transferPerDollar).toBeCloseTo(r.compositeTransferScore / r.costPerInterventionUsd, 0);
    }
    expect(ranked[1].transferPerDollar).toBeGreaterThan(ranked[0].transferPerDollar);

    // Near tie (composites within 3 percentage points): the cheaper, more efficient candidate wins.
    const near = (id: string, solved: number) =>
      Array.from({ length: 100 }, (_, i) => ({ candidateId: id, topic: "t", solvedFreshSolo: i < solved, delayedRechecks: i < solved ? [{ passed: i < solved, daysAfter: 5 }] : [] }));
    const tie = scoreTransferCandidates(
      [
        { id: "near-pricey", slot: "reasoning", costPerInterventionUsd: 0.02 },
        { id: "near-cheap", slot: "explainer", costPerInterventionUsd: 0.002 },
      ],
      [...near("near-pricey", 78), ...near("near-cheap", 76)],
    );
    expect(tie[0].compositeTransferScore - tie[1].compositeTransferScore).toBeLessThanOrEqual(0.03);
    expect(tie.map((r) => r.candidateId)).toEqual(["near-cheap", "near-pricey"]);
  });

  it("ranks by fresh-seed cold transfer and delayed retention per dollar, ignoring chat engagement", () => {
    const report = buildTransferEvalReport(DEFAULT_TRANSFER_FIXTURES.candidates, DEFAULT_TRANSFER_FIXTURES.outcomes);
    const byId = Object.fromEntries(report.candidates.map((c) => [c.candidateId, c]));
    // Marker rows excluded: premium stays at 20 interventions.
    expect(byId["reasoning:premium-chatty"].interventions).toBe(20);
    // Returned marker counted for the concise explainer.
    expect(byId["explainer:concise"].interventions).toBe(21);
    expect(byId["explainer:concise"].freshSeedColdTransferRate).toBeGreaterThan(byId["reasoning:premium-chatty"].freshSeedColdTransferRate);
    expect(report.candidates.findIndex((c) => c.candidateId === "explainer:concise")).toBeLessThan(
      report.candidates.findIndex((c) => c.candidateId === "reasoning:premium-chatty"),
    );
    expect(report.ignoredMetrics).toContain("chatEngagement");

    const candidates = [
      { id: "cheap-good", slot: "explainer" as const, costPerInterventionUsd: 0.001, avgChatLength: 100, chatEngagement: 0.1 },
      { id: "pricey-chatty", slot: "reasoning" as const, costPerInterventionUsd: 0.05, avgChatLength: 5000, chatEngagement: 0.99 },
    ];
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => ({ candidateId: "cheap-good", topic: "t", solvedFreshSolo: i < 8, delayedRechecks: i < 8 ? [{ passed: i < 6, daysAfter: 5 }] : [] })),
      ...Array.from({ length: 10 }, (_, i) => ({ candidateId: "pricey-chatty", topic: "t", solvedFreshSolo: i < 5, delayedRechecks: i < 5 ? [{ passed: i < 2, daysAfter: 5 }] : [] })),
    ];
    const ranked = scoreTransferCandidates(candidates, rows);
    expect(ranked[0].candidateId).toBe("cheap-good");
    const cheap = ranked[0];
    expect(cheap.transferPerDollar).toBeCloseTo((cheap.freshSeedColdTransferRate * 0.6 + (cheap.delayedRetentionRate ?? 0) * 0.4) / 0.001, 1);
  });

  it("does not count re-checks earlier than 3 days or non-cold re-checks as delayed retention", () => {
    const [s] = scoreTransferCandidates(
      [{ id: "c", slot: "reasoning", costPerInterventionUsd: 0.01 }],
      [{ candidateId: "c", topic: "t", solvedFreshSolo: true, delayedRechecks: [{ passed: true, daysAfter: 1 }, { passed: true, daysAfter: 10, cold: false }, { passed: false, daysAfter: 3 }] }],
    );
    expect(s.delayedRetentionChecks).toBe(1);
    expect(s.delayedRetentionRate).toBe(0);
  });

  it("runs the CLI runner on fixtures", () => {
    const out = execFileSync("npx", ["tsx", "evals/transfer-eval.ts", "--json"], { cwd: ROOT, env: { ...process.env }, encoding: "utf8" });
    const parsed = JSON.parse(out);
    expect(parsed.candidates.length).toBe(3);
    expect(parsed.rankingCriteria).toEqual(["compositeTransferScore", "transferPerDollar (tie-breaker within 3 percentage points of composite)"]);
  });
});
