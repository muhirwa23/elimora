import { describe, expect, it } from "vitest";
import {
  DROPOUT_INACTIVE_DAYS,
  FAST_SOLVE_THRESHOLD_SECONDS,
  MAX_HINT_WORDS,
  MIN_THINK_SECONDS,
  MIN_WHY_WORDS,
  SPOT_CHECK_PROBABILITY,
  TERM_CAP_TUTOR_TURNS,
  TERM_CAP_VOICE_NOTES,
  checkTermCap,
  countMeaningfulWords,
  decideCoachingStep,
  isDropoutInactive,
  nextMasteryTransition,
  sanitizeSocraticHint,
  scheduleSpacedRecheck,
  shouldTriggerSpotCheck,
  validateThinkTimer,
  validateWhyGate,
  type MasteryState,
} from "@/lib/v4/coaching";

const GOOD_WHY =
  "I divided both sides by the coefficient because dividing keeps the equation balanced and isolates x.";

describe("constants", () => {
  it("match the v4 spec", () => {
    expect(MIN_THINK_SECONDS).toBe(45);
    expect(MIN_WHY_WORDS).toBe(10);
    expect(MAX_HINT_WORDS).toBe(70);
    expect(TERM_CAP_TUTOR_TURNS).toBe(240);
    expect(TERM_CAP_VOICE_NOTES).toBe(10);
    expect(DROPOUT_INACTIVE_DAYS).toBe(10);
    expect(SPOT_CHECK_PROBABILITY).toBe(0.25);
    expect(FAST_SOLVE_THRESHOLD_SECONDS).toBe(8);
  });
});

describe("countMeaningfulWords", () => {
  it("accepts a real explanation", () => {
    expect(countMeaningfulWords(GOOD_WHY)).toBeGreaterThanOrEqual(10);
  });

  it("returns 0 for empty or missing text", () => {
    expect(countMeaningfulWords("")).toBe(0);
    expect(countMeaningfulWords("   ")).toBe(0);
    expect(countMeaningfulWords(undefined)).toBe(0);
    expect(countMeaningfulWords(null)).toBe(0);
  });

  it("rejects punctuation-only spam", () => {
    expect(countMeaningfulWords("...")).toBe(0);
    expect(countMeaningfulWords(". . . . . . . . . .")).toBe(0);
    expect(countMeaningfulWords("!!! ??? --- ,,, ;;;")).toBe(0);
  });

  it("rejects repeated single-character spam", () => {
    expect(countMeaningfulWords("a a a a a a a a a a")).toBeLessThan(MIN_WHY_WORDS);
    expect(countMeaningfulWords("x x x x x x x x x x x x")).toBe(0);
    expect(countMeaningfulWords("aaaaaaaaaa")).toBe(0);
  });

  it("rejects the same word repeated", () => {
    expect(countMeaningfulWords("because because because because because because because because because because")).toBeLessThan(MIN_WHY_WORDS);
    expect(countMeaningfulWords("blah blah blah blah blah blah blah blah blah blah blah")).toBeLessThan(MIN_WHY_WORDS);
  });

  it("rejects filler sounds", () => {
    expect(countMeaningfulWords("uh uh hmm um uh hmm um uh hmm um")).toBe(0);
  });

  it("counts unicode words (French / Kinyarwanda)", () => {
    expect(countMeaningfulWords("J'ai divisé les deux côtés par deux parce que l'égalité reste vraie")).toBeGreaterThanOrEqual(10);
  });

  it("keeps legitimate short words like 'a' inside real sentences", () => {
    expect(countMeaningfulWords("I used a formula to find a value")).toBe(8);
  });
});

describe("validateWhyGate", () => {
  it("requires a method tag", () => {
    const r = validateWhyGate("", GOOD_WHY);
    expect(r.ok).toBe(false);
    const r2 = validateWhyGate("   ", GOOD_WHY);
    expect(r2.ok).toBe(false);
    expect(validateWhyGate(undefined, GOOD_WHY).ok).toBe(false);
  });

  it("requires >= 10 meaningful words", () => {
    const r = validateWhyGate("balancing", "I divided both sides");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/10/);
    expect(r.wordCount).toBe(4);
  });

  it("rejects spam explanations even with a method tag", () => {
    expect(validateWhyGate("balancing", "a a a a a a a a a a").ok).toBe(false);
    expect(validateWhyGate("balancing", "... ... ...").ok).toBe(false);
  });

  it("passes with a tag and a real explanation", () => {
    const r = validateWhyGate("balancing", GOOD_WHY);
    expect(r.ok).toBe(true);
    expect(r.wordCount).toBeGreaterThanOrEqual(10);
  });

  it("accepts exactly 10 meaningful words", () => {
    const ten = "one two three four five six seven eight nine ten";
    expect(countMeaningfulWords(ten)).toBe(10);
    expect(validateWhyGate("method", ten).ok).toBe(true);
  });
});

describe("validateThinkTimer", () => {
  it("locks before 45 seconds and reports remaining time", () => {
    const r = validateThinkTimer(10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.remainingSeconds).toBe(35);
    const r2 = validateThinkTimer(44.2);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.remainingSeconds).toBe(1);
  });

  it("unlocks at exactly 45 seconds and after", () => {
    expect(validateThinkTimer(45)).toEqual({ ok: true });
    expect(validateThinkTimer(120)).toEqual({ ok: true });
  });

  it("treats invalid values as zero", () => {
    const r = validateThinkTimer(Number.NaN);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.remainingSeconds).toBe(45);
    expect(validateThinkTimer(-5).ok).toBe(false);
  });
});

describe("decideCoachingStep", () => {
  const base = { thinkSeconds: 60, methodTag: undefined, whyExplanation: undefined };

  it("accepts correct answers on any attempt", () => {
    expect(decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: true })).toEqual({ action: "accepted" });
    expect(decideCoachingStep({ ...base, attemptNumber: 3, isCorrect: true, requestedStuck: true })).toEqual({ action: "accepted" });
  });

  it("attempt 1 wrong without why-gate -> require_why_gate", () => {
    const d = decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: false });
    expect(d.action).toBe("require_why_gate");
    const d2 = decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: false, methodTag: "factoring", whyExplanation: "too short" });
    expect(d2.action).toBe("require_why_gate");
    const d3 = decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: false, whyExplanation: GOOD_WHY });
    expect(d3.action).toBe("require_why_gate");
  });

  it("attempt 1 wrong with why-gate satisfied -> one Socratic hint", () => {
    const d = decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: false, methodTag: "balancing", whyExplanation: GOOD_WHY });
    expect(d).toEqual({ action: "give_socratic_hint" });
  });

  it("attempt 2+ wrong -> isomorphic worked example then fresh variant", () => {
    expect(decideCoachingStep({ ...base, attemptNumber: 2, isCorrect: false })).toEqual({ action: "show_isomorphic_then_fresh_variant" });
    expect(decideCoachingStep({ ...base, attemptNumber: 5, isCorrect: false, thinkSeconds: 0 })).toEqual({ action: "show_isomorphic_then_fresh_variant" });
  });

  it("'I'm stuck' before 45s is locked", () => {
    const d = decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: false, requestedStuck: true, thinkSeconds: 20 });
    expect(d.action).toBe("think_timer_locked");
    if (d.action === "think_timer_locked") expect(d.remainingSeconds).toBe(25);
  });

  it("'I'm stuck' after 45s shows the isomorphic example then a fresh variant", () => {
    const d = decideCoachingStep({ ...base, attemptNumber: 1, isCorrect: false, requestedStuck: true, thinkSeconds: 45 });
    expect(d).toEqual({ action: "show_isomorphic_then_fresh_variant" });
  });

  it("never returns a hint on attempt 2 or later", () => {
    for (const n of [2, 3, 4]) {
      const d = decideCoachingStep({ ...base, attemptNumber: n, isCorrect: false, methodTag: "m", whyExplanation: GOOD_WHY });
      expect(d.action).not.toBe("give_socratic_hint");
    }
  });
});

describe("sanitizeSocraticHint", () => {
  const words = (s: string) => (s.trim().match(/\S+/g) ?? []).length;

  it("leaves short hints unchanged", () => {
    const h = "Look at what happens to both sides when you divide by 3.";
    expect(sanitizeSocraticHint(h)).toBe(h);
  });

  it("returns empty string for empty input", () => {
    expect(sanitizeSocraticHint("")).toBe("");
  });

  it("enforces fewer than 70 words, trimming at a sentence boundary", () => {
    const sentence = "Think about which operation undoes the addition on the left side of the equation. ";
    const long = sentence.repeat(12);
    expect(words(long)).toBeGreaterThan(70);
    const out = sanitizeSocraticHint(long);
    expect(words(out)).toBeLessThan(MAX_HINT_WORDS);
    expect(out.endsWith(".")).toBe(true);
  });

  it("hard-trims when there is no sentence boundary", () => {
    const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
    const out = sanitizeSocraticHint(long);
    expect(words(out)).toBeLessThan(MAX_HINT_WORDS);
  });

  it("keeps a hint of exactly 69 words and trims one of exactly 70", () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
    expect(sanitizeSocraticHint(mk(69))).toBe(mk(69));
    expect(words(sanitizeSocraticHint(mk(70)))).toBeLessThan(70);
  });

  it("redacts a leaked canonical answer", () => {
    const out = sanitizeSocraticHint("After dividing you should get x = 12 as the result.", "12");
    expect(out).not.toMatch(/\b12\b/);
    expect(out).toContain("[the answer]");
  });

  it("redacts fraction answers in plain and LaTeX form", () => {
    const a = sanitizeSocraticHint("So the probability is 1/2 in the end.", "1/2");
    expect(a).not.toContain("1/2");
    const b = sanitizeSocraticHint("So the probability is \\frac{1}{2} in the end.", "1/2");
    expect(b).not.toContain("\\frac{1}{2}");
    const c = sanitizeSocraticHint("So the answer is 0.5 exactly.", "1/2");
    expect(c).not.toMatch(/0\.5/);
  });

  it("does not redact numbers that merely contain the answer", () => {
    const out = sanitizeSocraticHint("Check the 120 students and the 12.5 average.", "12");
    expect(out).toContain("120");
    expect(out).toContain("12.5");
  });

  it("redacts word answers case-insensitively", () => {
    const out = sanitizeSocraticHint("The function is Increasing on that interval.", "increasing");
    expect(out.toLowerCase()).not.toContain("increasing");
  });
});

describe("shouldTriggerSpotCheck", () => {
  it("never triggers on wrong answers", () => {
    expect(shouldTriggerSpotCheck({ isCorrect: false, durationMs: 1000, rngValue: 0 })).toEqual({ trigger: false, reason: null });
  });

  it("triggers fast_solve for correct answers under 8 seconds", () => {
    expect(shouldTriggerSpotCheck({ isCorrect: true, durationMs: 7999, rngValue: 0.99 })).toEqual({ trigger: true, reason: "fast_solve" });
  });

  it("does not treat exactly 8 seconds as fast", () => {
    expect(shouldTriggerSpotCheck({ isCorrect: true, durationMs: 8000, rngValue: 0.9 })).toEqual({ trigger: false, reason: null });
  });

  it("triggers random_25 when rng < 0.25", () => {
    expect(shouldTriggerSpotCheck({ isCorrect: true, durationMs: 30000, rngValue: 0.1 })).toEqual({ trigger: true, reason: "random_25" });
    expect(shouldTriggerSpotCheck({ isCorrect: true, durationMs: 30000, rngValue: 0.2499 }).trigger).toBe(true);
  });

  it("does not trigger when rng >= 0.25 and solve is not fast", () => {
    expect(shouldTriggerSpotCheck({ isCorrect: true, durationMs: 30000, rngValue: 0.25 })).toEqual({ trigger: false, reason: null });
    expect(shouldTriggerSpotCheck({ isCorrect: true, durationMs: 30000, rngValue: 0.8 })).toEqual({ trigger: false, reason: null });
  });

  it("fires on roughly 25% of normal correct answers", () => {
    let hits = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) {
      if (shouldTriggerSpotCheck({ isCorrect: true, durationMs: 20000, rngValue: (i + 0.5) / N }).trigger) hits++;
    }
    expect(hits / N).toBeCloseTo(0.25, 3);
  });
});

describe("checkTermCap", () => {
  it("allows tutor turns below 240", () => {
    expect(checkTermCap({ used: 0, kind: "tutor_turns" })).toEqual({ allowed: true, remaining: 240 });
    expect(checkTermCap({ used: 239, kind: "tutor_turns" })).toEqual({ allowed: true, remaining: 1 });
  });

  it("blocks tutor turns at 240", () => {
    const r = checkTermCap({ used: 240, kind: "tutor_turns" });
    expect(r.allowed).toBe(false);
    expect(r.remaining).toBe(0);
    expect(r.error).toMatch(/240/);
  });

  it("allows voice notes below 10 and blocks at 10", () => {
    expect(checkTermCap({ used: 9, kind: "voice_notes" })).toEqual({ allowed: true, remaining: 1 });
    const r = checkTermCap({ used: 10, kind: "voice_notes" });
    expect(r.allowed).toBe(false);
    expect(r.error).toMatch(/10/);
  });

  it("respects an explicit lower limit", () => {
    expect(checkTermCap({ used: 5, limit: 5, kind: "voice_notes" }).allowed).toBe(false);
  });
});

describe("nextMasteryTransition", () => {
  const states: MasteryState[] = ["not_started", "practiced_with_help", "verified_solo"];

  it("unproctored home work NEVER produces verified_solo", () => {
    for (const currentState of states) {
      for (const solvedSolo of [true, false]) {
        const next = nextMasteryTransition({ currentState, solvedSolo, isProctored: false });
        if (currentState !== "verified_solo") expect(next).not.toBe("verified_solo");
      }
    }
    expect(nextMasteryTransition({ currentState: "not_started", solvedSolo: true, isProctored: false })).toBe("practiced_with_help");
    expect(nextMasteryTransition({ currentState: "practiced_with_help", solvedSolo: true, isProctored: false })).toBe("practiced_with_help");
  });

  it("proctored solo solve grants verified_solo", () => {
    expect(nextMasteryTransition({ currentState: "not_started", solvedSolo: true, isProctored: true })).toBe("verified_solo");
    expect(nextMasteryTransition({ currentState: "practiced_with_help", solvedSolo: true, isProctored: true })).toBe("verified_solo");
  });

  it("proctored but helped does not grant verified_solo", () => {
    expect(nextMasteryTransition({ currentState: "not_started", solvedSolo: false, isProctored: true })).toBe("practiced_with_help");
  });

  it("does not downgrade verified_solo", () => {
    expect(nextMasteryTransition({ currentState: "verified_solo", solvedSolo: false, isProctored: false })).toBe("verified_solo");
  });
});

describe("spaced re-check & dropout helpers", () => {
  it("schedules the re-check 18 days later by default, clamped to 14–21", () => {
    const v = new Date("2026-01-01T00:00:00Z");
    const day = 86400000;
    expect((scheduleSpacedRecheck(v).getTime() - v.getTime()) / day).toBe(18);
    expect((scheduleSpacedRecheck(v, 3).getTime() - v.getTime()) / day).toBe(14);
    expect((scheduleSpacedRecheck(v, 40).getTime() - v.getTime()) / day).toBe(21);
  });

  it("flags learners inactive for 10+ days", () => {
    const now = new Date("2026-02-20T00:00:00Z");
    expect(isDropoutInactive(new Date("2026-02-10T00:00:00Z"), now)).toBe(true);
    expect(isDropoutInactive(new Date("2026-02-15T00:00:00Z"), now)).toBe(false);
    expect(isDropoutInactive(null, now)).toBe(true);
  });
});
