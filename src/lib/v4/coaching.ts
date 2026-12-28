/**
 * Algojua v4 — pure 3-part anti-gaming gate & 2-step coaching logic.
 *
 * No I/O, no React, no DB: every function here is deterministic (except where an
 * rng value is passed in) so the attempt flow can be unit-tested and reused by
 * API routes, the solo learner mode and the proctored quiz mode alike.
 *
 * Flow (spec "3-Part Anti-Gaming Gate & 2-Step Coaching Loop"):
 *  - Attempt 1 wrong  -> method tag + >= 10-word "Why did that step work?" -> 1 focused Socratic hint (< 70 words).
 *  - Attempt 2 wrong, or "I'm stuck" (only after a 45 s think timer) -> isomorphic worked example
 *    (different numbers, never the current problem) -> student solves a fresh parametric variant solo.
 *  - verified_solo mastery only ever comes from a proctored in-class quiz.
 */

export const MIN_THINK_SECONDS = 45;
export const MIN_WHY_WORDS = 10;
export const MAX_HINT_WORDS = 70;
export const TERM_CAP_TUTOR_TURNS = 240;
export const TERM_CAP_VOICE_NOTES = 10;
export const SPACED_RECHECK_MIN_DAYS = 14;
export const SPACED_RECHECK_MAX_DAYS = 21;
export const SPACED_RECHECK_DEFAULT_DAYS = 18;
export const DROPOUT_INACTIVE_DAYS = 10;
export const SPOT_CHECK_PROBABILITY = 0.25;
export const FAST_SOLVE_THRESHOLD_SECONDS = 8;

export type MasteryState = "not_started" | "practiced_with_help" | "verified_solo";

/* ------------------------------------------------------------------ */
/* Word counting & the "Why?" gate                                     */
/* ------------------------------------------------------------------ */

/** Tokens that carry no reasoning on their own. */
const FILLER_WORDS = new Set([
  "uh", "uhm", "um", "umm", "hmm", "hm", "er", "erm", "ah", "oh", "eh", "mm", "mmm", "mhm", "like",
]);

/** True when the text is a single run of one repeated character, e.g. "aaaaaaaaaa". */
function rawIsRepeatedChar(text: string): boolean {
  const compact = [...text.trim()];
  return compact.length >= 3 && new Set(compact).size === 1;
}

/** Split text into lowercase word tokens (letters/digits, keeping inner apostrophes and hyphens). */
function tokenize(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const matches = normalized.match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu);
  return matches ?? [];
}

/**
 * Count real, meaningful words.
 *  - Punctuation-only tokens ("...", "!!!", "???") never count.
 *  - Filler sounds ("uh", "hmm") never count.
 *  - Repeated single-character spam ("a a a a ...") counts as at most 1.
 *  - The same word repeated over and over ("because because because ...") counts as 1.
 *  - A tiny vocabulary padded to length (fewer than 3 distinct words across 10+ tokens) counts only its distinct words.
 */
export function countMeaningfulWords(text: string | undefined | null): number {
  if (!text) return 0;
  const tokens = tokenize(text)
    .filter((t) => !FILLER_WORDS.has(t))
    // "aaaaaaaaaa": one token made of a single repeated character is spam, collapse it to that character.
    .map((t) => ([...t].length >= 3 && new Set([...t]).size === 1 ? [...t][0] : t));
  if (tokens.length === 0) return 0;

  const distinct = new Set(tokens);
  if (distinct.size === 1) {
    const only = tokens[0];
    if (tokens.length === 1) return [...only].length <= 1 && rawIsRepeatedChar(text) ? 0 : 1;
    // Same token repeated: single characters and short repeats are spam.
    if ([...only].length <= 1) return 0;
    return 1;
  }
  if (tokens.length >= MIN_WHY_WORDS && distinct.size < 3) return distinct.size;
  // Single-character tokens other than "a"/"i" (and digits) are noise.
  return tokens.filter((t) => [...t].length > 1 || t === "a" || t === "i" || /\p{N}/u.test(t)).length;
}

export type WhyGateResult =
  | { ok: true; wordCount: number }
  | { ok: false; error: string; wordCount: number };

/** Attempt-1 gate: a non-empty method tag AND at least MIN_WHY_WORDS meaningful words. */
export function validateWhyGate(
  methodTag: string | undefined | null,
  whyExplanation: string | undefined | null,
): WhyGateResult {
  const wordCount = countMeaningfulWords(whyExplanation);
  const tag = (methodTag ?? "").trim();
  if (!tag) {
    return { ok: false, error: "Choose the method you used before asking for a hint.", wordCount };
  }
  if (wordCount < MIN_WHY_WORDS) {
    return {
      ok: false,
      error: `Explain in your own words why that step worked (at least ${MIN_WHY_WORDS} meaningful words, you wrote ${wordCount}).`,
      wordCount,
    };
  }
  return { ok: true, wordCount };
}

/* ------------------------------------------------------------------ */
/* Think timer                                                         */
/* ------------------------------------------------------------------ */

export type ThinkTimerResult = { ok: true } | { ok: false; remainingSeconds: number; error: string };

/** "I'm stuck" / isomorphic worked example unlock only after MIN_THINK_SECONDS of thinking. */
export function validateThinkTimer(thinkSeconds: number): ThinkTimerResult {
  const t = Number.isFinite(thinkSeconds) ? Math.max(0, thinkSeconds) : 0;
  if (t >= MIN_THINK_SECONDS) return { ok: true };
  const remainingSeconds = Math.ceil(MIN_THINK_SECONDS - t);
  return {
    ok: false,
    remainingSeconds,
    error: `Keep trying on your own for ${remainingSeconds} more second${remainingSeconds === 1 ? "" : "s"} before asking for the worked example.`,
  };
}

/* ------------------------------------------------------------------ */
/* Coaching state machine                                              */
/* ------------------------------------------------------------------ */

export interface CoachingInput {
  /** 1-based number of graded attempts on the current problem (the attempt just graded). */
  attemptNumber: number;
  isCorrect: boolean;
  /** Seconds the student has spent thinking on this problem. */
  thinkSeconds: number;
  /** True when the student pressed "I'm stuck". */
  requestedStuck?: boolean;
  methodTag?: string;
  whyExplanation?: string;
}

export type CoachingDecision =
  | { action: "accepted" }
  | { action: "think_timer_locked"; remainingSeconds: number; error: string }
  | { action: "require_why_gate"; error: string; wordCount: number }
  | { action: "give_socratic_hint" }
  | { action: "show_isomorphic_then_fresh_variant" };

/**
 * Deterministic next-step decision for the coaching loop.
 * Never returns the current problem's solution: the help path after attempt 2 (or "I'm stuck")
 * is always the isomorphic worked example followed by a fresh parametric variant solved solo.
 */
export function decideCoachingStep(input: CoachingInput): CoachingDecision {
  const { attemptNumber, isCorrect, thinkSeconds, requestedStuck, methodTag, whyExplanation } = input;

  if (isCorrect) return { action: "accepted" };

  if (requestedStuck) {
    const timer = validateThinkTimer(thinkSeconds);
    if (!timer.ok) return { action: "think_timer_locked", remainingSeconds: timer.remainingSeconds, error: timer.error };
    return { action: "show_isomorphic_then_fresh_variant" };
  }

  if (attemptNumber >= 2) return { action: "show_isomorphic_then_fresh_variant" };

  // Attempt 1 (or an ungraded 0) wrong: require the why-gate before the single Socratic hint.
  const gate = validateWhyGate(methodTag, whyExplanation);
  if (!gate.ok) return { action: "require_why_gate", error: gate.error, wordCount: gate.wordCount };
  return { action: "give_socratic_hint" };
}

/* ------------------------------------------------------------------ */
/* Socratic hint sanitising                                            */
/* ------------------------------------------------------------------ */

const REDACTION = "[the answer]";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Normalise LaTeX-ish text so "\\frac{1}{2}", "1/2" and "$1/2$" compare equal-ish. */
function normalizeMath(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\$/g, "")
    .replace(/\\left|\\right/g, "")
    .replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1/$2")
    .replace(/\\dfrac|\\tfrac/g, "")
    .replace(/\\times|\\cdot/g, "*")
    .replace(/\\ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Candidate spellings of the canonical answer to look for in a hint. */
function answerVariants(answer: string): string[] {
  const out = new Set<string>();
  const raw = answer.trim();
  if (!raw) return [];
  out.add(raw);
  const norm = normalizeMath(raw);
  if (norm) out.add(norm);
  // "x = 5" -> also look for the bare value "5" when it is specific enough.
  const eq = norm.match(/^[a-z](?:_\{?\w+\}?)?\s*=\s*(.+)$/);
  if (eq) out.add(eq[1].trim());
  const frac = norm.match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const dec = Number(frac[1]) / Number(frac[2]);
    if (Number.isFinite(dec) && !Number.isInteger(dec)) {
      out.add(String(Number(dec.toFixed(6))));
    }
    out.add(`\\frac{${frac[1]}}{${frac[2]}}`);
  }
  return [...out].filter((v) => v.length > 0);
}

function redactAnswer(hint: string, canonicalAnswer: string): string {
  let result = hint;
  for (const variant of answerVariants(canonicalAnswer)) {
    const v = variant.trim();
    if (!v) continue;
    const numericOnly = /^[-+]?[\d.,/]+$/.test(v);
    // Very short non-numeric answers (e.g. "x") would redact legitimate variables; skip 1-char non-numeric.
    if (!numericOnly && v.length < 2) continue;
    const body = escapeRegExp(v).replace(/\s+/g, "\\s*");
    // Boundary: not glued to other letters/digits (so "12" doesn't match inside "123" or "x12").
    const re = new RegExp(`(?<![\\p{L}\\p{N}.])${body}(?![\\p{L}\\p{N}]|\\.\\d)`, "giu");
    result = result.replace(re, REDACTION);
    // Also match the LaTeX form inside the hint when the answer was plain.
    if (result !== hint && !numericOnly) continue;
  }
  // LaTeX fraction in the hint equal to a plain "a/b" answer, and vice versa.
  const normAnswer = normalizeMath(canonicalAnswer);
  const frac = normAnswer.match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const re = new RegExp(`\\\\[dt]?frac\\s*\\{\\s*${escapeRegExp(frac[1])}\\s*\\}\\s*\\{\\s*${escapeRegExp(frac[2])}\\s*\\}`, "g");
    result = result.replace(re, REDACTION);
  }
  return result;
}

function splitSentences(text: string): string[] {
  return text.match(/[^.!?]+(?:[.!?]+["')\]]?|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
}

function wordCount(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

/**
 * Enforce the "< 70 words" hint budget (i.e. at most MAX_HINT_WORDS - 1 = 69 words), trimming at a
 * sentence boundary when possible, and redact the canonical answer if the model echoed it.
 */
export function sanitizeSocraticHint(rawHint: string, canonicalAnswer?: string): string {
  let hint = (rawHint ?? "").replace(/\s+/g, " ").trim();
  if (!hint) return "";

  if (canonicalAnswer && canonicalAnswer.trim()) {
    hint = redactAnswer(hint, canonicalAnswer).replace(/\s+/g, " ").trim();
  }

  const budget = MAX_HINT_WORDS - 1; // strictly fewer than 70 words
  if (wordCount(hint) < MAX_HINT_WORDS) return hint;

  const sentences = splitSentences(hint);
  let kept = "";
  for (const s of sentences) {
    const candidate = kept ? `${kept} ${s}` : s;
    if (wordCount(candidate) > budget) break;
    kept = candidate;
  }
  if (kept && wordCount(kept) >= 1 && /[.!?]$/.test(kept)) return kept;

  // No usable sentence boundary: hard-trim to the budget and end cleanly.
  const words = hint.split(/\s+/).slice(0, budget);
  return words.join(" ").replace(/[,;:\-–—]+$/, "") + "…";
}

/* ------------------------------------------------------------------ */
/* Spot checks                                                         */
/* ------------------------------------------------------------------ */

export type SpotCheckReason = "random_25" | "fast_solve";

/**
 * Random 1-in-4 spot check on correct answers, or any suspiciously fast correct solve (< 8 s).
 * `rngValue` is a caller-supplied uniform random number in [0, 1).
 */
export function shouldTriggerSpotCheck(input: {
  isCorrect: boolean;
  durationMs: number;
  rngValue: number;
}): { trigger: boolean; reason: SpotCheckReason | null } {
  if (!input.isCorrect) return { trigger: false, reason: null };
  if (Number.isFinite(input.durationMs) && input.durationMs >= 0 && input.durationMs < FAST_SOLVE_THRESHOLD_SECONDS * 1000) {
    return { trigger: true, reason: "fast_solve" };
  }
  if (Number.isFinite(input.rngValue) && input.rngValue < SPOT_CHECK_PROBABILITY) {
    return { trigger: true, reason: "random_25" };
  }
  return { trigger: false, reason: null };
}

/* ------------------------------------------------------------------ */
/* Term caps                                                           */
/* ------------------------------------------------------------------ */

export type TermCapKind = "tutor_turns" | "voice_notes";

export function termCapLimit(kind: TermCapKind): number {
  return kind === "voice_notes" ? TERM_CAP_VOICE_NOTES : TERM_CAP_TUTOR_TURNS;
}

/** Hard per-student term caps: 240 tutor turns, 10 voice notes. `limit` defaults to the cap for `kind`. */
export function checkTermCap(input: { used: number; limit?: number; kind: TermCapKind }): {
  allowed: boolean;
  remaining: number;
  error?: string;
} {
  const limit = Math.max(0, Math.floor(input.limit ?? termCapLimit(input.kind)));
  const used = Number.isFinite(input.used) ? Math.max(0, Math.floor(input.used)) : 0;
  const remaining = Math.max(0, limit - used);
  if (used >= limit) {
    const label = input.kind === "voice_notes" ? "voice notes" : "tutor turns";
    return { allowed: false, remaining: 0, error: `You have used all ${limit} ${label} for this term.` };
  }
  return { allowed: true, remaining };
}

/* ------------------------------------------------------------------ */
/* Mastery transitions                                                 */
/* ------------------------------------------------------------------ */

/**
 * 3-state mastery: not_started -> practiced_with_help -> verified_solo.
 * verified_solo is granted ONLY by a proctored in-class quiz solved solo; unproctored home work
 * (even solved solo) can reach practiced_with_help at most. Mastery never moves backwards here.
 */
export function nextMasteryTransition(input: {
  currentState: MasteryState;
  solvedSolo: boolean;
  isProctored: boolean;
}): MasteryState {
  const { currentState, solvedSolo, isProctored } = input;
  if (isProctored === true && solvedSolo === true) return "verified_solo";
  if (currentState === "verified_solo") return "verified_solo";
  return "practiced_with_help";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Schedule the single lightweight spaced re-check after verified_solo (default 18 days, clamped to 14–21). */
export function scheduleSpacedRecheck(verifiedAt: Date, days: number = SPACED_RECHECK_DEFAULT_DAYS): Date {
  const d = Number.isFinite(days) ? Math.round(days) : SPACED_RECHECK_DEFAULT_DAYS;
  const clamped = Math.min(SPACED_RECHECK_MAX_DAYS, Math.max(SPACED_RECHECK_MIN_DAYS, d));
  return new Date(verifiedAt.getTime() + clamped * DAY_MS);
}

/** Week-2 dropout alert: a learner inactive for DROPOUT_INACTIVE_DAYS (10) or more. */
export function isDropoutInactive(lastActiveAt: Date | null | undefined, now: Date = new Date()): boolean {
  if (!lastActiveAt) return true;
  return now.getTime() - lastActiveAt.getTime() >= DROPOUT_INACTIVE_DAYS * DAY_MS;
}
