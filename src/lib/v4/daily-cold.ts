/**
 * Algojua v5.1 Sprint 4 — competence-first rigor + retention.
 *
 *  - getColdSolveProgress: this week vs last week cold-solve results within the same method family
 *    and difficulty band. A comparison is only shown when both weeks have >= 5 cold attempts.
 *  - calibrateTargetDifficulty: productive-struggle calibration toward ~75–85% cold solo success.
 *  - buildDailyColdSession: a bounded 3–5 problem (~10 minute) cold session that prioritises due
 *    FSRS re-checks, with a gentle 3-problem comeback after >= 7 days of inactivity.
 *
 * Zero new tables: reads attempt_submissions, mastery_records, problem_templates and solo_outcomes.
 * No streaks, badges, certificates, points or backlog counts anywhere in the copy.
 */

import { db } from "@/lib/db";
import { issueDailyColdToken } from "@/lib/v4/tokens";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant, listEngineTemplates } from "@/lib/v4/sympy";
import {
  COLD_RECHECK_SECONDS,
  DAY_MS,
  computeFsrsNextRecheck,
  type ColdReview,
  type ScaffoldingFadeLevel,
} from "@/lib/v4/fsrs-retention";

export const SELF_TESTED_LABEL = "Self-tested, not proctored";
export const MIN_COLD_ATTEMPTS_PER_PERIOD = 5;
export const DAILY_COLD_MIN_ITEMS = 3;
export const DAILY_COLD_MAX_ITEMS = 5;
export const DAILY_COLD_TARGET_ITEMS = 4;
export const DAILY_COLD_TARGET_MINUTES = 10;
export const COMEBACK_INACTIVE_DAYS = 7;
export const COMEBACK_ITEMS = 3;
export const DONE_FOR_TODAY = "Done for today";
export const COMEBACK_MESSAGE = "Welcome back — here's a short 3-problem warm-up from your due re-checks.";
/** Comeback warm-up padded with calibrated cold practice because fewer than 3 re-checks are due. */
export const COMEBACK_MESSAGE_PADDED = "Welcome back — here's a short 3-problem warm-up starting with your due re-checks.";
/** Comeback warm-up with no due re-checks at all. */
export const COMEBACK_MESSAGE_NO_DUE = "Welcome back — here's a short 3-problem warm-up to get back into rhythm.";

/** Accurate comeback copy for how many of the warm-up problems are due re-checks. */
export function comebackMessage(dueRecheckCount: number, itemCount: number = COMEBACK_ITEMS): string {
  if (dueRecheckCount <= 0) return COMEBACK_MESSAGE_NO_DUE;
  if (dueRecheckCount < Math.min(COMEBACK_ITEMS, itemCount)) return COMEBACK_MESSAGE_PADDED;
  return COMEBACK_MESSAGE;
}
export const DAILY_COLD_FLOW = "daily_cold" as const;

export const TARGET_SUCCESS_START = 0.8;
export const PRODUCTIVE_MIN = 0.75;
export const PRODUCTIVE_MAX = 0.85;

export type DifficultyBand = "foundation" | "standard" | "stretch";

/** Template difficulty is 1–3 (default 2): 1 = foundation, 2 = standard, >= 3 = stretch. */
export function difficultyBandOf(difficulty: number | null | undefined): DifficultyBand {
  const d = typeof difficulty === "number" && Number.isFinite(difficulty) ? difficulty : 2;
  if (d <= 1) return "foundation";
  if (d >= 3) return "stretch";
  return "standard";
}

function round(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/* ------------------------------------------------------------------ */
/* Cold-solve progress                                                 */
/* ------------------------------------------------------------------ */

export type ColdTrend = "up" | "flat" | "down";

export interface ColdSolveComparison {
  methodFamily: string;
  difficultyBand: DifficultyBand;
  thisWeekCount: number;
  thisWeekSolved: number;
  lastWeekCount: number;
  lastWeekSolved: number;
  minRequired: number;
  displayReady: boolean;
  trend: ColdTrend | null;
  summary: string;
}

export interface ColdSolveProgress {
  label: typeof SELF_TESTED_LABEL;
  minRequired: number;
  thisWeekCount: number;
  lastWeekCount: number;
  comparisons: ColdSolveComparison[];
  summary: string;
}

interface ColdRow {
  family: string;
  difficulty: number;
  isCorrect: boolean;
  solvedSolo: boolean;
  createdAt: Date;
}

/** Neutral, matter-of-fact copy for one same-family, same-band comparison. */
export function coldComparisonSummary(c: {
  displayReady: boolean;
  trend: ColdTrend | null;
  thisWeekCount: number;
  thisWeekSolved: number;
  lastWeekCount: number;
  lastWeekSolved: number;
}): string {
  if (!c.displayReady) {
    return `Not enough cold attempts yet for a fair comparison (${c.thisWeekCount} this week, ${c.lastWeekCount} last week; ${MIN_COLD_ATTEMPTS_PER_PERIOD} in each week are needed).`;
  }
  const tw = `${c.thisWeekSolved}/${c.thisWeekCount} cold`;
  const lw = `${c.lastWeekSolved}/${c.lastWeekCount} cold`;
  if (c.trend === "flat") return `Steady at ${tw} this week (${lw} last week).`;
  if (c.trend === "up") return `${tw} this week vs ${lw} last week.`;
  return `${tw} this week vs ${lw} last week — a fresh mixed check can help sharpen recall.`;
}

/** Pure aggregation of cold rows into same-family, same-band weekly comparisons. */
export function summarizeColdSolveProgress(rows: ColdRow[], now: Date = new Date()): ColdSolveProgress {
  const weekAgo = now.getTime() - 7 * DAY_MS;
  const twoWeeksAgo = now.getTime() - 14 * DAY_MS;
  const groups = new Map<string, { family: string; band: DifficultyBand; tw: number; twOk: number; lw: number; lwOk: number }>();
  let thisWeekCount = 0;
  let lastWeekCount = 0;
  for (const r of rows) {
    const t = new Date(r.createdAt).getTime();
    if (t <= twoWeeksAgo || t > now.getTime()) continue;
    const band = difficultyBandOf(r.difficulty);
    const key = r.family + "\u0000" + band;
    const g = groups.get(key) ?? { family: r.family, band, tw: 0, twOk: 0, lw: 0, lwOk: 0 };
    const ok = r.isCorrect === true && r.solvedSolo === true;
    if (t > weekAgo) {
      g.tw++;
      if (ok) g.twOk++;
      thisWeekCount++;
    } else {
      g.lw++;
      if (ok) g.lwOk++;
      lastWeekCount++;
    }
    groups.set(key, g);
  }
  const comparisons: ColdSolveComparison[] = [...groups.values()]
    .sort((a, b) => a.family.localeCompare(b.family) || a.band.localeCompare(b.band))
    .map((g) => {
      const displayReady = g.tw >= MIN_COLD_ATTEMPTS_PER_PERIOD && g.lw >= MIN_COLD_ATTEMPTS_PER_PERIOD;
      let trend: ColdTrend | null = null;
      if (displayReady) {
        const a = g.twOk / g.tw;
        const b = g.lwOk / g.lw;
        trend = Math.abs(a - b) < 1e-9 ? "flat" : a > b ? "up" : "down";
      }
      const base = {
        displayReady,
        trend,
        thisWeekCount: g.tw,
        thisWeekSolved: g.twOk,
        lastWeekCount: g.lw,
        lastWeekSolved: g.lwOk,
      };
      return {
        methodFamily: g.family,
        difficultyBand: g.band,
        ...base,
        minRequired: MIN_COLD_ATTEMPTS_PER_PERIOD,
        summary: coldComparisonSummary(base),
      };
    });
  const ready = comparisons.filter((c) => c.displayReady);
  let summary: string;
  if (comparisons.length === 0) {
    summary = "No cold attempts in the last two weeks yet. A short daily cold session starts building this picture.";
  } else if (ready.length === 0) {
    summary = `${thisWeekCount} cold ${thisWeekCount === 1 ? "attempt" : "attempts"} this week and ${lastWeekCount} last week. Comparisons appear once a method has at least ${MIN_COLD_ATTEMPTS_PER_PERIOD} cold attempts in each week.`;
  } else {
    summary = ready.map((c) => c.summary).join(" ");
  }
  return {
    label: SELF_TESTED_LABEL,
    minRequired: MIN_COLD_ATTEMPTS_PER_PERIOD,
    thisWeekCount,
    lastWeekCount,
    comparisons,
    summary,
  };
}

/**
 * Cold-solve progress for the last 7 days vs days 8–14, grouped by the same method family and
 * difficulty band. Cold only: no hint, isomorphic example, walkthrough, intervention or proctored quiz.
 */
export async function getColdSolveProgress(userId: string, now: Date = new Date()): Promise<ColdSolveProgress> {
  const rows = await db()<ColdRow[]>`
    select coalesce(t.method_family, t.topic) as family, t.difficulty, a.is_correct, a.solved_solo, a.created_at
    from attempt_submissions a
    join problem_templates t on t.id = a.template_id
    where a.user_id = ${userId}
      and a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
      and a.intervention = 'none' and a.quiz_id is null
      and a.created_at > ${new Date(now.getTime() - 14 * DAY_MS)} and a.created_at <= ${now}
    order by a.created_at asc`;
  return summarizeColdSolveProgress(rows, now);
}

/* ------------------------------------------------------------------ */
/* Productive-struggle difficulty calibration                          */
/* ------------------------------------------------------------------ */

export interface DifficultyCalibration {
  targetSuccessRate: number;
  observedColdRate: number | null;
  recommendedBand: DifficultyBand;
  sampleSize: number;
}

export function calibrateFromRates(input: {
  coldAttempts: number;
  coldSolved: number;
  freshSoloOutcomes: number;
  freshSoloSolved: number;
}): DifficultyCalibration {
  const n = input.coldAttempts + input.freshSoloOutcomes;
  if (n === 0) {
    return { targetSuccessRate: TARGET_SUCCESS_START, observedColdRate: null, recommendedBand: "standard", sampleSize: 0 };
  }
  const observed = (input.coldSolved + input.freshSoloSolved) / n;
  // Small samples stay close to the 0.80 start; larger samples let the target drift inside 0.75–0.85.
  const weight = n / (n + 10);
  const target = clamp(TARGET_SUCCESS_START + (observed - TARGET_SUCCESS_START) * weight * 0.5, PRODUCTIVE_MIN, PRODUCTIVE_MAX);
  const recommendedBand: DifficultyBand = observed > PRODUCTIVE_MAX ? "stretch" : observed < PRODUCTIVE_MIN ? "foundation" : "standard";
  return { targetSuccessRate: round(target), observedColdRate: round(observed), recommendedBand, sampleSize: n };
}

/** Rolling-window (last 30 days, up to 40 cold attempts) productive-struggle calibration. */
export async function calibrateTargetDifficulty(
  userId: string,
  templateId?: string | null,
  now: Date = new Date(),
): Promise<DifficultyCalibration> {
  const sql = db();
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const tpl = templateId ?? null;
  const [cold] = await sql<{ n: number; ok: number }[]>`
    select count(*)::int as n, count(*) filter (where a.is_correct and a.solved_solo)::int as ok
    from (
      select a.is_correct, a.solved_solo
      from attempt_submissions a
      where a.user_id = ${userId}
        and a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
        and a.intervention = 'none' and a.quiz_id is null
        and a.created_at > ${since} and a.created_at <= ${now}
        and (${tpl}::text is null or a.template_id = ${tpl})
      order by a.created_at desc
      limit 40
    ) a`;
  const [solo] = await sql<{ n: number; ok: number }[]>`
    select count(*)::int as n, count(*) filter (where so.solved_fresh_solo)::int as ok
    from solo_outcomes so
    left join attempt_submissions f on f.id = so.fresh_solo_submission_id
    where so.user_id = ${userId}
      and so.solved_fresh_solo is not null
      and so.topic not like 'prereq\\_tuneup:%'
      and so.created_at > ${since} and so.created_at <= ${now}
      and (${tpl}::text is null or f.template_id = ${tpl})`;
  return calibrateFromRates({
    coldAttempts: cold?.n ?? 0,
    coldSolved: cold?.ok ?? 0,
    freshSoloOutcomes: solo?.n ?? 0,
    freshSoloSolved: solo?.ok ?? 0,
  });
}

/* ------------------------------------------------------------------ */
/* Daily cold session                                                  */
/* ------------------------------------------------------------------ */

export interface DailyColdItem {
  index: number;
  templateId: string;
  seed: number;
  prompt: string;
  answerKind: string;
  unit: string | null;
  source: "due_recheck" | "calibrated_practice";
  difficultyBand: DifficultyBand;
  dailyColdToken: string;
}

export interface DailyColdSession {
  enabled: true;
  flow: typeof DAILY_COLD_FLOW;
  isComeback: boolean;
  message: string;
  items: DailyColdItem[];
  itemCount: number;
  minItems: number;
  maxItems: number;
  estimatedMinutes: number;
  secondsPerItem: number;
  calibration: DifficultyCalibration;
  scaffoldingFadeLevel: ScaffoldingFadeLevel;
  completionMessage: typeof DONE_FOR_TODAY;
  label: typeof SELF_TESTED_LABEL;
}

interface TemplatePick {
  id: string;
  templateKey: string;
  syllabusCode: string;
  difficulty: number;
}

function seedFor(userId: string, templateId: string, now: Date, i: number): number {
  let h = 2166136261;
  const s = `${userId}|${templateId}|${Math.floor(now.getTime() / DAY_MS)}|${i}`;
  for (let k = 0; k < s.length; k++) {
    h ^= s.charCodeAt(k);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1_000_000;
}

/** Build the bounded daily cold session for a learner. */
export async function buildDailyColdSession(userId: string, now: Date = new Date()): Promise<DailyColdSession> {
  await ensureAlgojuaIpTemplatesSeeded();
  const sql = db();
  const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));

  const [{ lastAt } = { lastAt: null }] = await sql<{ lastAt: Date | null }[]>`
    select max(created_at) as last_at from attempt_submissions where user_id = ${userId}`;
  const isComeback = !!lastAt && now.getTime() - new Date(lastAt).getTime() >= COMEBACK_INACTIVE_DAYS * DAY_MS;

  // Due FSRS re-checks, most overdue first, mapped to a template the learner has practised on that syllabus code.
  const due = await sql<TemplatePick[]>`
    select distinct on (m.syllabus_code) t.id, t.template_key, t.syllabus_code, t.difficulty
    from mastery_records m
    join problem_templates t on t.syllabus_code = m.syllabus_code
    where m.user_id = ${userId} and m.recheck_due_at is not null and m.recheck_due_at <= ${now}
      and m.guided_concept_only = false
      and t.tier in ('algojua_ip', 'nesa_public')
    order by m.syllabus_code, m.recheck_due_at asc,
      (exists (select 1 from attempt_submissions a where a.user_id = ${userId} and a.template_id = t.id)) desc, t.id`;
  const dueOrdered = await sql<{ syllabusCode: string }[]>`
    select syllabus_code from mastery_records
    where user_id = ${userId} and recheck_due_at is not null and recheck_due_at <= ${now} and guided_concept_only = false
    order by recheck_due_at asc`;
  const dueRank = new Map(dueOrdered.map((d, i) => [d.syllabusCode, i]));
  const duePicks = due
    .filter((t) => engineKeys.has(t.templateKey))
    .sort((a, b) => (dueRank.get(a.syllabusCode) ?? 0) - (dueRank.get(b.syllabusCode) ?? 0));

  const calibration = await calibrateTargetDifficulty(userId, null, now);

  // Active templates: ones the learner practised recently, most recent first; then shared templates.
  const active = await sql<(TemplatePick & { lastAt: Date })[]>`
    select t.id, t.template_key, t.syllabus_code, t.difficulty, max(a.created_at) as last_at
    from attempt_submissions a
    join problem_templates t on t.id = a.template_id
    where a.user_id = ${userId} and t.tier in ('algojua_ip', 'nesa_public')
    group by t.id, t.template_key, t.syllabus_code, t.difficulty
    order by last_at desc
    limit 30`;
  let pool: TemplatePick[] = active.filter((t) => engineKeys.has(t.templateKey));
  if (pool.length < DAILY_COLD_MAX_ITEMS) {
    const shared = await sql<TemplatePick[]>`
      select id, template_key, syllabus_code, difficulty from problem_templates
      where tier in ('algojua_ip', 'nesa_public') order by syllabus_code, id limit 60`;
    const seen = new Set(pool.map((p) => p.id));
    pool = [...pool, ...shared.filter((t) => engineKeys.has(t.templateKey) && !seen.has(t.id))];
  }
  const band = calibration.recommendedBand;
  const inBand = pool.filter((t) => difficultyBandOf(t.difficulty) === band);
  const calibrated = [...inBand, ...pool.filter((t) => difficultyBandOf(t.difficulty) !== band)];

  const chosen: { pick: TemplatePick; source: DailyColdItem["source"] }[] = [];
  const usedTemplates = new Set<string>();
  const target = isComeback ? COMEBACK_ITEMS : DAILY_COLD_TARGET_ITEMS;
  for (const p of duePicks) {
    if (chosen.length >= target) break;
    if (usedTemplates.has(p.id)) continue;
    usedTemplates.add(p.id);
    chosen.push({ pick: p, source: "due_recheck" });
  }
  if (!isComeback || chosen.length < COMEBACK_ITEMS) {
    for (const p of calibrated) {
      if (chosen.length >= target) break;
      if (usedTemplates.has(p.id)) continue;
      usedTemplates.add(p.id);
      chosen.push({ pick: p, source: "calibrated_practice" });
    }
  }
  // Fewer distinct templates than the minimum: reuse templates with fresh seeds.
  let reuse = 0;
  while (chosen.length < DAILY_COLD_MIN_ITEMS && calibrated.length > 0 && reuse < 20) {
    const p = calibrated[reuse % calibrated.length];
    chosen.push({ pick: p, source: "calibrated_practice" });
    reuse++;
  }
  const bounded = chosen.slice(0, isComeback ? COMEBACK_ITEMS : DAILY_COLD_MAX_ITEMS);

  const items: DailyColdItem[] = [];
  for (let i = 0; i < bounded.length; i++) {
    const { pick, source } = bounded[i];
    const seed = seedFor(userId, pick.id, now, i);
    const variant = await generateVariant(pick.templateKey, seed);
    items.push({
      index: i,
      templateId: pick.id,
      seed,
      prompt: variant.promptLatex || variant.prompt,
      answerKind: variant.answerKind,
      unit: variant.unit ?? null,
      source,
      difficultyBand: difficultyBandOf(pick.difficulty),
      dailyColdToken: issueDailyColdToken({ userId, templateId: pick.id, seed }),
    });
  }

  // Overall scaffolding level from the learner's cold history across all syllabus codes.
  const history = await sql<{ createdAt: Date; isCorrect: boolean; solvedSolo: boolean }[]>`
    select a.created_at, a.is_correct, a.solved_solo from attempt_submissions a
    where a.user_id = ${userId}
      and a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
      and a.intervention = 'none' and a.quiz_id is null
    order by a.created_at asc limit 500`;
  const reviews: ColdReview[] = history.map((h) => ({ at: new Date(h.createdAt), correct: h.isCorrect && h.solvedSolo }));
  const fsrs = computeFsrsNextRecheck({ history: reviews, now });

  return {
    enabled: true,
    flow: DAILY_COLD_FLOW,
    isComeback,
    message: isComeback
      ? comebackMessage(items.filter((i) => i.source === "due_recheck").length, items.length)
      : `${items.length} cold ${items.length === 1 ? "problem" : "problems"}, about ${DAILY_COLD_TARGET_MINUTES} minutes. Solve each one on your own and see what you can do.`,
    items,
    itemCount: items.length,
    minItems: DAILY_COLD_MIN_ITEMS,
    maxItems: DAILY_COLD_MAX_ITEMS,
    estimatedMinutes: DAILY_COLD_TARGET_MINUTES,
    secondsPerItem: COLD_RECHECK_SECONDS,
    calibration,
    scaffoldingFadeLevel: fsrs.scaffoldingFadeLevel,
    completionMessage: DONE_FOR_TODAY,
    label: SELF_TESTED_LABEL,
  };
}
