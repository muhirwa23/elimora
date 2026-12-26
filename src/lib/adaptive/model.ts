// The student model behind adaptive learning: an Elo-style (one-parameter IRT) estimate of how likely a student is to
// answer a question right. Pure functions only, so every rule here is unit tested.
//
//   P(right) = g + (1 - g) * sigmoid(theta_student + delta_concept - b_item)
//
// theta_student: one ability per student per class, moved a little by every answer.
// delta_concept: how much better or worse than that the student does on one idea; starts near 0 (or the class's
//                first-try average), so an idea with few answers isn't judged on noise.
// b_item: a question's difficulty, starting from its easy/medium/hard label and learned from the class's first tries.
// g: the chance of guessing right (multiple choice), so lucky guesses move the estimate less.

export const MODEL_VERSION = "elo-1";

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number) => {
  const q = Math.min(0.999, Math.max(0.001, p));
  return Math.log(q / (1 - q));
};

export type Difficulty = "easy" | "medium" | "hard";
/** Labels written by the AI are rough, so the starting gaps between them are kept modest. */
export const PRIOR_B: Record<Difficulty, number> = { easy: -0.8, medium: 0, hard: 0.8 };

export type ItemType = "mcq" | "multi" | "tf" | "fill" | "free" | "check" | "lab" | "code" | "flashcard";

function choose(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/** The chance of getting an item right by guessing. */
export function guessFor(type: ItemType, options = 0, answers = 1): number {
  if (type === "mcq" || type === "check") return options > 1 ? 1 / options : 0;
  if (type === "tf") return 0.5;
  if (type === "multi") return options > 1 ? Math.min(0.25, 1 / choose(options, Math.max(1, Math.min(answers, options)))) : 0.05;
  return 0;
}

export function predict(ability: number, b: number, g: number): number {
  return g + (1 - g) * sigmoid(ability - b);
}

/** How fast the estimate moves: quickly at first, slower with evidence, a little faster again after a long gap. */
export function stepSize(n: number, daysSinceLast = 0): number {
  return Math.max(0.12, 0.6 / (1 + 0.2 * n)) * (1 + 0.5 * Math.min(1, Math.max(0, daysSinceLast) / 30));
}

export interface ModelState {
  theta: number; // the student's overall ability in this class
  thetaN: number;
  delta: number; // their offset on this idea
  deltaN: number;
}

export interface Observation {
  b: number;
  g: number;
  outcome: number; // 0..1
  weight: number; // how much this kind of evidence counts (flashcard ratings and repeats count less)
  daysSinceLast?: number;
}

/**
 * One answer. Returns the prediction made before the answer (for measuring how good the model is) and the new state.
 * The error is scaled by (1 - g), so a right answer that could have been a guess counts for less.
 */
export function observe(s: ModelState, o: Observation): { predicted: number; next: ModelState; error: number } {
  // Bad input never poisons the stored ratings.
  if (![s.theta, s.delta, o.b, o.g, o.outcome, o.weight].every(Number.isFinite)) return { predicted: predict(s.theta + s.delta, 0, 0), next: s, error: 0 };
  const ability = s.theta + s.delta;
  const predicted = predict(ability, o.b, o.g);
  const error = (Math.max(0, Math.min(1, o.outcome)) - predicted) * (1 - o.g) * o.weight;
  const kc = stepSize(s.deltaN, o.daysSinceLast);
  const ks = stepSize(s.thetaN, o.daysSinceLast) / 3;
  return {
    predicted,
    error,
    next: {
      theta: clamp(s.theta + ks * error, -4, 4),
      thetaN: s.thetaN + (o.weight >= 0.5 ? 1 : 0),
      delta: clamp(s.delta + kc * error, -4, 4),
      deltaN: s.deltaN + (o.weight >= 0.5 ? 1 : 0),
    },
  };
}

/** A question's difficulty learns from first tries of students the model already knows (3+ answers on the idea). */
export function updateDifficulty(b: number, n: number, outcome: number, predicted: number, g: number): number {
  const k = Math.max(0.05, 0.4 / (1 + 0.05 * n));
  return clamp(b - k * (outcome - predicted) * (1 - g), -3, 3);
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Forgetting, the same curve the memory already uses: the chance on a medium question fades towards 25% with the
 * days since the idea was last practised, more slowly for ideas reviewed many times. Returns the ability to use now.
 */
export function abilityNow(ability: number, lastSeen: Date | null, intervalDays: number, now = new Date()): number {
  if (!lastSeen) return ability;
  const p = sigmoid(ability);
  if (p <= 0.25) return ability;
  const days = Math.max(0, (now.getTime() - lastSeen.getTime()) / 86_400_000);
  const half = Math.max(1, intervalDays * 1.5);
  return logit(0.25 + (p - 0.25) * Math.pow(0.5, days / half));
}

/** Evidence weights from the learning-science review: noisy or self-rated evidence counts for less. */
export const WEIGHT = {
  quiz: 1,
  exam: 1,
  practice: 1,
  free: 0.5, // marked by the AI; rounded to 0, 0.5 or 1
  check: 0.6, // a quick question in a lesson
  labFirst: 1,
  labRetry: 0.3,
  repeatItem: 0.3, // the same question again: may be remembered, not understood
  flashcard: 0.3,
} as const;

export const FLASHCARD_OUTCOME = { again: 0, hard: 0.4, good: 0.8, easy: 1 } as const;

/** Written answers marked by the AI are rounded, so marking noise doesn't move the estimate much. */
export const roundFree = (o: number) => (o < 0.25 ? 0 : o < 0.75 ? 0.5 : 1);

export interface MasteryEvidence {
  pNow: number; // chance on a medium question today
  graded: number;
  hardOrMedium: number;
  last3: number[]; // most recent outcomes, newest first
  firstAt: Date | null;
  lastAt: Date | null;
}

/**
 * Mastered means all of: about 80% likely right on a medium question today, at least 3 graded answers with one of
 * them medium or hard, 2 of the last 3 right, and practice on two days at least a day apart.
 */
export function isMastered(e: MasteryEvidence): boolean {
  const right = e.last3.slice(0, 3).filter((o) => o >= 0.7).length;
  const spanDays = e.firstAt && e.lastAt ? (e.lastAt.getTime() - e.firstAt.getTime()) / 86_400_000 : 0;
  return e.pNow >= 0.8 && e.graded >= 3 && e.hardOrMedium >= 1 && right >= 2 && spanDays >= 1;
}

/* ------------------------------------------------------------------ */
/* Choosing questions                                                  */
/* ------------------------------------------------------------------ */

export interface Candidate {
  ref: string;
  concept: string;
  p: number; // predicted chance of a right answer for this student now
}

/**
 * Picks up to n questions whose predicted chance is closest to the target, spread over the ideas (interleaved), and
 * never the same question twice. After two wrong answers in a row on an idea, its questions aim easier (0.85).
 */
export function pickByTarget(cands: Candidate[], target: number, n: number, opts: { frustrated?: Set<string>; perConcept?: number } = {}): Candidate[] {
  const aim = (c: Candidate) => (opts.frustrated?.has(c.concept) ? 0.85 : target);
  const fit = (c: Candidate) => Math.abs(c.p - aim(c));
  const lists = new Map<string, Candidate[]>();
  const seen = new Set<string>();
  for (const c of [...cands].sort((x, y) => fit(x) - fit(y))) {
    if (seen.has(c.ref)) continue;
    seen.add(c.ref);
    lists.set(c.concept, [...(lists.get(c.concept) ?? []), c]);
  }
  const cap = opts.perConcept ?? Math.max(1, Math.ceil(n / Math.max(1, lists.size)));
  const out: Candidate[] = [];
  const count = new Map<string, number>();
  // Round-robin across ideas (interleaving), best-fitting question first; an idea goes past its share only when
  // no other idea has questions left.
  while (out.length < n) {
    let added = false;
    for (const [concept, list] of lists) {
      if (out.length >= n || !list.length) continue;
      const othersLeft = [...lists].some(([k, l]) => k !== concept && l.length && (count.get(k) ?? 0) < cap);
      if ((count.get(concept) ?? 0) >= cap && othersLeft) continue;
      out.push(list.shift()!);
      count.set(concept, (count.get(concept) ?? 0) + 1);
      added = true;
    }
    if (!added) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Measuring the model                                                 */
/* ------------------------------------------------------------------ */

export interface Scored {
  p: number;
  outcome: number;
}

/** Brier score, log loss and a 10-bin reliability table (predicted vs actual), for predictions made before answers. */
export function calibration(rows: Scored[]) {
  const n = rows.length;
  if (!n) return { n: 0, brier: null, logLoss: null, bins: [] as { from: number; to: number; n: number; predicted: number; actual: number }[] };
  let brier = 0;
  let ll = 0;
  const bins = Array.from({ length: 10 }, (_, i) => ({ from: i / 10, to: (i + 1) / 10, n: 0, predicted: 0, actual: 0 }));
  for (const r of rows) {
    const o = r.outcome >= 0.5 ? 1 : 0;
    const p = Math.min(0.999, Math.max(0.001, r.p));
    brier += (p - o) ** 2;
    ll += -(o * Math.log(p) + (1 - o) * Math.log(1 - p));
    const bin = bins[Math.min(9, Math.floor(r.p * 10))];
    bin.n++;
    bin.predicted += r.p;
    bin.actual += o;
  }
  return {
    n,
    brier: round3(brier / n),
    logLoss: round3(ll / n),
    bins: bins.filter((b) => b.n).map((b) => ({ ...b, predicted: round3(b.predicted / b.n), actual: round3(b.actual / b.n) })),
  };
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/* ------------------------------------------------------------------ */
/* Dynamic difficulty calibration (with hysteresis)                    */
/* ------------------------------------------------------------------ */

export interface DifficultyChoice {
  level: Difficulty;
  /** Predicted chance of a right answer to aim for (higher = gentler, lower = harder). */
  target: number;
  /** Short human-readable pacing badge. */
  label: string;
  /** One plain sentence explaining why this pacing was chosen (no jargon or decimals). */
  why: string;
}

export interface DifficultyInput {
  pNow: number;
  attempts: number;
  graded: number;
  wrongStreak: number;
  repeatWrong: number;
  lastOutcome: number | null;
  last3: number[];
}

/**
 * Calibrates practice difficulty from mastery, recent trajectory and unresolved mistakes, with hysteresis so a
 * single lucky or unlucky answer never causes erratic jumping:
 * - Drops to "easy" (gentler target) only on sustained struggle: two wrong in a row, a recurring mistake whose
 *   last answer missed, or low predicted mastery (< 45%) after at least two attempts.
 * - Steps up to "hard" (stretch target) only on sustained strength: predicted mastery >= 80%, no active wrong
 *   streak, at least two graded answers, and at least two of the last three answers right.
 * - Otherwise holds steady at "medium" (the class's base target, 75% by default).
 */
export function calibrateDifficulty(state: DifficultyInput | null | undefined, baseTarget = 0.75): DifficultyChoice {
  const base = clamp(Number.isFinite(baseTarget) ? baseTarget : 0.75, 0.65, 0.85);
  if (!state || state.attempts === 0) {
    return {
      level: "medium",
      target: round2(base),
      label: "At your level",
      why: "Starting at a steady pace while the tutor learns your level.",
    };
  }
  const recentRight = state.last3.slice(0, 3).filter((o) => o >= 0.7).length;
  const struggling =
    state.wrongStreak >= 2 ||
    (state.repeatWrong >= 1 && state.lastOutcome !== null && state.lastOutcome < 0.7) ||
    (state.attempts >= 2 && state.pNow < 0.45);
  if (struggling) {
    const target = round2(clamp(Math.max(base + 0.1, 0.85), 0.8, 0.88));
    const why =
      state.wrongStreak >= 2
        ? "Aiming gentler after two misses in a row so you can rebuild momentum."
        : state.repeatWrong >= 1 && state.lastOutcome !== null && state.lastOutcome < 0.7
          ? "Aiming gentler to clear up a recurring mistake before stepping back up."
          : "Aiming gentler while this idea is still settling in.";
    return { level: "easy", target, label: "Building confidence", why };
  }
  const readyToStretch =
    state.pNow >= 0.8 &&
    state.wrongStreak === 0 &&
    state.graded >= 2 &&
    recentRight >= 2;
  if (readyToStretch) {
    const target = round2(clamp(Math.min(base - 0.12, 0.62), 0.55, 0.65));
    return {
      level: "hard",
      target,
      label: "Stretch",
      why: "Stepping up to harder questions after a strong run of right answers.",
    };
  }
  return {
    level: "medium",
    target: round2(base),
    label: "At your level",
    why: "Pitched right where you're challenged without getting stuck.",
  };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
