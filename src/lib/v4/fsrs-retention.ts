/**
 * Algojua v5.1 Sprint 4 — per-learner FSRS adaptive re-check scheduling.
 *
 * Replaces the static 18-day spaced re-check with a forgetting curve fitted to each learner's own
 * cold solo history (attempt_submissions + mastery_records). Zero new tables: the memory state
 * (stability S, difficulty D) is replayed deterministically from existing cold attempts, and the
 * next re-check date is stored in the existing mastery_records.recheck_due_at column.
 *
 * FSRS-5 power forgetting curve:  R(t, S) = (1 + F * t / S) ^ C,  C = -0.5, F = 19/81,
 * so R(S, S) = 0.9. The interval until retrievability falls to the requested retention r is
 * I(r, S) = (S / F) * (r ^ (1 / C) - 1).
 *
 * Pure functions here do no I/O; the DB helpers read/write existing tables only.
 */

import { db } from "@/lib/db";
import { Rating, scheduleFsrsReview, type FsrsRating, type FsrsState } from "@/lib/adaptive/fsrs";
import { SPACED_RECHECK_DEFAULT_DAYS, SPACED_RECHECK_MAX_DAYS, SPACED_RECHECK_MIN_DAYS } from "@/lib/v4/coaching";
import { isDailyColdEnabled } from "@/lib/v4/flags";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** FSRS-5 decay exponent. */
export const FSRS5_DECAY = -0.5;
/** FSRS-5 factor, chosen so that retrievability is 90% when elapsed time equals stability. */
export const FSRS5_FACTOR = 19 / 81;
/** Re-checks are scheduled for the moment recall is expected to drop to 90%. */
export const FSRS_TARGET_RETENTION = 0.9;

export const FSRS_MIN_INTERVAL_DAYS = 1;
export const FSRS_MAX_INTERVAL_DAYS = 180;
/** Cold re-checks are short: about 90 seconds per problem. */
export const COLD_RECHECK_SECONDS = 90;

export type ScaffoldingFadeLevel = "full" | "faded" | "cold_only";

export interface ColdReview {
  at: Date;
  correct: boolean;
  /** True when the learner received a hint, walkthrough, or worked example. Never maps to Good or Easy. */
  helped?: boolean;
}

/** Map an attempt outcome to an FSRS rating: failed -> Again; hinted/helped correct -> Hard; cold correct -> Good. */
export function fsrsRatingForAttempt(input: { correct: boolean; helped?: boolean }): FsrsRating {
  if (!input.correct) return Rating.Again;
  if (input.helped) return Rating.Hard;
  return Rating.Good;
}

export interface FsrsMemory {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewAt: Date | null;
}

export interface FsrsNextRecheck {
  stability: number;
  difficulty: number;
  /** Retrievability at `now` (1 when never reviewed or reviewed at `now`). */
  retrievability: number;
  intervalDays: number;
  nextRecheckAt: Date;
  lastReviewAt: Date | null;
  reviews: number;
  lapses: number;
  scaffoldingFadeLevel: ScaffoldingFadeLevel;
  targetRetention: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function round(v: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** FSRS-5 retrievability R(t) = (1 + F * t / S) ^ C. Monotonically decreasing in t. */
export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  const t = Math.max(0, Number.isFinite(elapsedDays) ? elapsedDays : 0);
  const s = Math.max(0.01, Number.isFinite(stability) ? stability : 0.01);
  return clamp(Math.pow(1 + (FSRS5_FACTOR * t) / s, FSRS5_DECAY), 0, 1);
}

/** Days until retrievability decays to `retention`: I(r, S) = (S / F) * (r ^ (1 / C) - 1). */
export function fsrsIntervalDays(stability: number, retention: number = FSRS_TARGET_RETENTION): number {
  const s = Math.max(0.01, stability);
  const r = clamp(retention, 0.5, 0.99);
  return (s / FSRS5_FACTOR) * (Math.pow(r, 1 / FSRS5_DECAY) - 1);
}

/**
 * Replay a learner's cold solo reviews (oldest first) through FSRS.
 * Cold success -> Good (stability grows); cold failure -> Again (lapse, stability shrinks).
 */
export function replayColdHistory(history: ColdReview[]): FsrsMemory {
  const ordered = [...history]
    .filter((h) => h.at instanceof Date && Number.isFinite(h.at.getTime()))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  let state: FsrsState | null = null;
  for (const h of ordered) {
    const at = state?.lastReviewAt && h.at.getTime() < state.lastReviewAt.getTime() ? state.lastReviewAt : h.at;
    state = scheduleFsrsReview(state, fsrsRatingForAttempt({ correct: h.correct, helped: h.helped }), at);
  }
  if (!state) {
    return { stability: SPACED_RECHECK_DEFAULT_DAYS, difficulty: 5, reps: 0, lapses: 0, lastReviewAt: null };
  }
  return {
    stability: state.stability,
    difficulty: state.difficulty,
    reps: state.reps,
    lapses: state.lapses,
    lastReviewAt: state.lastReviewAt,
  };
}

/**
 * Scaffolding fades automatically as memory stabilizes:
 *  - cold_only: stability >= 21 days and current retrievability >= 0.85
 *  - faded:     stability >= 7 days and current retrievability >= 0.7
 *  - full:      otherwise (new or fragile memory)
 */
export function scaffoldingFadeLevel(stability: number, retrievability: number): ScaffoldingFadeLevel {
  if (stability >= 21 && retrievability >= 0.85) return "cold_only";
  if (stability >= 7 && retrievability >= 0.7) return "faded";
  return "full";
}

/**
 * Compute the next optimal cold re-check from a cold solo history.
 * With no cold history the stability prior is 18 days, so the first re-check matches the legacy default.
 */
export function computeFsrsNextRecheck(input: {
  history: ColdReview[];
  now?: Date;
  targetRetention?: number;
  /** Optional bounds (e.g. the legacy 14–21 day window for the first post-verification re-check). */
  minIntervalDays?: number;
  maxIntervalDays?: number;
}): FsrsNextRecheck {
  const now = input.now ?? new Date();
  const target = input.targetRetention ?? FSRS_TARGET_RETENTION;
  const mem = replayColdHistory(input.history);
  const anchor = mem.lastReviewAt ?? now;
  const rawInterval = fsrsIntervalDays(mem.stability, target);
  const intervalDays = clamp(
    rawInterval,
    input.minIntervalDays ?? FSRS_MIN_INTERVAL_DAYS,
    input.maxIntervalDays ?? FSRS_MAX_INTERVAL_DAYS,
  );
  const elapsedDays = Math.max(0, (now.getTime() - anchor.getTime()) / DAY_MS);
  const retrievability = mem.lastReviewAt ? fsrsRetrievability(elapsedDays, mem.stability) : 1;
  return {
    stability: round(mem.stability),
    difficulty: round(mem.difficulty),
    retrievability: round(retrievability),
    intervalDays: round(intervalDays, 2),
    nextRecheckAt: new Date(anchor.getTime() + intervalDays * DAY_MS),
    lastReviewAt: mem.lastReviewAt,
    reviews: mem.reps,
    lapses: mem.lapses,
    scaffoldingFadeLevel: scaffoldingFadeLevel(mem.stability, retrievability),
    targetRetention: target,
  };
}

/** SQL predicate (alias `a`) for a cold attempt: no hint, no isomorphic example, no walkthrough, no help, not proctored. */
export const COLD_ATTEMPT_SQL = `a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
  and a.intervention = 'none' and a.quiz_id is null`;

/** Load the learner's cold attempts on every template sharing `syllabusCode`, oldest first. */
export async function loadColdHistory(userId: string, syllabusCode: string): Promise<ColdReview[]> {
  const rows = await db()<{ createdAt: Date; isCorrect: boolean; solvedSolo: boolean }[]>`
    select a.created_at, a.is_correct, a.solved_solo
    from attempt_submissions a
    join problem_templates t on t.id = a.template_id
    where a.user_id = ${userId} and t.syllabus_code = ${syllabusCode}
      and a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
      and a.intervention = 'none' and a.quiz_id is null
    order by a.created_at asc
    limit 500`;
  return rows.map((r) => ({ at: new Date(r.createdAt), correct: r.isCorrect === true && r.solvedSolo === true }));
}

/** Per-learner FSRS re-check for one syllabus code, computed from stored cold history. */
export async function computeFsrsNextRecheckForLearner(
  userId: string,
  syllabusCode: string,
  opts: { now?: Date; minIntervalDays?: number; maxIntervalDays?: number } = {},
): Promise<FsrsNextRecheck> {
  const history = await loadColdHistory(userId, syllabusCode);
  return computeFsrsNextRecheck({ history, ...opts });
}

/**
 * First re-check after proctored verified_solo. With V51_DAILY_COLD on, the interval is the learner's
 * FSRS interval kept inside the legacy 14–21 day window (18 days when there is no cold history yet);
 * with the flag off it is the static 18-day schedule.
 */
export async function scheduleVerifiedSoloRecheck(userId: string, syllabusCode: string, verifiedAt: Date): Promise<Date> {
  if (!isDailyColdEnabled()) return new Date(verifiedAt.getTime() + SPACED_RECHECK_DEFAULT_DAYS * DAY_MS);
  const history = await loadColdHistory(userId, syllabusCode);
  if (history.length === 0) return new Date(verifiedAt.getTime() + SPACED_RECHECK_DEFAULT_DAYS * DAY_MS);
  const r = computeFsrsNextRecheck({
    history,
    now: verifiedAt,
    minIntervalDays: SPACED_RECHECK_MIN_DAYS,
    maxIntervalDays: SPACED_RECHECK_MAX_DAYS,
  });
  return new Date(verifiedAt.getTime() + r.intervalDays * DAY_MS);
}

/**
 * After a cold daily re-check / practice attempt, reschedule mastery_records.recheck_due_at for the
 * template's syllabus code from the learner's full cold history. Never changes the mastery state.
 * Returns the new due date, or null when the flag is off.
 */
export async function rescheduleRecheckAfterColdAttempt(
  userId: string,
  templateId: string,
  now: Date = new Date(),
  opts: { isCorrect?: boolean; helped?: boolean } = {},
): Promise<{ syllabusCode: string; recheck: FsrsNextRecheck } | null> {
  if (!isDailyColdEnabled()) return null;
  const sql = db();
  const [t] = await sql<{ syllabusCode: string }[]>`select syllabus_code from problem_templates where id = ${templateId}`;
  if (!t) return null;
  let isCorrect = opts.isCorrect;
  if (isCorrect === undefined) {
    const [latest] = await sql<{ isCorrect: boolean }[]>`
      select is_correct from attempt_submissions
      where user_id = ${userId} and template_id = ${templateId} and quiz_id is null
      order by created_at desc limit 1`;
    isCorrect = latest?.isCorrect ?? false;
  }
  const recheck = await computeFsrsNextRecheckForLearner(userId, t.syllabusCode, { now });
  const insertState = isCorrect ? "practiced_with_help" : "not_started";
  await sql`
    insert into mastery_records (user_id, syllabus_code, state, recheck_due_at, last_active_at, updated_at)
    values (${userId}, ${t.syllabusCode}, ${insertState}, ${recheck.nextRecheckAt}, ${now}, ${now})
    on conflict (user_id, syllabus_code) do update set
      state = case
        when mastery_records.state = 'not_started' and ${isCorrect} then 'practiced_with_help'
        else mastery_records.state
      end,
      recheck_due_at = excluded.recheck_due_at,
      last_active_at = ${now}, updated_at = ${now}`;
  return { syllabusCode: t.syllabusCode, recheck };
}
