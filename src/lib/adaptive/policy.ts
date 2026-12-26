// Picks a student's next step. Pure: the inputs are the class's material in course order, what the student model
// knows about each idea, today's history and the lecturer's settings. Every candidate gets a score and a plain
// reason; the best one is the recommendation and two others are offered as alternatives.
import { abilityNow, isMastered, sigmoid } from "./model";

export const POLICY_VERSION = "policy-1";

export interface CatalogConcept {
  key: string;
  label: string;
  order: number;
  docId: string;
  docTitle: string;
  /** The lesson part that teaches it, when the document has a whiteboard lesson. */
  lesson?: { setId: string; section: number; parts: number; hasLab: boolean };
  /** How many practice questions the class's quizzes have on it. */
  questions: number;
}

export interface ConceptState {
  key: string;
  label: string;
  theta: number; // overall ability in the class
  delta: number;
  attempts: number;
  asked: number;
  lastOutcome: number | null;
  lastSeenAt: Date | null;
  intervalDays: number;
  nextReviewAt: Date | null;
  misconception: string | null;
  /** When that mistake was made: an old one doesn't drive the next step. */
  misconceptionAt?: Date | null;
  repeatWrong: number;
  wrongStreak: number;
  correct: number;
  wrong: number;
  /** For "mastered": graded answers, how many were medium or hard, the last three outcomes, first and last dates. */
  graded: number;
  hardOrMedium: number;
  last3: number[];
  firstAt: Date | null;
}

export interface AdaptiveSettings {
  mode: "adaptive" | "follow";
  focus: string[];
  focusUntil: string | null;
  hidden: string[];
  target: number;
  order: string[];
}

export const DEFAULT_SETTINGS: AdaptiveSettings = { mode: "adaptive", focus: [], focusUntil: null, hidden: [], target: 0.75, order: [] };

export function readSettings(raw: unknown): AdaptiveSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<AdaptiveSettings>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []);
  const target = typeof r.target === "number" && Number.isFinite(r.target) ? Math.min(0.85, Math.max(0.65, r.target)) : 0.75;
  return {
    mode: r.mode === "follow" ? "follow" : "adaptive",
    focus: strs(r.focus).slice(0, 10),
    focusUntil: typeof r.focusUntil === "string" ? r.focusUntil : null,
    hidden: strs(r.hidden),
    target,
    order: strs(r.order),
  };
}

export interface Today {
  /** Reteach steps already given today, by idea. */
  reteaches: Record<string, number>;
  /** Steps taken today, by kind. */
  taken: Record<string, number>;
}

export type StepKind = "start" | "reteach" | "retry" | "focus" | "review" | "lesson" | "warmup" | "stretch" | "explore";

export type StepAction =
  | { type: "lesson"; docId: string; setId: string; section: number }
  | { type: "practice"; concepts: string[]; target: number; n: number }
  | { type: "chat"; docId: string; prompt: string }
  | { type: "doc"; docId: string }
  | { type: "home" };

export interface Step {
  kind: StepKind;
  /** What to do, as the card's heading: "Go over Fractions with the tutor". */
  title: string;
  /** Why, as one full sentence for the student: 'Last time you chose "3/5" instead of "2/3".' */
  why: string;
  /** The same step in the third person, for the lecturer: "Going over Fractions with the tutor: chose ...". */
  forTeacher: string;
  /** Title and why together, as logged. */
  reason: string;
  evidence: string[];
  concepts: string[];
  action: StepAction;
  /** After a warm-up, the lesson part it leads into, and its name. */
  then?: StepAction;
  thenLabel?: string;
  score: number;
}

export interface Decision {
  chosen: Step;
  alternatives: Step[];
  candidates: Step[];
  /** Ideas the tutor has reteached twice today without success: worth the lecturer's attention. */
  flagged: string[];
}

const DAY = 86_400_000;
/** The memory's own line for a right answer. */
const RIGHT = 0.7;

/** The first sentence of a stored mistake (quotes may hold full stops, as in "0.5"). */
function firstSentence(m: string): string {
  let inQuote = false;
  for (let i = 0; i < m.length; i++) {
    if (m[i] === '"') inQuote = !inQuote;
    else if (!inQuote && (m[i] === "." || m[i] === ";") && (i === m.length - 1 || m[i + 1] === " ")) return m.slice(0, i);
  }
  return m;
}

/** A stored mistake in the third person, for the lecturer: 'chose "Red" instead of "Green"'. */
export function mistakeClause(m: string): string {
  const t = firstSentence(m.trim());
  if (/^(Chose|Said|Wrote|Got|Left|Missed|Also picked|Code passed) /.test(t)) return `${t[0].toLowerCase()}${t.slice(1)}`;
  return `feedback said "${t}"`;
}

/** A stored mistake for the student: 'Last time you chose "Red" instead of "Green".' */
export function mistakeSentence(m: string): string {
  const t = firstSentence(m.trim());
  if (/^Code passed /.test(t)) return `Last time your ${t[0].toLowerCase()}${t.slice(1)}.`;
  if (/^(Chose|Said|Wrote|Got|Left|Missed|Also picked) /.test(t)) return `Last time you ${t[0].toLowerCase()}${t.slice(1)}.`;
  return `Last time's feedback said: "${t}".`;
}

function record(st: ConceptState): string {
  if (!st.correct && !st.wrong) return "Your answers so far were partly right";
  const parts = [st.correct ? `${st.correct} right` : "", st.wrong ? `${st.wrong} wrong` : ""].filter(Boolean);
  return `${parts.join(", ")} so far`;
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function list(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

function daysAgo(d: Date | null, now: Date): string {
  if (!d) return "";
  const n = Math.floor((now.getTime() - d.getTime()) / DAY);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

export function decide(input: { catalog: CatalogConcept[]; states: ConceptState[]; settings: AdaptiveSettings; today: Today; now?: Date }): Decision {
  const now = input.now ?? new Date();
  const s = input.settings;
  const hidden = new Set(s.hidden);
  const catalog = input.catalog.filter((c) => !hidden.has(c.key)).sort((a, b) => a.order - b.order);
  const inCatalog = new Set(catalog.map((c) => c.key));
  const byKey = new Map(input.states.map((st) => [st.key, st]));
  const pNow = (st: ConceptState) => sigmoid(abilityNow(st.theta + st.delta, st.lastSeenAt, st.intervalDays, now));
  const states = input.states.filter((st) => !hidden.has(st.key) && (inCatalog.has(st.key) || st.attempts > 0));
  const concept = (key: string) => catalog.find((c) => c.key === key);
  const cands: Step[] = [];
  const flagged: string[] = [];
  const add = (st: Omit<Step, "reason">) => cands.push({ ...st, reason: `Next: ${st.title}. ${st.why}` });
  const reviewShare = (input.today.taken.review ?? 0) / Math.max(1, Object.values(input.today.taken).reduce((a, b) => a + b, 0));
  const focusShare = (input.today.taken.focus ?? 0) / Math.max(1, Object.values(input.today.taken).reduce((a, b) => a + b, 0));
  const practiceOr = (key: string, n: number, target: number): StepAction | null => {
    const c = concept(key);
    if (c && c.questions > 0) return { type: "practice", concepts: [key], target, n };
    if (c?.lesson) return { type: "lesson", docId: c.docId, setId: c.lesson.setId, section: c.lesson.section };
    return null;
  };

  // 1. A recent mistake: reteach the exact point, or just re-ask once if it looks like a slip.
  const hasMistake = (st: ConceptState) =>
    Boolean(st.misconception) && st.lastOutcome !== null && st.lastOutcome < RIGHT &&
    (!st.misconceptionAt || now.getTime() - st.misconceptionAt.getTime() < 7 * DAY);
  for (const st of states) {
    if (!hasMistake(st)) continue;
    const p = pNow(st);
    const c = concept(st.key);
    const gap = p < 0.6 || st.repeatWrong >= 1;
    if (gap) {
      if ((input.today.reteaches[st.key] ?? 0) >= 2) {
        flagged.push(st.key);
        continue;
      }
      const action: StepAction | null = c ? { type: "chat", docId: c.docId, prompt: `Explain "${st.label}" again. I got it wrong last time.` } : null;
      if (!action) continue;
      add({
        kind: "reteach",
        title: `Go over ${st.label} with the tutor`,
        why: mistakeSentence(st.misconception!),
        forTeacher: `Going over ${st.label} with the tutor: ${mistakeClause(st.misconception!)}`,
        evidence: [record(st), st.repeatWrong ? "The same idea went wrong twice in a row" : `You got this wrong ${daysAgo(st.misconceptionAt ?? st.lastSeenAt, now)}`],
        concepts: [st.key],
        action,
        score: 100 + (0.6 - p) * 20,
      });
    } else {
      const action = practiceOr(st.key, 2, 0.8);
      if (!action) continue;
      add({
        kind: "retry",
        title: `Two quick questions on ${st.label}`,
        why: `${mistakeSentence(st.misconception!)} You usually get this right, so let's check it was a slip.`,
        forTeacher: `Checking ${st.label} after one slip: ${mistakeClause(st.misconception!)}`,
        evidence: [record(st)],
        concepts: [st.key],
        action,
        score: 90,
      });
    }
  }

  // 2. The lecturer's focus for the week (no more than about half of a day's steps).
  const focusOn = s.focus.length && (!s.focusUntil || new Date(s.focusUntil).getTime() >= now.getTime() - DAY);
  if (focusOn) {
    for (const key of s.focus) {
      const c = concept(key);
      if (!c) continue;
      const st = byKey.get(key);
      if (st && isMasteredState(st, pNow(st), now)) continue;
      const action: StepAction | null =
        st && st.attempts > 0 ? practiceOr(key, 4, s.target) : c.lesson ? { type: "lesson", docId: c.docId, setId: c.lesson.setId, section: c.lesson.section } : practiceOr(key, 4, s.target);
      if (!action) continue;
      add({
        kind: "focus",
        title: `${c.label}, this week's focus`,
        why: "Your lecturer picked this for the week.",
        forTeacher: `This week's focus: ${c.label}`,
        evidence: st?.attempts ? [record(st)] : ["You haven't practised it yet"],
        concepts: [key],
        action,
        score: focusShare >= 0.5 ? 55 : 95,
      });
      break;
    }
  }

  // 3. Spaced review of what's due, interleaved, at most about a third of the day's steps when new material is waiting.
  const due = states
    .filter((st) => st.attempts > 0 && st.nextReviewAt && st.nextReviewAt.getTime() <= now.getTime() && !hasMistake(st))
    .map((st) => ({ st, p: pNow(st) }))
    .sort((a, b) => a.p - b.p);
  const dueWithQuestions = due.filter((d) => (concept(d.st.key)?.questions ?? 0) > 0).slice(0, 4);
  const unseen = catalog.find((c) => !(byKey.get(c.key)?.attempts || byKey.get(c.key)?.asked));
  if (dueWithQuestions.length) {
    const labels = dueWithQuestions.map((d) => d.st.label);
    const one = dueWithQuestions.length === 1;
    add({
      kind: "review",
      title: `Quick review: ${list(labels.slice(0, 3))}`,
      why: `${one ? "It's" : "They're"} due today, so a short review now helps you keep ${one ? "it" : "them"}.`,
      forTeacher: `Reviewing ${list(labels.slice(0, 3))}`,
      evidence: dueWithQuestions.map((d) => `${d.st.label}: last practised ${daysAgo(d.st.lastSeenAt, now)}`),
      concepts: dueWithQuestions.map((d) => d.st.key),
      action: { type: "practice", concepts: dueWithQuestions.map((d) => d.st.key), target: 0.85, n: 5 },
      score: reviewShare >= 0.35 && unseen ? 50 : 70 + 2 * dueWithQuestions.length,
    });
  }

  // 4. Move ahead in the course order (always allowed, so students keep pace with the class), with a short warm-up
  //    first when the idea before it is still shaky.
  const nothingYet = !states.some((st) => st.attempts > 0);
  if (unseen) {
    const idx = catalog.indexOf(unseen);
    const prev = idx > 0 ? byKey.get(catalog[idx - 1].key) : undefined;
    const lessonAction: StepAction = unseen.lesson
      ? { type: "lesson", docId: unseen.docId, setId: unseen.lesson.setId, section: unseen.lesson.section }
      : unseen.questions > 0
        ? { type: "practice", concepts: [unseen.key], target: s.target, n: 4 }
        : { type: "doc", docId: unseen.docId };
    const where = unseen.lesson ? `Part ${unseen.lesson.section + 1} of the lesson on ${unseen.docTitle}` : `In ${unseen.docTitle}`;
    // Is this where the course itself begins, or where it begins once the lecturer's skipped topics are left out?
    const firstOfAll = [...input.catalog].sort((a, b) => a.order - b.order)[0]?.key === unseen.key;
    if (nothingYet) {
      add({
        kind: "start",
        title: `Start with ${unseen.label}`,
        why: firstOfAll ? "It's where this course begins." : "Your lecturer starts the course here.",
        forTeacher: `Starting with ${unseen.label}`,
        evidence: [where, "The steps adapt as you answer"],
        concepts: [unseen.key],
        action: lessonAction,
        score: 60,
      });
    } else if (prev && prev.attempts > 0 && pNow(prev) < 0.6 && s.mode === "adaptive" && (concept(prev.key)?.questions ?? 0) > 0) {
      add({
        kind: "warmup",
        title: `Warm up on ${prev.label}, then ${unseen.label}`,
        why: `${prev.label} is still a bit shaky, and ${unseen.label} builds on it.`,
        forTeacher: `Warming up on ${prev.label} before ${unseen.label}`,
        evidence: [`${prev.label}: ${record(prev)}`],
        concepts: [prev.key, unseen.key],
        action: { type: "practice", concepts: [prev.key], target: 0.8, n: 2 },
        then: lessonAction,
        thenLabel: unseen.label,
        score: 62,
      });
    } else {
      const before = idx > 0 ? catalog[idx - 1] : null;
      const ready = before && prev?.attempts ? pNow(prev) >= 0.6 : null;
      add({
        kind: "lesson",
        title: `Move on to ${unseen.label}`,
        why:
          ready === true
            ? `You're doing well with ${before!.label}, so you're ready for the next part.`
            : ready === false
              ? `It's next in your lecturer's order. ${before!.label} will come back for review.`
              : "It's the next part of the course.",
        forTeacher: `Moving on to ${unseen.label}`,
        evidence: [where, ...(before && prev?.attempts ? [`${before.label}: ${record(prev)}`] : [])],
        concepts: [unseen.key],
        action: lessonAction,
        score: s.mode === "follow" ? 75 : 60,
      });
    }
  }

  // 5. Stretch: harder questions on ideas that come easily, once nothing is due (adaptive mode only).
  if (s.mode === "adaptive" && !dueWithQuestions.length) {
    const easy = states
      .filter((st) => st.attempts > 0 && (concept(st.key)?.questions ?? 0) > 0)
      .map((st) => ({ st, p: pNow(st) }))
      .filter((x) => x.p >= 0.8 && !isMasteredState(x.st, x.p, now))
      .sort((a, b) => b.p - a.p)[0];
    if (easy) {
      add({
        kind: "stretch",
        title: `Harder questions on ${easy.st.label}`,
        why: `${cap(rightOfLast(easy.st))}, so let's make sure you can do the hard ones too.`,
        forTeacher: `Trying harder questions on ${easy.st.label}`,
        evidence: [record(easy.st)],
        concepts: [easy.st.key],
        action: { type: "practice", concepts: [easy.st.key], target: 0.6, n: 4 },
        score: 40,
      });
    }
  }

  // Always something to fall back on: a mix from across the class, or the tutor when there are no quizzes yet.
  if (catalog.some((c) => c.questions > 0)) {
    const upToDate = !cands.length;
    add({
      kind: "explore",
      title: upToDate ? "You're up to date" : "Mixed practice from this course",
      why: upToDate ? "Nothing is due right now, so here's a mix of 5 questions from this course to keep it all fresh." : "A mix of 5 questions from this course, to keep it all fresh.",
      forTeacher: upToDate ? "Mixed practice: nothing is due" : "Mixed practice",
      evidence: [],
      concepts: [],
      action: { type: "practice", concepts: [], target: s.target, n: 5 },
      score: 1,
    });
  } else if (!cands.length) {
    add({
      kind: "explore",
      title: catalog.length ? "You're up to date" : "Nothing to suggest yet",
      why: catalog.length ? "Nothing is due right now. Go through your review cards or ask the tutor about anything." : "Once this class has lessons or quizzes, your next step shows here.",
      forTeacher: catalog.length ? "Nothing is due" : "Waiting for lessons or quizzes",
      evidence: [],
      concepts: [],
      action: catalog[0] ? { type: "doc", docId: catalog[0].docId } : { type: "home" },
      score: 1,
    });
  }

  cands.sort((a, b) => b.score - a.score);
  const chosen = cands[0];
  const alternatives: Step[] = [];
  for (const c of cands.slice(1)) {
    if (alternatives.length >= 2) break;
    if (c.kind === chosen.kind && c.concepts.join() === chosen.concepts.join()) continue;
    if (alternatives.some((a) => a.kind === c.kind)) continue;
    alternatives.push(c);
  }
  return { chosen, alternatives, candidates: cands, flagged };
}

function rightOfLast(st: ConceptState): string {
  const n = st.last3.length;
  const r = st.last3.filter((o) => o >= 0.7).length;
  return n && r === n ? `you got the last ${n === 1 ? "one" : n} right` : "you've mostly been getting it right";
}

function isMasteredState(st: ConceptState, p: number, now: Date): boolean {
  return isMastered({ pNow: p, graded: st.graded, hardOrMedium: st.hardOrMedium, last3: st.last3, firstAt: st.firstAt, lastAt: st.lastSeenAt ?? now });
}
