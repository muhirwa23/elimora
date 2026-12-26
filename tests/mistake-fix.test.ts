import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import {
  generateDeterministicMistakeExercise,
  generateMistakeExercise,
  gradeMistakeFix,
  MIN_EXPLANATION_LENGTH,
  sanitizeMistakeExercise,
} from "@/lib/adaptive/mistake-fix";
import { canRecommendFixMistake, decide, DEFAULT_SETTINGS, type CatalogConcept, type ConceptState } from "@/lib/adaptive/policy";
import { Rating, scheduleFsrsReview } from "@/lib/adaptive/fsrs";

const DAY = 86_400_000;
const NOW = new Date("2027-01-15T10:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);

function makeState(overrides: Partial<ConceptState> = {}): ConceptState {
  return {
    key: "fractions",
    label: "Fractions",
    theta: 0.2,
    delta: 0.4,
    attempts: 2,
    asked: 0,
    lastOutcome: 0,
    lastSeenAt: daysAgo(2),
    intervalDays: 2,
    nextReviewAt: daysAgo(-1),
    misconception: "Added denominators directly instead of finding a common denominator",
    misconceptionAt: daysAgo(2),
    repeatWrong: 0,
    wrongStreak: 1,
    correct: 1,
    wrong: 1,
    graded: 2,
    hardOrMedium: 1,
    last3: [0, 1],
    firstAt: daysAgo(4),
    ...overrides,
  };
}

describe("Fix the Tutor's Mistake gating, generator, and grader", () => {
  it("never recommends fix_mistake to a beginner (0 attempts) or when misconception is empty", () => {
    expect(canRecommendFixMistake(makeState({ attempts: 0 }), NOW)).toBe(false);
    expect(canRecommendFixMistake(makeState({ misconception: null }), NOW)).toBe(false);
    expect(canRecommendFixMistake(makeState({ misconception: "   " }), NOW)).toBe(false);
    expect(canRecommendFixMistake(makeState({ misconceptionAt: daysAgo(30) }), NOW)).toBe(false);
    expect(canRecommendFixMistake(makeState(), NOW)).toBe(true);
  });

  it("prioritizes fix_mistake in policy.ts when a concept has a recorded misconception and fading FSRS recall", () => {
    const catalog: CatalogConcept[] = [
      { key: "fractions", label: "Fractions", order: 0, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 0, parts: 2, hasLab: false }, questions: 5 },
      { key: "decimals", label: "Decimals", order: 1, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 1, parts: 2, hasLab: false }, questions: 5 },
    ];
    const fsrsState = scheduleFsrsReview(null, Rating.Good, daysAgo(12));
    const st = makeState({ fsrs: fsrsState, lastOutcome: 1 });
    const decision = decide({
      catalog,
      states: [st],
      settings: DEFAULT_SETTINGS,
      today: { reteaches: {}, taken: {} },
      now: NOW,
    });
    expect(decision.chosen.kind).toBe("fix_mistake");
    expect(decision.chosen.action).toEqual({ type: "fix_mistake", concept: "fractions", conceptLabel: "Fractions" });
  });

  it("deterministic generator builds a valid exercise and sanitized payload never leaks the answer", async () => {
    const ex = await generateMistakeExercise({
      conceptName: "Fractions",
      misconception: "Added denominators directly instead of finding a common denominator",
      difficulty: "medium",
    });
    expect(ex.steps.length).toBeGreaterThanOrEqual(3);
    expect(ex.steps.length).toBeLessThanOrEqual(4);
    expect(ex.errorStepIndex).toBeGreaterThanOrEqual(0);
    expect(ex.errorStepIndex).toBeLessThan(ex.steps.length);
    expect(ex.correctStep.length).toBeGreaterThan(10);
    expect(ex.expectedReasoning.length).toBeGreaterThan(10);

    const pub = sanitizeMistakeExercise("ex-123", ex);
    expect(pub.id).toBe("ex-123");
    expect(pub.steps).toHaveLength(ex.steps.length);
    expect("errorStepIndex" in pub).toBe(false);
    expect("correctStep" in pub).toBe(false);
    expect("expectedReasoning" in pub).toBe(false);
  });

  it("enforces the self-explanation rule (rejects empty or trivial explanations)", async () => {
    const ex = generateDeterministicMistakeExercise({
      conceptName: "Fractions",
      misconception: "Added denominators directly instead of finding a common denominator",
    });
    await expect(
      gradeMistakeFix({
        exercise: ex,
        selectedStepIndex: ex.errorStepIndex,
        explanation: "wrong",
      }),
    ).rejects.toThrow(new RegExp(String(MIN_EXPLANATION_LENGTH)));
  });

  it("passes a correct step + clear self-explanation and fails a wrong step while returning contrasting correct step", async () => {
    const ex = generateDeterministicMistakeExercise({
      conceptName: "Fractions",
      misconception: "Added denominators directly instead of finding a common denominator",
    });

    const good = await gradeMistakeFix({
      exercise: ex,
      selectedStepIndex: ex.errorStepIndex,
      explanation: "This step is wrong because it added denominators directly instead of finding a common denominator for fractions.",
    });
    expect(good.stepCorrect).toBe(true);
    expect(good.passed).toBe(true);
    expect(good.verdict).toBe("pass");
    expect(good.eloScore).toBeGreaterThanOrEqual(0.75);
    expect(good.contrastingCorrectStep).toBe(ex.correctStep);
    expect([Rating.Good, Rating.Easy]).toContain(good.fsrsRating);

    const wrongIdx = ex.errorStepIndex === 0 ? 1 : 0;
    const bad = await gradeMistakeFix({
      exercise: ex,
      selectedStepIndex: wrongIdx,
      explanation: "I think this step is wrong because the tutor skipped the setup.",
    });
    expect(bad.stepCorrect).toBe(false);
    expect(bad.passed).toBe(false);
    expect(bad.verdict).toBe("try_again");
    expect(bad.fsrsRating).toBe(Rating.Again);
    expect(bad.contrastingCorrectStep).toBe(ex.correctStep);
  });

  it("does not overshadow lessons when the student already answered right and FSRS recall is still fresh", () => {
    const catalog: CatalogConcept[] = [
      { key: "fractions", label: "Fractions", order: 0, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 0, parts: 2, hasLab: false }, questions: 5 },
      { key: "decimals", label: "Decimals", order: 1, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 1, parts: 2, hasLab: false }, questions: 5 },
    ];
    // Just reviewed today with Rating.Easy -> FSRS is fresh (not due) and lastOutcome is right (not an active mistake).
    const freshFsrs = scheduleFsrsReview(null, Rating.Easy, daysAgo(0));
    const st = makeState({ fsrs: freshFsrs, lastOutcome: 1, wrongStreak: 0, theta: 0.9, delta: 0.2 });
    const decision = decide({
      catalog,
      states: [st],
      settings: DEFAULT_SETTINGS,
      today: { reteaches: {}, taken: {} },
      now: NOW,
    });
    expect(decision.chosen.kind).not.toBe("fix_mistake");

    // In follow mode, even when FSRS is due, a non-active mistake should stay below the next lecturer-ordered lesson (75).
    const dueFsrs = scheduleFsrsReview(null, Rating.Good, daysAgo(12));
    const followCatalog: CatalogConcept[] = [
      { key: "fractions", label: "Fractions", order: 0, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 0, parts: 2, hasLab: false }, questions: 0 },
      { key: "decimals", label: "Decimals", order: 1, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 1, parts: 2, hasLab: false }, questions: 5 },
    ];
    const followDecision = decide({
      catalog: followCatalog,
      states: [makeState({ fsrs: dueFsrs, lastOutcome: 1, wrongStreak: 0 })],
      settings: { ...DEFAULT_SETTINGS, mode: "follow" },
      today: { reteaches: {}, taken: {} },
      now: NOW,
    });
    expect(followDecision.chosen.kind).toBe("lesson");
  });

  it("uses neutral voice across all deterministic fallback steps without telegraphing the flawed step", () => {
    const ex = generateDeterministicMistakeExercise({
      conceptName: "Fractions",
      misconception: "Added denominators directly instead of finding a common denominator",
    });
    expect(ex.steps).toHaveLength(4);
    for (const step of ex.steps) {
      expect(step.work.toLowerCase()).not.toContain("tutor's move");
      expect(step.work.toLowerCase()).not.toContain("without checking");
      expect(step.work.toLowerCase()).not.toContain("mistake");
      expect(step.work.toLowerCase()).not.toContain("wrong");
    }
  });
});

describe("auth proxy redirect query preservation", () => {
  it("preserves pathname and query params (e.g. ?mode=fix-mistake) in ?next= when redirecting unauthenticated users", () => {
    const req = new NextRequest("https://algojua.test/app/spaces/sp-123/practice?mode=fix-mistake&concept=fractions");
    const res = proxy(req);
    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toBeTruthy();
    const redirectUrl = new URL(location!);
    expect(redirectUrl.pathname).toBe("/login");
    expect(redirectUrl.searchParams.get("next")).toBe("/app/spaces/sp-123/practice?mode=fix-mistake&concept=fractions");
  });

  it("redirects /institution and /platform routes with query params to their respective login pages", () => {
    const inst = new URL(proxy(new NextRequest("https://algojua.test/institution/courses?tab=active")).headers.get("location")!);
    expect(inst.pathname).toBe("/institution/login");
    expect(inst.searchParams.get("next")).toBe("/institution/courses?tab=active");

    const plat = new URL(proxy(new NextRequest("https://algojua.test/platform/institutions?filter=trial")).headers.get("location")!);
    expect(plat.pathname).toBe("/platform/login");
    expect(plat.searchParams.get("next")).toBe("/platform/institutions?filter=trial");
  });
});
