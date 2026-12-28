/**
 * Algojua v5 — lightweight eval replay for the 3-slot model router.
 *
 *   npx tsx evals/replay.ts [--dry-run] [--live] [--fixtures path] [--json]
 *
 * --dry-run (default): replays the predictions logged in the fixtures; no API keys needed.
 * --live:              calls callModelSlot() for each fixture (needs a configured provider)
 *                      and scores the model's misconception tag, latency and token usage.
 *
 * Reports:
 *   1. misconceptionTagAgreement     exact-match % of predicted vs expected tags across spot-checks
 *   2. freshSoloConversionAfterHint  % of hinted attempts that led to solvedFreshSolo = true
 *   3. avgLatencyMs, p95LatencyMs    (p95 = nearest-rank)
 *   4. estimatedCostPer1kCallsUsd    from a configurable per-slot token pricing table
 *
 * Evals only measure the wording/flagging models. SymPy grading, mastery
 * transitions, and proctored quiz scores NEVER call a model.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type EvalSlot = "reasoning" | "explainer" | "spotcheck";

export interface EvalFixture {
  id: string;
  kind: "attempt" | "spot_check";
  slot: EvalSlot;
  subject: string;
  syllabusCode?: string;
  category: string;
  problem: string;
  studentAnswer: string;
  studentExplanation: string;
  expectedMisconceptionTag: string;
  predictedMisconceptionTag: string;
  hintShown: boolean;
  solvedFreshSolo: boolean;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
}

/** USD per 1M tokens. */
export interface SlotPrice {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

export type PricingTable = Record<EvalSlot, SlotPrice>;

/**
 * Default estimate pricing (USD per 1M tokens), loosely based on low-cost
 * Flash / Flash-Lite class models. Override per run; these are estimates only.
 */
export const DEFAULT_PRICING: PricingTable = {
  reasoning: { inputPerMillionUsd: 0.5, outputPerMillionUsd: 3.0 },
  explainer: { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 },
  spotcheck: { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
};

/** Read pricing overrides from env: EVAL_PRICE_<SLOT>_IN / EVAL_PRICE_<SLOT>_OUT (USD per 1M tokens). */
export function pricingFromEnv(env: Record<string, string | undefined> = process.env, base: PricingTable = DEFAULT_PRICING): PricingTable {
  const out = {} as PricingTable;
  for (const slot of ["reasoning", "explainer", "spotcheck"] as EvalSlot[]) {
    const pick = (suffix: "IN" | "OUT", fallback: number) => {
      const raw = env[`EVAL_PRICE_${slot.toUpperCase()}_${suffix}`]?.trim();
      if (!raw) return fallback;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    out[slot] = {
      inputPerMillionUsd: pick("IN", base[slot].inputPerMillionUsd),
      outputPerMillionUsd: pick("OUT", base[slot].outputPerMillionUsd),
    };
  }
  return out;
}

export interface EvalReport {
  mode: "dry-run" | "live";
  fixtures: number;
  spotChecks: number;
  hintedAttempts: number;
  misconceptionTagAgreement: number;
  freshSoloConversionAfterHint: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estimatedCostUsd: number;
  estimatedCostPer1kCallsUsd: number;
  pricing: PricingTable;
}

const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;

/** Nearest-rank percentile (p in 0..100). Returns 0 for an empty list. */
export function percentileNearestRank(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1];
}

const normTag = (t: string | null | undefined) => (t ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");

export function callCostUsd(f: Pick<EvalFixture, "slot" | "promptTokens" | "completionTokens">, pricing: PricingTable): number {
  const price = pricing[f.slot] ?? DEFAULT_PRICING[f.slot];
  return (f.promptTokens / 1_000_000) * price.inputPerMillionUsd + (f.completionTokens / 1_000_000) * price.outputPerMillionUsd;
}

export function computeEvalReport(
  fixtures: EvalFixture[],
  opts: { pricing?: PricingTable; mode?: "dry-run" | "live" } = {},
): EvalReport {
  const pricing = opts.pricing ?? DEFAULT_PRICING;
  const spot = fixtures.filter((f) => f.kind === "spot_check");
  const agreed = spot.filter((f) => normTag(f.predictedMisconceptionTag) === normTag(f.expectedMisconceptionTag)).length;
  const hinted = fixtures.filter((f) => f.kind === "attempt" && f.hintShown);
  const converted = hinted.filter((f) => f.solvedFreshSolo).length;
  const latencies = fixtures.map((f) => f.latencyMs);
  const totalCost = fixtures.reduce((s, f) => s + callCostUsd(f, pricing), 0);
  const n = fixtures.length;
  return {
    mode: opts.mode ?? "dry-run",
    fixtures: n,
    spotChecks: spot.length,
    hintedAttempts: hinted.length,
    misconceptionTagAgreement: spot.length ? round((agreed / spot.length) * 100) : 0,
    freshSoloConversionAfterHint: hinted.length ? round((converted / hinted.length) * 100) : 0,
    avgLatencyMs: n ? round(latencies.reduce((a, b) => a + b, 0) / n) : 0,
    p95LatencyMs: percentileNearestRank(latencies, 95),
    totalPromptTokens: fixtures.reduce((s, f) => s + f.promptTokens, 0),
    totalCompletionTokens: fixtures.reduce((s, f) => s + f.completionTokens, 0),
    estimatedCostUsd: round(totalCost, 6),
    estimatedCostPer1kCallsUsd: n ? round((totalCost / n) * 1000, 4) : 0,
    pricing,
  };
}

export function loadFixtures(file?: string): EvalFixture[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const target = file ? path.resolve(file) : path.join(here, "fixtures.json");
  const parsed = JSON.parse(readFileSync(target, "utf8")) as unknown;
  if (!Array.isArray(parsed)) throw new Error(`${target} must contain a JSON array of fixtures`);
  return parsed as EvalFixture[];
}

const LIVE_SYSTEM: Record<EvalSlot, string> = {
  reasoning:
    "You diagnose a student's mistake in a quantitative STEM or finance problem. Reply with JSON only: {\"misconceptionTag\": \"sign_error|wrong_formula|unit_conversion|algebra_slip|conceptual_gap|none\", \"hint\": \"one Socratic hint under 70 words that never reveals the answer\"}.",
  explainer:
    "You word a short method explanation for a similar worked example. Never give the answer to the student's current problem and never grade. Reply with JSON only: {\"misconceptionTag\": \"sign_error|wrong_formula|unit_conversion|algebra_slip|conceptual_gap|none\"}.",
  spotcheck:
    "You flag the likely misconception in a student's spot-check explanation in one line. Reply with JSON only: {\"misconceptionTag\": \"sign_error|wrong_formula|unit_conversion|algebra_slip|conceptual_gap|none\"}.",
};

function parseTag(text: string): string {
  const m = text.match(/"misconceptionTag"\s*:\s*"([^"]+)"/);
  if (m) return m[1];
  const known = ["sign_error", "wrong_formula", "unit_conversion", "algebra_slip", "conceptual_gap", "none"];
  const lower = text.toLowerCase();
  return known.find((k) => lower.includes(k) || lower.includes(k.replace("_", " "))) ?? "unparsed";
}

/** Live replay: replaces predicted tag, latency and tokens with real model results. */
export async function replayLive(fixtures: EvalFixture[], institutionId: string | null = null): Promise<EvalFixture[]> {
  const { callModelSlot } = await import("../src/lib/v4/model-router");
  const out: EvalFixture[] = [];
  for (const f of fixtures) {
    const userPrompt = [
      `Problem: ${f.problem}`,
      `Student answer: ${f.studentAnswer || "(none)"}`,
      `Student explanation: ${f.studentExplanation}`,
    ].join("\n");
    try {
      const r = await callModelSlot({ slot: f.slot, institutionId, systemPrompt: LIVE_SYSTEM[f.slot], userPrompt });
      out.push({
        ...f,
        predictedMisconceptionTag: parseTag(r.text),
        latencyMs: r.latencyMs,
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
      });
    } catch (err) {
      console.error(JSON.stringify({ eval: "live_error", id: f.id, slot: f.slot, error: err instanceof Error ? err.message : String(err) }));
      out.push({ ...f, predictedMisconceptionTag: "error" });
    }
  }
  return out;
}

function formatReport(r: EvalReport): string {
  return [
    `Algojua v5 eval replay (${r.mode})`,
    `  fixtures:                       ${r.fixtures} (${r.spotChecks} spot-checks, ${r.hintedAttempts} hinted attempts)`,
    `  misconceptionTagAgreement:      ${r.misconceptionTagAgreement}%`,
    `  freshSoloConversionAfterHint:   ${r.freshSoloConversionAfterHint}%`,
    `  avgLatencyMs:                   ${r.avgLatencyMs}`,
    `  p95LatencyMs:                   ${r.p95LatencyMs}`,
    `  tokens (prompt/completion):     ${r.totalPromptTokens} / ${r.totalCompletionTokens}`,
    `  estimatedCostPer1kCallsUsd:     $${r.estimatedCostPer1kCallsUsd}`,
  ].join("\n");
}

async function main(argv: string[]) {
  const live = argv.includes("--live");
  const json = argv.includes("--json");
  const fi = argv.indexOf("--fixtures");
  const fixtures = loadFixtures(fi >= 0 ? argv[fi + 1] : undefined);
  const pricing = pricingFromEnv();
  const replayed = live ? await replayLive(fixtures, process.env.EVAL_INSTITUTION_ID || null) : fixtures;
  const report = computeEvalReport(replayed, { pricing, mode: live ? "live" : "dry-run" });
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
}

const invokedDirectly = (() => {
  try {
    return !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
