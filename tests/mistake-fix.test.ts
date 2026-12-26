import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import type { CallMeta, ProviderConfig } from "@/lib/ai/provider";
import { HttpError } from "@/lib/http";
import {
  generateMistakeExercise,
  gradeMistakeFix,
  MIN_EXPLANATION_LENGTH,
  sanitizeMistakeExercise,
  type MistakeExercise,
} from "@/lib/adaptive/mistake-fix";
import { canRecommendFixMistake, decide, DEFAULT_SETTINGS, type CatalogConcept, type ConceptState } from "@/lib/adaptive/policy";
import { Rating, scheduleFsrsReview } from "@/lib/adaptive/fsrs";

const DAY = 86_400_000;
const NOW = new Date("2027-01-15T10:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);

const TEST_PROVIDER: ProviderConfig = {
  source: "environment",
  name: "Unit Test Provider",
  baseUrl: "https://unit-test.invalid/v1",
  apiKey: "test-key",
  models: [{ id: "test-model", label: "Test Model" }],
  defaultModel: "test-model",
  embeddingModel: null,
};

const TEST_META: CallMeta = {
  institutionId: null,
  userId: "u-test",
  purpose: "mistake_fix_test",
};

function makeExercise(): MistakeExercise {
  return {
    conceptKey: "fractions",
    conceptName: "Fractions",
    misconception: "Added denominators directly instead of finding a common denominator",
    difficulty: "medium",
    problem: "Compute 1/2 + 1/3 and simplify the result.",
    steps: [
      { index: 0, title: "Write the two fractions to add", work: "Start with 1/2 + 1/3." },
      { index: 1, title: "Combine the fractions", work: "Add numerators and denominators directly: (1 + 1)/(2 + 3) = 2/5." },
      { index: 2, title: "State the final simplified value", work: "Write the reduced answer as 2/5." },
    ],
    errorStepIndex: 1,
    correctStep: "Find the common denominator 6, rewrite as 3/6 + 2/6, and add only the numerators to get 5/6.",
    expectedReasoning: "You cannot add denominators when adding fractions; both fractions must share a common denominator first.",
  };
}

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

  it("throws 503 ai_unavailable when AI provider is missing or fails instead of serving hardcoded dummy exercises", async () => {
    await expect(
      generateMistakeExercise({
        conceptName: "Fractions",
        misconception: "Added denominators directly instead of finding a common denominator",
        difficulty: "medium",
        provider: null,
        meta: TEST_META,
      }),
    ).rejects.toMatchObject({ status: 503, code: "ai_unavailable" });

    await expect(
      generateMistakeExercise({
        conceptName: "Fractions",
        misconception: "Added denominators directly instead of finding a common denominator",
        difficulty: "medium",
        provider: TEST_PROVIDER,
        meta: TEST_META,
        completeJsonFn: async () => {
          throw new Error("upstream timeout");
        },
      }),
    ).rejects.toMatchObject({ status: 503, code: "ai_unavailable" });
  });

  it("generates an AI exercise cleanly and sanitized payload never leaks the answer", async () => {
    const mockAiResult = {
      problem: "Compute 1/2 + 1/3 and simplify the result.",
      steps: [
        { title: "Write the fractions", work: "Start with 1/2 + 1/3." },
        { title: "Combine the fractions", work: "Add numerators and denominators directly: (1 + 1)/(2 + 3) = 2/5." },
        { title: "Write the final answer", work: "Final simplified value is 2/5." },
      ],
      errorStepIndex: 1,
      correctStep: "Convert to a common denominator of 6: 3/6 + 2/6 = 5/6.",
      expectedReasoning: "Denominators cannot be added directly; convert both fractions to a common denominator first.",
    };

    const ex = await generateMistakeExercise({
      conceptName: "Fractions",
      misconception: "Added denominators directly instead of finding a common denominator",
      difficulty: "medium",
      provider: TEST_PROVIDER,
      meta: TEST_META,
      completeJsonFn: (async () => mockAiResult) as never,
    });
    expect(ex.steps).toHaveLength(3);
    expect(ex.errorStepIndex).toBe(1);
    expect(ex.correctStep).toBe(mockAiResult.correctStep);
    expect(ex.expectedReasoning).toBe(mockAiResult.expectedReasoning);

    const pub = sanitizeMistakeExercise("ex-123", ex);
    expect(pub.id).toBe("ex-123");
    expect(pub.steps).toHaveLength(ex.steps.length);
    expect("errorStepIndex" in pub).toBe(false);
    expect("correctStep" in pub).toBe(false);
    expect("expectedReasoning" in pub).toBe(false);
  });

  it("enforces the self-explanation rule (rejects empty or trivial explanations)", async () => {
    const ex = makeExercise();
    await expect(
      gradeMistakeFix({
        exercise: ex,
        selectedStepIndex: ex.errorStepIndex,
        explanation: "wrong",
        provider: TEST_PROVIDER,
        meta: TEST_META,
      }),
    ).rejects.toThrow(new RegExp(String(MIN_EXPLANATION_LENGTH)));
  });

  it("throws 503 ai_unavailable when grading a right step without AI or when AI grading fails", async () => {
    const ex = makeExercise();
    await expect(
      gradeMistakeFix({
        exercise: ex,
        selectedStepIndex: ex.errorStepIndex,
        explanation: "You cannot add denominators directly; find a common denominator first.",
        provider: null,
        meta: TEST_META,
      }),
    ).rejects.toBeInstanceOf(HttpError);

    await expect(
      gradeMistakeFix({
        exercise: ex,
        selectedStepIndex: ex.errorStepIndex,
        explanation: "You cannot add denominators directly; find a common denominator first.",
        provider: TEST_PROVIDER,
        meta: TEST_META,
        completeJsonFn: async () => {
          throw new Error("provider outage");
        },
      }),
    ).rejects.toMatchObject({ status: 503, code: "ai_unavailable" });
  });

  it("passes a correct step + clear AI-graded self-explanation and fails a wrong step while returning contrasting correct step", async () => {
    const ex = makeExercise();

    const good = await gradeMistakeFix({
      exercise: ex,
      selectedStepIndex: ex.errorStepIndex,
      explanation: "This step is wrong because it added denominators directly instead of finding a common denominator for fractions.",
      provider: TEST_PROVIDER,
      meta: TEST_META,
      completeJsonFn: (async () => ({
        explanationScore: 0.92,
        feedback: "Spot on — you identified why adding denominators fails and how to find a common denominator.",
      })) as never,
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
      provider: TEST_PROVIDER,
      meta: TEST_META,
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
