import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateVariant } from "@/lib/v4/sympy";
import { decryptSecret } from "@/lib/crypto";
import {
  loadReadinessCard,
  PERCENTILE_MIN_CHECKS,
  pickItems,
  READINESS_TRACKS,
  SELF_TESTED_LABEL,
  startReadinessCheck,
  submitColdRun,
  submitHintedRetry,
  tierATemplateKeysForTrack,
} from "@/lib/v4/readiness";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v5_readiness_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;

const ROOT = path.resolve(__dirname, "..");

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
}

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  migrate();
  sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });
}, 120_000);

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

/** Decode the signed bundle payload (server-side knowledge, used only by the test to know the answer keys). */
function decodeBundle(bundle: string): { track: string; items: { k: string; s: number }[]; iat: number } {
  // Bundles are now AES-256-GCM encrypted (opaque to the client); the test decrypts with the server key.
  return JSON.parse(decryptSecret(bundle.slice("v4r1.".length)));
}

function evalFraction(expr: string): number {
  const m = /^\(?\s*(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*\)?$/.exec(expr.trim());
  if (!m) return Number(expr);
  return Number(m[1]) / (m[2] ? Number(m[2]) : 1);
}

async function keysFor(bundle: string) {
  const { items } = decodeBundle(bundle);
  const out: { correct: string; wrong: string }[] = [];
  for (const it of items) {
    const v = await generateVariant(it.k, it.s);
    out.push({ correct: v.canonicalExpr, wrong: `(${v.canonicalExpr}) + 12345` });
  }
  return out;
}

describe("readiness check: sampling", () => {
  it("samples 5 questions for every supported track without leaking answers", async () => {
    for (const track of READINESS_TRACKS) {
      const start = await startReadinessCheck(track, 42);
      expect(start.questions).toHaveLength(5);
      expect(start.durationSeconds).toBe(600);
      expect(start.track).toBe(track);
      const json = JSON.stringify(start);
      expect(json).not.toMatch(/canonicalExpr|answerLatex|completionAnswer|finalAnswerLatex|workedExample|walkthrough/i);
      for (const q of start.questions) {
        expect(Object.keys(q).sort()).toEqual(["answerKind", "index", "prompt", "promptLatex", "unit"]);
        expect(q.prompt.length).toBeGreaterThan(0);
      }
      // Every sampled template is a verified Tier-A template tagged with this track.
      const allowed = new Set(await tierATemplateKeysForTrack(track));
      expect(allowed.size).toBeGreaterThan(0);
      for (const it of decodeBundle(start.bundle).items) expect(allowed.has(it.k)).toBe(true);
      // No answer key appears as a question field value.
      const keys = await keysFor(start.bundle);
      for (let i = 0; i < 5; i++) {
        const v = await generateVariant(decodeBundle(start.bundle).items[i].k, decodeBundle(start.bundle).items[i].s);
        if (v.answerLatex && v.answerLatex.length > 3) expect(start.questions[i].promptLatex).not.toContain(`= ${v.answerLatex}`);
      }
      expect(keys).toHaveLength(5);
    }
  }, 60_000);

  it("is deterministic for a given run seed and repeats templates only with different seeds", async () => {
    const a = await startReadinessCheck("accounting-ratios", 7);
    const b = await startReadinessCheck("accounting-ratios", 7);
    expect(a.questions).toEqual(b.questions);
    const items = pickItems(["x", "y", "z"], 3);
    expect(items).toHaveLength(5);
    const pairs = new Set(items.map((i) => `${i.k}:${i.s}`));
    expect(pairs.size).toBe(5);
    expect(new Set(items.map((i) => i.k)).size).toBe(3);
  }, 60_000);

  it("rejects a tampered bundle", async () => {
    const start = await startReadinessCheck("nesa-s6", 1);
    const tampered = start.bundle.slice(0, -2) + (start.bundle.endsWith("A") ? "B" : "A") + start.bundle.slice(-1);
    await expect(submitColdRun({ bundle: tampered, answers: ["", "", "", "", ""], userId: null })).rejects.toThrow();
  });
});

describe("readiness check: cold grading, persistence and hinted retry", () => {
  it("grades the cold run with SymPy, stores readiness_checks and records the hinted retry", async () => {
    const [user] = await sql<{ id: string }[]>`
      insert into users (email, name) values (${`readiness-${Date.now()}@example.invalid`}, 'r') returning id`;

    const start = await startReadinessCheck("quant-finance", 11);
    const keys = await keysFor(start.bundle);
    // 3 correct, 2 wrong.
    const answers = keys.map((k, i) => (i < 3 ? k.correct : k.wrong));
    const cold = await submitColdRun({ bundle: start.bundle, answers, userId: user.id });
    expect(cold.coldScore).toBe(3);
    expect(cold.results.map((r) => r.isCorrect)).toEqual([true, true, true, false, false]);
    expect(cold.retry.map((r) => r.index)).toEqual([3, 4]);
    expect(cold.shareSlug).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
    const keysDeep = (o: unknown): string[] =>
      o && typeof o === "object" ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => [k, ...keysDeep(v)]) : [];
    expect(keysDeep(cold).filter((k) => k !== "finalAnswerLatex" && /canonical|answerLatex|completionAnswer/i.test(k))).toEqual([]);
    // The retry hint is a similar problem with different numbers, never the missed question's own answer.
    for (const r of cold.retry) {
      const it = decodeBundle(start.bundle).items[r.index];
      const v = await generateVariant(it.k, it.s);
      expect(r.hint.workedExample.seed).not.toBe(it.s);
      expect(r.hint.workedExample.prompt).not.toBe(v.prompt);
    }
    for (const r of cold.retry) expect(r.hint.workedExample.steps.length).toBeGreaterThan(0);

    const [row] = await sql<{ userId: string | null; trackTag: string; coldScore: number; hintedScore: number | null }[]>`
      select user_id as "userId", track_tag as "trackTag", cold_score as "coldScore", hinted_score as "hintedScore" from readiness_checks where share_slug = ${cold.shareSlug}`;
    expect(row).toMatchObject({ userId: user.id, trackTag: "quant-finance", coldScore: 3, hintedScore: null });

    // Hinted retry: fix question 4 only (percent-style answers are accepted by the engine where relevant).
    const hinted = await submitHintedRetry({
      slug: cold.shareSlug,
      resultToken: cold.resultToken,
      answers: { "3": keys[3].correct, "4": keys[4].wrong },
    });
    expect(hinted.coldScore).toBe(3);
    expect(hinted.hintedScore).toBe(4);
    const [after] = await sql<{ coldScore: number; hintedScore: number | null }[]>`
      select cold_score as "coldScore", hinted_score as "hintedScore" from readiness_checks where share_slug = ${cold.shareSlug}`;
    expect(after).toMatchObject({ coldScore: 3, hintedScore: 4 });

    // A worse re-submission never lowers the hinted score, and a token for another card is refused.
    const again = await submitHintedRetry({ slug: cold.shareSlug, resultToken: cold.resultToken, answers: {} });
    expect(again.hintedScore).toBe(4);
    await expect(submitHintedRetry({ slug: "not-this-card", resultToken: cold.resultToken, answers: {} })).rejects.toThrow();
  }, 60_000);

  it("stores anonymous checks with user_id null and refuses late cold submissions", async () => {
    const start = await startReadinessCheck("ib-aa-sl", 5);
    const cold = await submitColdRun({ bundle: start.bundle, answers: ["", "", "", "", ""], userId: null });
    expect(cold.coldScore).toBe(0);
    const [row] = await sql<{ userId: string | null }[]>`select user_id as "userId" from readiness_checks where share_slug = ${cold.shareSlug}`;
    expect(row.userId).toBeNull();

    await expect(
      submitColdRun({
        bundle: start.bundle,
        answers: ["", "", "", "", ""],
        userId: null,
        now: Date.now() + 12 * 60_000,
      }),
    ).rejects.toThrow(/time limit/i);
  }, 60_000);

  it("accepts percent answers written with a trailing % sign", async () => {
    const start = await startReadinessCheck("quant-finance", 21);
    const items = decodeBundle(start.bundle).items;
    const answers: string[] = [];
    let percentCount = 0;
    for (const it of items) {
      const v = await generateVariant(it.k, it.s);
      if (v.answerKind === "percent") {
        percentCount++;
        answers.push(`${evalFraction(v.canonicalExpr).toFixed(6)}%`);
      } else {
        answers.push(v.canonicalExpr);
      }
    }
    const cold = await submitColdRun({ bundle: start.bundle, answers, userId: null });
    expect(percentCount).toBeGreaterThan(0);
    expect(cold.coldScore).toBe(5);
  }, 60_000);
});

describe("readiness card: percentile gate and label", () => {
  it("omits the percentile below 200 checks in the last 90 days and shows it at 200+", async () => {
    await sql`delete from readiness_checks where track_tag = 'university-stem'`;
    const start = await startReadinessCheck("university-stem", 9);
    const keys = await keysFor(start.bundle);
    const cold = await submitColdRun({ bundle: start.bundle, answers: keys.map((k) => k.correct), userId: null });
    expect(cold.coldScore).toBe(5);

    let card = await loadReadinessCard(cold.shareSlug, "https://algojua.example");
    expect(card).not.toBeNull();
    expect(card!.trackChecks90d).toBeLessThan(PERCENTILE_MIN_CHECKS);
    expect(card!.percentile).toBeNull();

    // Fill up to 199 recent checks: still omitted.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from readiness_checks where track_tag = 'university-stem'`;
    await sql`
      insert into readiness_checks (user_id, track_tag, cold_score, share_slug)
      select null, 'university-stem', 2, 'pct-recent-' || g from generate_series(1, ${PERCENTILE_MIN_CHECKS - 1 - n}) g`;
    card = await loadReadinessCard(cold.shareSlug, "https://algojua.example");
    expect(card!.trackChecks90d).toBe(PERCENTILE_MIN_CHECKS - 1);
    expect(card!.percentile).toBeNull();

    // Old checks (older than 90 days) do not count toward the gate.
    await sql`
      insert into readiness_checks (user_id, track_tag, cold_score, share_slug, created_at)
      select null, 'university-stem', 0, 'pct-old-' || g, now() - interval '120 days' from generate_series(1, 50) g`;
    card = await loadReadinessCard(cold.shareSlug, "https://algojua.example");
    expect(card!.percentile).toBeNull();

    // The 200th recent check opens the gate.
    await sql`insert into readiness_checks (user_id, track_tag, cold_score, share_slug) values (null, 'university-stem', 1, 'pct-recent-200')`;
    card = await loadReadinessCard(cold.shareSlug, "https://algojua.example");
    expect(card!.trackChecks90d).toBe(PERCENTILE_MIN_CHECKS);
    // 5/5 is at or above every recent check on the track.
    expect(card!.percentile).toBe(100);
  }, 60_000);

  it("builds a WhatsApp share link that includes the card URL and the self-tested label", async () => {
    const start = await startReadinessCheck("nesa-s6", 4);
    const cold = await submitColdRun({ bundle: start.bundle, answers: ["", "", "", "", ""], userId: null });
    const card = await loadReadinessCard(cold.shareSlug, "https://algojua.example");
    expect(card!.label).toBe(SELF_TESTED_LABEL);
    expect(card!.whatsappUrl.startsWith("https://wa.me/?text=")).toBe(true);
    const text = decodeURIComponent(card!.whatsappUrl.slice("https://wa.me/?text=".length));
    expect(text).toContain(`https://algojua.example/readiness/${cold.shareSlug}`);
    expect(text).toContain("Cold 0/5");
    expect(text).toContain("Self-tested, not proctored");
    expect(await loadReadinessCard("does-not-exist")).toBeNull();
    expect(await loadReadinessCard("bad slug!")).toBeNull();
  }, 60_000);

  it("shows 'Self-tested, not proctored' on the card page and the check client", () => {
    const cardPage = fs.readFileSync(path.join(ROOT, "src/app/readiness/[slug]/page.tsx"), "utf8");
    expect(cardPage).toContain("Self-tested, not proctored");
    expect(cardPage).toContain("whatsappUrl");
    expect(cardPage).toContain("/app/practice");
    expect(cardPage).toContain("/app/upload");
    expect(cardPage).toMatch(/percentile !== null/);
    const client = fs.readFileSync(path.join(ROOT, "src/components/v4/ReadinessCheckClient.tsx"), "utf8");
    expect(client).toContain("Self-tested, not proctored");
    const slugRoute = fs.readFileSync(path.join(ROOT, "src/app/api/v4/readiness/[slug]/route.ts"), "utf8");
    expect(slugRoute).toMatch(/loadReadinessCard/);
  });
});

describe("guardrail: no exam-body branding or gamification copy", () => {
  const BANNED = /cfa|\bcpa\b|acca|streak|leaderboard|open badge|certificate/i;

  function stripComments(src: string): string {
    return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  }

  function filesUnder(rel: string): string[] {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return [];
    if (fs.statSync(abs).isFile()) return [abs];
    return fs.readdirSync(abs, { withFileTypes: true }).flatMap((d) => {
      const p = path.join(rel, d.name);
      return d.isDirectory() ? filesUnder(p) : /\.(tsx?|css|mdx?)$/.test(d.name) ? [path.join(ROOT, p)] : [];
    });
  }

  it("has zero banned terms in readiness pages, the readiness client and the landing page", () => {
    const files = [
      ...filesUnder("src/app/readiness"),
      ...filesUnder("src/components/v4/ReadinessCheckClient.tsx"),
      ...filesUnder("src/app/page.tsx"),
      ...filesUnder("src/app/api/v4/readiness"),
      ...filesUnder("src/lib/v4/readiness.ts"),
    ];
    expect(files.length).toBeGreaterThanOrEqual(5);
    const hits: string[] = [];
    for (const f of files) {
      const lines = stripComments(fs.readFileSync(f, "utf8")).split("\n");
      lines.forEach((line, i) => {
        if (BANNED.test(line)) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
