import { describe, expect, it } from "vitest";
import {
  computeRetrievability,
  formatReviewWindow,
  isDueForRefresh,
  Rating,
  ratingToName,
  scheduleFsrsReview,
  scoreToFsrsRating,
  State,
} from "@/lib/adaptive/fsrs";
import { decide, DEFAULT_SETTINGS, type CatalogConcept, type ConceptState } from "@/lib/adaptive/policy";

const DAY = 86_400_000;
const BASE = new Date("2027-01-01T09:00:00Z");
const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY);

describe("FSRS forgetting-curve scheduler", () => {
  it("maps graded scores, hints, and speed to FSRS ratings", () => {
    expect(scoreToFsrsRating(0.2)).toBe(Rating.Again);
    expect(scoreToFsrsRating(0.49)).toBe(Rating.Again);
    expect(scoreToFsrsRating(0.65)).toBe(Rating.Hard);
    expect(scoreToFsrsRating(0.9, 2)).toBe(Rating.Hard);
    expect(scoreToFsrsRating(0.85, 0)).toBe(Rating.Good);
    expect(scoreToFsrsRating(0.98, 0, 15_000)).toBe(Rating.Easy);
    expect(scoreToFsrsRating(0.98, 0, 240_000)).toBe(Rating.Good);
    expect(ratingToName(Rating.Again)).toBe("again");
    expect(ratingToName(Rating.Easy)).toBe("easy");
  });

  it("grows stability and review interval on consecutive Good/Easy reviews", () => {
    const r1 = scheduleFsrsReview(null, Rating.Good, BASE);
    expect(r1.reps).toBe(1);
    expect(r1.lapses).toBe(0);
    expect(r1.stability).toBeGreaterThan(0);
    expect(r1.dueAt.getTime()).toBeGreaterThan(BASE.getTime());

    const r2 = scheduleFsrsReview(r1, Rating.Good, r1.dueAt);
    expect(r2.reps).toBe(2);
    expect(r2.stability).toBeGreaterThan(r1.stability);
    const interval1 = r1.dueAt.getTime() - BASE.getTime();
    const interval2 = r2.dueAt.getTime() - r1.dueAt.getTime();
    expect(interval2).toBeGreaterThan(interval1);

    const r3 = scheduleFsrsReview(r2, Rating.Easy, r2.dueAt);
    expect(r3.stability).toBeGreaterThan(r2.stability);
  });

  it("records a lapse and shortens the interval on Again", () => {
    const r1 = scheduleFsrsReview(null, Rating.Good, BASE);
    const r2 = scheduleFsrsReview(r1, Rating.Good, r1.dueAt);
    const prevInterval = r2.dueAt.getTime() - r1.dueAt.getTime();

    const lapsed = scheduleFsrsReview(r2, Rating.Again, r2.dueAt);
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.stability).toBeLessThan(r2.stability);
    const nextInterval = lapsed.dueAt.getTime() - r2.dueAt.getTime();
    expect(nextInterval).toBeLessThan(prevInterval);
  });

  it("decays retrievability over time and classifies refresh thresholds accurately", () => {
    expect(computeRetrievability(null, BASE)).toBeNull();
    expect(isDueForRefresh(null, BASE).status).toBe("new");

    const r1 = scheduleFsrsReview(null, Rating.Good, BASE);
    const atReview = computeRetrievability(r1, BASE);
    const after1Day = computeRetrievability(r1, addDays(BASE, 1));
    const after10Days = computeRetrievability(r1, addDays(BASE, 10));
    expect(atReview).toBe(1);
    expect(after1Day!).toBeLessThan(1);
    expect(after10Days!).toBeLessThan(after1Day!);

    const fresh = isDueForRefresh(r1, addDays(BASE, 0.2), 0.85);
    expect(fresh.due).toBe(false);
    expect(fresh.status).toBe("fresh");

    const overdue = isDueForRefresh(r1, addDays(r1.dueAt, 2), 0.85);
    expect(overdue.due).toBe(true);
    expect(overdue.status).toBe("due");
    expect(overdue.label).toBe("Due now");
    expect(formatReviewWindow(r1.dueAt, addDays(r1.dueAt, 1))).toBe("Due now");
    expect(formatReviewWindow(addDays(BASE, 4), BASE)).toBe("In 4 days");
  });

  it("policy.ts prioritizes a previously learned concept whose FSRS recall is fading", () => {
    const catalog: CatalogConcept[] = [
      { key: "derivatives", label: "Derivatives", order: 0, docId: "d1", docTitle: "Calculus", lesson: { setId: "w1", section: 0, parts: 2, hasLab: false }, questions: 5 },
      { key: "integrals", label: "Integrals", order: 1, docId: "d1", docTitle: "Calculus", lesson: { setId: "w1", section: 1, parts: 2, hasLab: false }, questions: 5 },
    ];
    const fsrsInit = scheduleFsrsReview(null, Rating.Good, BASE);
    const now = addDays(fsrsInit.dueAt, 3);
    const fadingState: ConceptState = {
      key: "derivatives",
      label: "Derivatives",
      theta: 0.4,
      delta: 1.0,
      attempts: 3,
      asked: 0,
      lastOutcome: 1,
      lastSeenAt: BASE,
      intervalDays: 10,
      nextReviewAt: addDays(now, 5), // legacy timer not due yet, but FSRS IS fading!
      misconception: null,
      repeatWrong: 0,
      wrongStreak: 0,
      correct: 3,
      wrong: 0,
      graded: 3,
      hardOrMedium: 1,
      last3: [1, 1, 1],
      firstAt: BASE,
      fsrs: fsrsInit,
    };

    const decision = decide({
      catalog,
      states: [fadingState],
      settings: DEFAULT_SETTINGS,
      today: { reteaches: {}, taken: {} },
      now,
    });

    expect(decision.chosen.kind).toBe("review");
    expect(decision.chosen.concepts).toContain("derivatives");
    expect(decision.chosen.why).toContain("recall is fading");
    expect(decision.chosen.retention?.status).toBe("due");
  });

  it("handles future lastReviewAt (clock skew) and sub-minimum stability without throwing", () => {
    const future = addDays(BASE, 365);
    const skewed = scheduleFsrsReview(
      { stability: 1e-12, difficulty: 10, reps: 1, lapses: 0, state: State.Review, dueAt: BASE, lastReviewAt: future },
      Rating.Good,
      BASE,
    );
    expect(Number.isFinite(skewed.stability)).toBe(true);
    expect(skewed.stability).toBeGreaterThan(0);
    expect(skewed.difficulty).toBeGreaterThanOrEqual(1);
    expect(skewed.difficulty).toBeLessThanOrEqual(10);
    expect(Number.isFinite(skewed.dueAt.getTime())).toBe(true);
  });
});
