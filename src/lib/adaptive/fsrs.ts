// FSRS forgetting-curve scheduling alongside the Elo mastery model.
// Elo estimates mastery and question difficulty; FSRS schedules *when* a concept is about to fade in memory.
// Pure, deterministic wrapper over ts-fsrs (no random fuzzing, no DB calls) so every rule is unit tested.
import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type Card,
  type Grade,
} from "ts-fsrs";

export { Rating, State };

export type FsrsRating = Grade;
export type FsrsRatingName = "again" | "hard" | "good" | "easy";

export interface FsrsState {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: number;
  dueAt: Date;
  lastReviewAt: Date | null;
}

export interface FsrsRefreshStatus {
  due: boolean;
  retrievability: number | null;
  status: "new" | "due" | "fading" | "fresh";
  label: string;
  nextReviewInDays: number | null;
}

const DAY_MS = 86_400_000;

/**
 * Deterministic concept-level FSRS scheduler:
 * - enable_short_term: false -> schedules in day-scale intervals rather than 10-minute flashcard steps
 * - enable_fuzz: false -> reproducible intervals for tests and predictable UI copy
 * - request_retention: 0.9 -> schedules a refresh before recall drops below ~90%
 */
const scheduler = fsrs(
  generatorParameters({
    enable_short_term: false,
    enable_fuzz: false,
    request_retention: 0.9,
  }),
);

function finiteOr(v: number | null | undefined, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function toDate(v: Date | string | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
}

function toCard(prev: Partial<FsrsState> | null | undefined, now: Date): Card {
  const stability = finiteOr(prev?.stability, 0);
  const lastReview = toDate(prev?.lastReviewAt);
  if (!prev || stability <= 0 || !lastReview) {
    return createEmptyCard(now);
  }
  const effectiveLastReview = lastReview.getTime() > now.getTime() ? now : lastReview;
  const due = toDate(prev.dueAt) ?? now;
  const elapsedDays = Math.max(0, (now.getTime() - effectiveLastReview.getTime()) / DAY_MS);
  const scheduledDays = Math.max(0, (due.getTime() - effectiveLastReview.getTime()) / DAY_MS);
  const rawState = prev.state ?? State.Review;
  const cardState: State =
    rawState === State.New || rawState === State.Learning || rawState === State.Review || rawState === State.Relearning
      ? rawState
      : State.Review;
  return {
    due,
    stability: Math.max(0.01, stability),
    difficulty: Math.min(10, Math.max(1, finiteOr(prev.difficulty, 5))),
    elapsed_days: elapsedDays,
    scheduled_days: scheduledDays,
    learning_steps: 0,
    reps: Math.max(0, Math.floor(finiteOr(prev.reps, 0))),
    lapses: Math.max(0, Math.floor(finiteOr(prev.lapses, 0))),
    state: cardState,
    last_review: effectiveLastReview,
  };
}

/**
 * Maps a graded outcome (0..1), optional hints used, and optional response time to an FSRS grade.
 * - score < 0.50 -> Again (lapse / needs relearning)
 * - score < 0.75 or >= 2 hints -> Hard
 * - score >= 0.95 with 0 hints and reasonable speed -> Easy
 * - otherwise -> Good
 */
export function scoreToFsrsRating(score: number, hintsUsed = 0, elapsedMs?: number): FsrsRating {
  const s = Math.max(0, Math.min(1, finiteOr(score, 0)));
  const hints = Math.max(0, Math.floor(finiteOr(hintsUsed, 0)));
  if (s < 0.5) return Rating.Again;
  if (s < 0.75 || hints >= 2) return Rating.Hard;
  const slow = typeof elapsedMs === "number" && Number.isFinite(elapsedMs) && elapsedMs > 180_000;
  if (s >= 0.95 && hints === 0 && !slow) return Rating.Easy;
  return Rating.Good;
}

export function ratingToName(rating: FsrsRating): FsrsRatingName {
  if (rating === Rating.Again) return "again";
  if (rating === Rating.Hard) return "hard";
  if (rating === Rating.Easy) return "easy";
  return "good";
}

/** Advances a concept's FSRS memory state given the latest review rating and timestamp. */
export function scheduleFsrsReview(
  prevState: Partial<FsrsState> | null | undefined,
  rating: FsrsRating,
  now: Date = new Date(),
): FsrsState {
  const card = toCard(prevState, now);
  const { card: next } = scheduler.next(card, now, rating);
  return {
    stability: Math.max(0.01, finiteOr(next.stability, 1)),
    difficulty: Math.min(10, Math.max(1, finiteOr(next.difficulty, 5))),
    reps: Math.max(0, Math.floor(finiteOr(next.reps, 1))),
    lapses: Math.max(0, Math.floor(finiteOr(next.lapses, 0))),
    state: next.state,
    dueAt: toDate(next.due) ?? new Date(now.getTime() + DAY_MS),
    lastReviewAt: now,
  };
}

/**
 * Current probability of recall (0..1) under the FSRS forgetting curve.
 * Returns null if the concept has never been scheduled/reviewed with FSRS.
 */
export function computeRetrievability(
  state: Partial<FsrsState> | null | undefined,
  now: Date = new Date(),
): number | null {
  const stability = finiteOr(state?.stability, 0);
  const lastReview = toDate(state?.lastReviewAt);
  if (!state || stability <= 0 || !lastReview) return null;
  if (now.getTime() <= lastReview.getTime()) return 1;
  const card = toCard(state, now);
  const r = scheduler.get_retrievability(card, now, false);
  if (!Number.isFinite(r)) return null;
  return Math.max(0, Math.min(1, r));
}

/**
 * Evaluates whether a concept is due for a memory refresh based on its FSRS retrievability and due date.
 */
export function isDueForRefresh(
  state: Partial<FsrsState> | null | undefined,
  now: Date = new Date(),
  threshold = 0.85,
): FsrsRefreshStatus {
  const r = computeRetrievability(state, now);
  if (r === null) {
    return { due: false, retrievability: null, status: "new", label: "Not yet scheduled", nextReviewInDays: null };
  }
  const dueAt = toDate(state?.dueAt);
  const nextReviewInDays = dueAt ? Math.round(((dueAt.getTime() - now.getTime()) / DAY_MS) * 10) / 10 : null;
  const pastDue = dueAt !== null && dueAt.getTime() <= now.getTime();
  if (pastDue || r < Math.max(0.5, threshold - 0.1)) {
    return { due: true, retrievability: r, status: "due", label: "Due now", nextReviewInDays };
  }
  if (r < threshold) {
    return { due: true, retrievability: r, status: "fading", label: "Fading soon", nextReviewInDays };
  }
  return { due: false, retrievability: r, status: "fresh", label: "Fresh", nextReviewInDays };
}

/** Plain-English next review window for UI badges (e.g. "Due now", "In 3 days", "In 2 weeks"). */
export function formatReviewWindow(dueAt: Date | string | null | undefined, now: Date = new Date()): string {
  const d = toDate(dueAt);
  if (!d) return "Not scheduled";
  const diffDays = (d.getTime() - now.getTime()) / DAY_MS;
  if (diffDays <= 0) return "Due now";
  if (diffDays < 1) {
    const hrs = Math.max(1, Math.round(diffDays * 24));
    return hrs === 1 ? "In 1 hour" : "In " + hrs + " hours";
  }
  const days = Math.round(diffDays);
  if (days === 1) return "In 1 day";
  if (days < 14) return "In " + days + " days";
  const weeks = Math.round(days / 7);
  if (weeks < 8) return weeks === 1 ? "In 1 week" : "In " + weeks + " weeks";
  const months = Math.round(days / 30);
  return months === 1 ? "In 1 month" : "In " + months + " months";
}
