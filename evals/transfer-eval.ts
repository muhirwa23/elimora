/**
 * Algojua v5.1 Sprint 4 — closed-loop transfer evaluation for prompt variants / model slots.
 *
 *   npx tsx evals/transfer-eval.ts [--fixtures path] [--live-db] [--json]
 *
 * Ranks candidates (MODEL_REASONING, MODEL_EXPLAINER, MODEL_SPOTCHECK slots and prompt variants)
 * by learning outcomes:
 *   1. compositeTransferScore     PRIMARY: freshSeedColdTransferRate * 0.6 + delayedRetentionRate * 0.4, where
 *                                 freshSeedColdTransferRate = share of interventions after which the learner
 *                                 solved a FRESH seed solo (solo_outcomes.solved_fresh_solo = true;
 *                                 prereq_tuneup:* marker rows are excluded except prereq_tuneup:returned:* rows)
 *                                 and delayedRetentionRate = share of those fresh solo solves followed by a
 *                                 passed COLD re-check on the same topic at least 3 days later.
 *                                 Candidates are grouped from the top: a candidate joins the current group
 *                                 while its composite is within 3 percentage points of the group's best.
 *   2. transferPerDollar          EFFICIENCY / TIE-BREAKER inside such a near-tie group:
 *                                 compositeTransferScore / costPerInterventionUsd. Always reported.
 *
 * Chat length and chat engagement are NEVER used for ranking.
 * Works on deterministic fixture datasets (default) and on live DB rows (--live-db, needs DATABASE_URL).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type TransferSlot = "reasoning" | "explainer" | "spotcheck";

export const TRANSFER_WEIGHT = 0.6;
export const RETENTION_WEIGHT = 0.4;
export const DELAYED_RETENTION_MIN_DAYS = 3;
/** Candidates whose composite transfer scores are within this margin count as a near tie (efficiency decides). */
export const COMPOSITE_TIE_MARGIN = 0.03;
const DAY_MS = 86_400_000;

export interface TransferCandidate {
  id: string;
  slot: TransferSlot;
  model?: string;
  promptVariant?: string;
  costPerInterventionUsd: number;
  /** Ignored for ranking; present only so tests can prove engagement metrics never influence rank. */
  avgChatLength?: number;
  chatEngagement?: number;
}

export interface DelayedRecheck {
  passed: boolean;
  daysAfter: number;
  cold?: boolean;
}

export interface TransferOutcomeRow {
  candidateId: string;
  topic: string;
  solvedFreshSolo: boolean | null;
  delayedRechecks?: DelayedRecheck[];
}

export interface CandidateTransferScore {
  candidateId: string;
  slot: TransferSlot;
  interventions: number;
  freshSeedColdTransferRate: number;
  delayedRetentionChecks: number;
  /** Null when delayedRetentionChecks === 0 so new candidates aren't penalised as 0% retention. */
  delayedRetentionRate: number | null;
  delayedRetentionMissing: boolean;
  blendedOutcome: number;
  /** Primary ranking score: freshSeedColdTransferRate * 0.6 + delayedRetentionRate * 0.4 (same as blendedOutcome). */
  compositeTransferScore: number;
  costPerInterventionUsd: number;
  transferPerDollar: number;
  rank: number;
}

export interface TransferEvalReport {
  source: "fixtures" | "live-db";
  rankingCriteria: string[];
  ignoredMetrics: string[];
  candidates: CandidateTransferScore[];
  winner: string | null;
}

/** Marker rows from the prerequisite tune-up are excluded, except the ":returned:" rows (a real fresh solo on B). */
export function isCountedOutcomeTopic(topic: string): boolean {
  if (!topic.startsWith("prereq_tuneup:")) return true;
  return topic.startsWith("prereq_tuneup:returned:");
}

function rate(num: number, den: number): number {
  return den > 0 ? num / den : 0;
}

function round(v: number, d = 4): number {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

export function scoreTransferCandidates(candidates: TransferCandidate[], rows: TransferOutcomeRow[]): CandidateTransferScore[] {
  const scored = candidates.map((c) => {
    const mine = rows.filter((r) => r.candidateId === c.id && isCountedOutcomeTopic(r.topic) && r.solvedFreshSolo !== null);
    const transferred = mine.filter((r) => r.solvedFreshSolo === true);
    const freshSeedColdTransferRate = rate(transferred.length, mine.length);
    let checks = 0;
    let passed = 0;
    for (const r of transferred) {
      for (const d of r.delayedRechecks ?? []) {
        if (d.cold === false) continue;
        if (!(d.daysAfter >= DELAYED_RETENTION_MIN_DAYS)) continue;
        checks++;
        if (d.passed) passed++;
      }
    }
    const delayedRetentionMissing = checks === 0;
    const delayedRetentionRate = delayedRetentionMissing ? null : rate(passed, checks);
    const blendedOutcome = delayedRetentionMissing
      ? freshSeedColdTransferRate
      : freshSeedColdTransferRate * TRANSFER_WEIGHT + (delayedRetentionRate as number) * RETENTION_WEIGHT;
    const cost = Number.isFinite(c.costPerInterventionUsd) && c.costPerInterventionUsd > 0 ? c.costPerInterventionUsd : 0;
    // A zero-cost candidate is scored per a tiny floor so the ranking stays finite and deterministic.
    const transferPerDollar = blendedOutcome / Math.max(cost, 1e-6);
    return {
      candidateId: c.id,
      slot: c.slot,
      interventions: mine.length,
      freshSeedColdTransferRate: round(freshSeedColdTransferRate),
      delayedRetentionChecks: checks,
      delayedRetentionRate: delayedRetentionRate === null ? null : round(delayedRetentionRate),
      delayedRetentionMissing,
      blendedOutcome: round(blendedOutcome),
      compositeTransferScore: round(blendedOutcome),
      costPerInterventionUsd: c.costPerInterventionUsd,
      transferPerDollar: round(transferPerDollar, 2),
      rank: 0,
    };
  });
  // Primary: composite transfer score (descending).
  scored.sort(
    (a, b) =>
      b.compositeTransferScore - a.compositeTransferScore ||
      b.transferPerDollar - a.transferPerDollar ||
      a.candidateId.localeCompare(b.candidateId),
  );
  // Near ties: within a group whose composites are all within COMPOSITE_TIE_MARGIN of the group's best,
  // the more efficient candidate (transfer per dollar) ranks first. Grouping from the leader keeps the
  // ordering transitive, so a weak model can never climb past a clearly stronger one through a chain of ties.
  const ordered: CandidateTransferScore[] = [];
  let i = 0;
  while (i < scored.length) {
    const leader = scored[i].compositeTransferScore;
    let j = i + 1;
    while (j < scored.length && leader - scored[j].compositeTransferScore <= COMPOSITE_TIE_MARGIN + 1e-9) j++;
    const group = scored.slice(i, j).sort(
      (a, b) =>
        b.transferPerDollar - a.transferPerDollar ||
        b.compositeTransferScore - a.compositeTransferScore ||
        a.candidateId.localeCompare(b.candidateId),
    );
    ordered.push(...group);
    i = j;
  }
  ordered.forEach((s, k) => (s.rank = k + 1));
  return ordered;
}

export function buildTransferEvalReport(
  candidates: TransferCandidate[],
  rows: TransferOutcomeRow[],
  source: TransferEvalReport["source"] = "fixtures",
): TransferEvalReport {
  const scored = scoreTransferCandidates(candidates, rows);
  return {
    source,
    rankingCriteria: ["compositeTransferScore", "transferPerDollar (tie-breaker within 3 percentage points of composite)"],
    ignoredMetrics: ["chatLength", "chatEngagement"],
    candidates: scored,
    winner: scored[0]?.candidateId ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

export interface TransferFixtureFile {
  candidates: TransferCandidate[];
  outcomes: TransferOutcomeRow[];
}

/** Deterministic fixture: a cheaper explainer variant with higher transfer beats an expensive, chatty reasoning variant. */
export const DEFAULT_TRANSFER_FIXTURES: TransferFixtureFile = (() => {
  const mk = (
    candidateId: string,
    n: number,
    solved: number,
    retentionChecks: number,
    retentionPassed: number,
    extra: TransferOutcomeRow[] = [],
  ): TransferOutcomeRow[] => {
    const out: TransferOutcomeRow[] = [];
    for (let i = 0; i < n; i++) {
      const ok = i < solved;
      const rechecks: DelayedRecheck[] = [];
      if (ok && i < retentionChecks) rechecks.push({ passed: i < retentionPassed, daysAfter: 4 + (i % 5), cold: true });
      // A too-early re-check (1 day) must not count toward delayed retention.
      if (ok && i === 0) rechecks.push({ passed: true, daysAfter: 1, cold: true });
      out.push({ candidateId, topic: "fixture-topic", solvedFreshSolo: ok, delayedRechecks: rechecks });
    }
    return [...out, ...extra];
  };
  return {
    candidates: [
      { id: "reasoning:premium-chatty", slot: "reasoning", model: "premium-large", promptVariant: "long-dialogue", costPerInterventionUsd: 0.02, avgChatLength: 1800, chatEngagement: 0.95 },
      { id: "explainer:concise", slot: "explainer", model: "flash-lite", promptVariant: "concise-socratic", costPerInterventionUsd: 0.002, avgChatLength: 220, chatEngagement: 0.4 },
      { id: "spotcheck:baseline", slot: "spotcheck", model: "flash-lite", promptVariant: "one-line-flag", costPerInterventionUsd: 0.001, avgChatLength: 60, chatEngagement: 0.2 },
    ],
    outcomes: [
      ...mk("reasoning:premium-chatty", 20, 11, 10, 5, [
        { candidateId: "reasoning:premium-chatty", topic: "prereq_tuneup:offered:B", solvedFreshSolo: true },
        { candidateId: "reasoning:premium-chatty", topic: "prereq_tuneup:passed:B", solvedFreshSolo: true },
      ]),
      ...mk("explainer:concise", 20, 15, 12, 9, [
        { candidateId: "explainer:concise", topic: "prereq_tuneup:returned:B", solvedFreshSolo: true, delayedRechecks: [{ passed: true, daysAfter: 6, cold: true }] },
      ]),
      ...mk("spotcheck:baseline", 20, 8, 6, 3),
    ],
  };
})();

export function loadTransferFixtures(file?: string): TransferFixtureFile {
  if (!file) return DEFAULT_TRANSFER_FIXTURES;
  const parsed = JSON.parse(readFileSync(path.resolve(file), "utf8")) as Partial<TransferFixtureFile>;
  return { candidates: parsed.candidates ?? [], outcomes: parsed.outcomes ?? [] };
}

/* ------------------------------------------------------------------ */
/* Live DB                                                             */
/* ------------------------------------------------------------------ */

interface LiveRow {
  topic: string;
  solvedFreshSolo: boolean | null;
  slotVersions: Record<string, string> | null;
  intervention: string | null;
  freshAt: Date | null;
  userId: string;
  templateId: string | null;
}

/** Slot whose output preceded the fresh solo: hints -> reasoning, worked examples / walkthroughs -> explainer. */
export function slotForIntervention(intervention: string | null): TransferSlot {
  if (intervention === "worked_example" || intervention === "walkthrough") return "explainer";
  return "reasoning";
}

/**
 * Load live solo_outcomes and attribute each to a candidate "<slot>:<model>" using the model recorded in
 * attempt_submissions.model_slot_versions on the intervention submission. Delayed retention comes from the
 * learner's later cold attempts on the same template >= 3 days after the fresh solo.
 */
export async function loadLiveTransferData(
  sql: { <T>(strings: TemplateStringsArray, ...args: unknown[]): Promise<T> },
  costByCandidate: Record<string, number> = {},
): Promise<TransferFixtureFile> {
  const rows = await sql<LiveRow[]>`
    select so.topic, so.solved_fresh_solo, so.user_id,
           i.model_slot_versions as slot_versions, i.intervention,
           f.created_at as fresh_at, f.template_id
    from solo_outcomes so
    left join attempt_submissions i on i.id = so.intervention_submission_id
    left join attempt_submissions f on f.id = so.fresh_solo_submission_id
    where so.proctored = false`;
  const candidates = new Map<string, TransferCandidate>();
  const outcomes: TransferOutcomeRow[] = [];
  for (const r of rows) {
    if (!isCountedOutcomeTopic(r.topic)) continue;
    const slot = slotForIntervention(r.intervention);
    const model = r.slotVersions?.[slot] ?? r.slotVersions?.reasoning ?? r.slotVersions?.explainer ?? "unrecorded";
    const id = `${slot}:${model}`;
    if (!candidates.has(id)) {
      candidates.set(id, { id, slot, model, costPerInterventionUsd: costByCandidate[id] ?? 0.001 });
    }
    const delayedRechecks: DelayedRecheck[] = [];
    if (r.solvedFreshSolo === true && r.freshAt && r.templateId) {
      const later = await sql<{ isCorrect: boolean; solvedSolo: boolean; createdAt: Date }[]>`
        select a.is_correct, a.solved_solo, a.created_at from attempt_submissions a
        where a.user_id = ${r.userId} and a.template_id = ${r.templateId}
          and a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
          and a.intervention = 'none' and a.quiz_id is null
          and a.created_at >= ${new Date(new Date(r.freshAt).getTime() + DELAYED_RETENTION_MIN_DAYS * DAY_MS)}
        order by a.created_at asc limit 1`;
      for (const l of later) {
        delayedRechecks.push({
          passed: l.isCorrect && l.solvedSolo,
          daysAfter: (new Date(l.createdAt).getTime() - new Date(r.freshAt).getTime()) / DAY_MS,
          cold: true,
        });
      }
    }
    outcomes.push({ candidateId: id, topic: r.topic, solvedFreshSolo: r.solvedFreshSolo, delayedRechecks });
  }
  return { candidates: [...candidates.values()], outcomes };
}

function formatReport(r: TransferEvalReport): string {
  const lines = [
    `Algojua v5.1 closed-loop transfer eval (${r.source})`,
    "  ranked by composite transfer = fresh transfer x 0.6 + delayed retention x 0.4; transfer per dollar = composite / cost breaks near ties (within 3 points); chat length/engagement ignored",
  ];
  for (const c of r.candidates) {
    lines.push(
      `  #${c.rank} ${c.candidateId.padEnd(28)} n=${String(c.interventions).padStart(4)}  composite=${(c.compositeTransferScore * 100).toFixed(1)}%  fresh=${(c.freshSeedColdTransferRate * 100).toFixed(1)}%  delayed=${c.delayedRetentionRate === null ? "n/a" : `${(c.delayedRetentionRate * 100).toFixed(1)}%`} (n=${c.delayedRetentionChecks})  cost=$${c.costPerInterventionUsd}  per$=${c.transferPerDollar}`,
    );
  }
  lines.push(`  winner: ${r.winner ?? "none"}`);
  return lines.join("\n");
}

async function main(argv: string[]) {
  const json = argv.includes("--json");
  const fi = argv.indexOf("--fixtures");
  let data: TransferFixtureFile;
  let source: TransferEvalReport["source"] = "fixtures";
  let close: (() => Promise<void>) | null = null;
  if (argv.includes("--live-db")) {
    const { db } = await import("../src/lib/db");
    const sql = db();
    data = await loadLiveTransferData(sql as never);
    source = "live-db";
    close = () => sql.end();
  } else {
    data = loadTransferFixtures(fi >= 0 ? argv[fi + 1] : undefined);
  }
  const report = buildTransferEvalReport(data.candidates, data.outcomes, source);
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
  if (close) await close();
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
