import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MODEL_SLOTS,
  SLOT_ENV_VARS,
  resolveAllModelSlots,
  resolveModelSlot,
  type ModelSlot,
} from "@/lib/v4/model-router";
import {
  DEFAULT_PRICING,
  callCostUsd,
  computeEvalReport,
  loadFixtures,
  percentileNearestRank,
  pricingFromEnv,
  type EvalFixture,
} from "../evals/replay";

const SLOT_CASES: [ModelSlot, string][] = [
  ["reasoning", "MODEL_REASONING"],
  ["explainer", "MODEL_EXPLAINER"],
  ["spotcheck", "MODEL_SPOTCHECK"],
];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveModelSlot", () => {
  it("maps each slot to its env var", () => {
    expect(MODEL_SLOTS).toEqual(["reasoning", "explainer", "spotcheck"]);
    for (const [slot, envVar] of SLOT_CASES) expect(SLOT_ENV_VARS[slot]).toBe(envVar);
  });

  it.each(SLOT_CASES)("%s uses %s when set", (slot, envVar) => {
    const r = resolveModelSlot(slot, "provider-default", { [envVar]: "custom-model-x" });
    expect(r).toEqual({ slot, model: "custom-model-x", source: "env" });
  });

  it.each(SLOT_CASES)("%s falls back to the provider default when %s is unset", (slot) => {
    expect(resolveModelSlot(slot, "provider-default", {})).toEqual({ slot, model: "provider-default", source: "default" });
  });

  it.each(SLOT_CASES)("%s falls back to the provider default when %s is blank", (slot, envVar) => {
    for (const blank of ["", "   ", "\t\n"]) {
      expect(resolveModelSlot(slot, "provider-default", { [envVar]: blank })).toEqual({
        slot,
        model: "provider-default",
        source: "default",
      });
    }
  });

  it.each(SLOT_CASES)("%s trims whitespace around %s", (slot, envVar) => {
    expect(resolveModelSlot(slot, "provider-default", { [envVar]: "  gemini-flash-lite  " }).model).toBe("gemini-flash-lite");
  });

  it("does not let one slot's env var leak into another slot", () => {
    const env = { MODEL_REASONING: "reasoner-1" };
    expect(resolveModelSlot("reasoning", "d", env).source).toBe("env");
    expect(resolveModelSlot("explainer", "d", env)).toEqual({ slot: "explainer", model: "d", source: "default" });
    expect(resolveModelSlot("spotcheck", "d", env)).toEqual({ slot: "spotcheck", model: "d", source: "default" });
  });

  it("reads process.env by default", () => {
    vi.stubEnv("MODEL_REASONING", "env-reasoner");
    vi.stubEnv("MODEL_EXPLAINER", "");
    vi.stubEnv("MODEL_SPOTCHECK", "env-spot");
    const all = resolveAllModelSlots("gemini-3.8-flash");
    expect(all.reasoning).toEqual({ slot: "reasoning", model: "env-reasoner", source: "env" });
    expect(all.explainer).toEqual({ slot: "explainer", model: "gemini-3.8-flash", source: "default" });
    expect(all.spotcheck).toEqual({ slot: "spotcheck", model: "env-spot", source: "env" });
  });

  it("rejects unknown slots", () => {
    expect(() => resolveModelSlot("grader" as ModelSlot, "d", {})).toThrow(/Unknown model slot/);
  });
});

describe("computeEvalReport on evals/fixtures.json", () => {
  const fixtures = loadFixtures();

  it("loads 10 fixtures covering the required misconception categories", () => {
    expect(fixtures).toHaveLength(10);
    const cats = new Set(fixtures.map((f) => f.category));
    for (const c of ["sign_error", "wrong_formula", "unit_conversion", "algebra_slip", "conceptual_gap", "correct_solve"]) {
      expect(cats.has(c)).toBe(true);
    }
  });

  it("computes agreement, conversion, latency and cost exactly", () => {
    const r = computeEvalReport(fixtures, { pricing: DEFAULT_PRICING });
    expect(r.mode).toBe("dry-run");
    expect(r.fixtures).toBe(10);
    expect(r.spotChecks).toBe(6);
    expect(r.hintedAttempts).toBe(3);
    // 5 of 6 spot-checks agree (fx-04 predicted sign_error, expected algebra_slip).
    expect(r.misconceptionTagAgreement).toBe(83.33);
    // 2 of 3 hinted attempts solved the fresh variant solo.
    expect(r.freshSoloConversionAfterHint).toBe(66.67);
    expect(r.avgLatencyMs).toBe(557);
    expect(r.p95LatencyMs).toBe(810);
    expect(r.totalPromptTokens).toBe(2570);
    expect(r.totalCompletionTokens).toBe(367);

    // Hand-computed cost with DEFAULT_PRICING:
    // spotcheck: (1330 * 0.10 + 112 * 0.40) / 1e6 = 0.0001778
    // reasoning: (960 * 0.50 + 165 * 3.00) / 1e6 = 0.000975
    // explainer: (280 * 0.15 + 90 * 0.60) / 1e6 = 0.000096
    const total = 0.0001778 + 0.000975 + 0.000096;
    expect(r.estimatedCostUsd).toBeCloseTo(total, 6);
    expect(r.estimatedCostPer1kCallsUsd).toBeCloseTo((total / 10) * 1000, 4);
    expect(r.estimatedCostPer1kCallsUsd).toBe(0.1249);
  });

  it("uses a configurable per-slot pricing table", () => {
    const free = {
      reasoning: { inputPerMillionUsd: 0, outputPerMillionUsd: 0 },
      explainer: { inputPerMillionUsd: 0, outputPerMillionUsd: 0 },
      spotcheck: { inputPerMillionUsd: 0, outputPerMillionUsd: 0 },
    };
    expect(computeEvalReport(fixtures, { pricing: free }).estimatedCostPer1kCallsUsd).toBe(0);

    const flat = {
      reasoning: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
      explainer: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
      spotcheck: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
    };
    // (2570 + 367) / 1e6 total for 10 calls -> per 1k calls.
    expect(computeEvalReport(fixtures, { pricing: flat }).estimatedCostPer1kCallsUsd).toBeCloseTo(((2570 + 367) / 1e6 / 10) * 1000, 4);

    const fromEnv = pricingFromEnv({ EVAL_PRICE_SPOTCHECK_IN: "2", EVAL_PRICE_REASONING_OUT: "bad" });
    expect(fromEnv.spotcheck.inputPerMillionUsd).toBe(2);
    expect(fromEnv.spotcheck.outputPerMillionUsd).toBe(DEFAULT_PRICING.spotcheck.outputPerMillionUsd);
    expect(fromEnv.reasoning.outputPerMillionUsd).toBe(DEFAULT_PRICING.reasoning.outputPerMillionUsd);
  });

  it("normalises tag spelling and ignores non-spot-check rows for agreement", () => {
    const base = fixtures[0];
    const rows: EvalFixture[] = [
      { ...base, kind: "spot_check", expectedMisconceptionTag: "sign_error", predictedMisconceptionTag: "Sign Error" },
      { ...base, kind: "attempt", expectedMisconceptionTag: "sign_error", predictedMisconceptionTag: "none" },
    ];
    expect(computeEvalReport(rows).misconceptionTagAgreement).toBe(100);
  });

  it("handles empty input and percentile edge cases", () => {
    const r = computeEvalReport([]);
    expect(r.misconceptionTagAgreement).toBe(0);
    expect(r.freshSoloConversionAfterHint).toBe(0);
    expect(r.avgLatencyMs).toBe(0);
    expect(r.p95LatencyMs).toBe(0);
    expect(percentileNearestRank([5], 95)).toBe(5);
    expect(percentileNearestRank([1, 2, 3, 4], 50)).toBe(2);
    expect(callCostUsd({ slot: "spotcheck", promptTokens: 1_000_000, completionTokens: 0 }, DEFAULT_PRICING)).toBeCloseTo(0.1, 10);
  });
});
