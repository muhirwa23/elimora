// Picks a student's next step. Pure: the inputs are the class's material in course order, what the student model
// knows about each idea, today's history and the lecturer's settings. Every candidate gets a score and a plain
// reason; the best one is the recommendation and two others are offered as alternatives.
import { abilityNow, calibrateDifficulty, isMastered, sigmoid, type DifficultyChoice, type DifficultyInput } from "./model";
import { isDueForRefresh, type FsrsRefreshStatus, type FsrsState } from "./fsrs";
import { MOCK_HIDDEN_MISTAKE } from "../memory/core";
import { safeMistakeText } from "../memory/safe-text";

export const POLICY_VERSION = "policy-2";

export type LabKind = "graph" | "sheet" | "code";

export interface CatalogLab {
  /** Beat key inside the whiteboard lesson, e.g. "s1-2". */
  step: string;
  kind: LabKind;
  title: string;
}

export interface CatalogConcept {
  key: string;
  label: string;
  order: number;
  docId: string;
  docTitle: string;
  /** The lesson part that teaches it, when the document has a whiteboard lesson. */
  lesson?: { setId: string; section: number; parts: number; hasLab: boolean; lab?: CatalogLab };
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
  /** Hands-on lab history on this idea (optional for callers/tests that don't track labs). */
  labAttempts?: number;
  labPassed?: number;
  lastLabOutcome?: number | null;
  /** FSRS forgetting-curve state (optional for backward compatibility with older rows/tests). */
  fsrs?: Partial<FsrsState> | null;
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

export interface TakenStep {
  kind: StepKind;
  concepts: string[];
  /** Minutes ago the student started this step. */
  minutesAgo: number;
}

export interface Today {
  /** Reteach steps already given today, by idea. */
  reteaches: Record<string, number>;
  /** Steps taken today, by kind. */
  taken: Record<string, number>;
  /** Steps the student already started today, newest first, for anti-looping and post-lesson progression. */
  recentTaken?: TakenStep[];
}

export type StepKind = "start" | "reteach" | "retry" | "fix_mistake" | "lab" | "focus" | "review" | "lesson" | "warmup" | "stretch" | "explore";

export type StepAction =
  | { type: "lesson"; docId: string; setId: string; section: number }
  | { type: "lab"; docId: string; setId: string; section: number; step: string; labKind: LabKind; labTitle?: string }
  | { type: "practice"; concepts: string[]; target: number; n: number }
  | { type: "fix_mistake"; concept: string; conceptLabel: string }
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
  /** Dynamic pacing chosen for practice steps, surfaced to the student in plain words. */
  difficulty?: DifficultyChoice;
  /** FSRS memory retention badge when a concept is fading or due for refresh. */
  retention?: { retrievability: number | null; status: FsrsRefreshStatus["status"]; label: string; dueAt?: string | null };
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

const KIND_PRIORITY: Record<StepKind, number> = {
  reteach: 0,
  fix_mistake: 1,
  lab: 2,
  focus: 3,
  retry: 4,
  review: 5,
  warmup: 6,
  start: 7,
  lesson: 8,
  stretch: 9,
  explore: 10,
};

/**
 * Pedagogical gating rule for "Fix the Tutor's Mistake" (2025 erroneous worked-example meta-analysis):
 * NEVER show erroneous worked examples cold to a beginner (attempts === 0) or without a recorded misconception.
 */
export function canRecommendFixMistake(st: ConceptState, now: Date = new Date()): boolean {
  if (st.attempts < 1) return false;
  if (!st.misconception || !st.misconception.trim()) return false;
  // A mock exam's mistake stays a placeholder until its feedback opens: nothing to build an exercise on yet.
  if (st.misconception.trim() === MOCK_HIDDEN_MISTAKE) return false;
  if (st.misconceptionAt && now.getTime() - st.misconceptionAt.getTime() > 21 * DAY) return false;
  return true;
}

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
/** A student's mistake as the lecturer's line shows it: only text the app wrote itself, never the student's own words. */
export function mistakeClause(m: string): string {
  const safe = safeMistakeText(m);
  if (!safe) return "after a recent mistake";
  const t = firstSentence(safe.trim());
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

export function labKindLabel(kind: LabKind): string {
  if (kind === "graph") return "graph lab";
  if (kind === "sheet") return "spreadsheet lab";
  return "coding lab";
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

function diffInput(st: ConceptState, p: number): DifficultyInput {
  return {
    pNow: p,
    attempts: st.attempts,
    graded: st.graded,
    wrongStreak: st.wrongStreak,
    repeatWrong: st.repeatWrong,
    lastOutcome: st.lastOutcome,
    last3: st.last3,
  };
}

function labActionFor(c: CatalogConcept): StepAction | null {
  const lab = c.lesson?.lab;
  if (!c.lesson || !lab) return null;
  return {
    type: "lab",
    docId: c.docId,
    setId: c.lesson.setId,
    section: c.lesson.section,
    step: lab.step,
    labKind: lab.kind,
    labTitle: lab.title,
  };
}

/** A lesson part without its lab, for a device where labs don't open (a phone): nothing leads to a lab there. */
function withoutLab(c: CatalogConcept): CatalogConcept {
  if (!c.lesson?.lab && !c.lesson?.hasLab) return c;
  const { lab: _lab, ...lesson } = c.lesson;
  void _lab;
  return { ...c, lesson: { ...lesson, hasLab: false } };
}

export function decide(input: {
  catalog: CatalogConcept[];
  states: ConceptState[];
  settings: AdaptiveSettings;
  today: Today;
  now?: Date;
  /** False on a phone: labs open only on a laptop, desktop or tablet, so no step leads to one. Default true. */
  labs?: boolean;
  /** A student's own space: no lecturer set the order or the focus, so the reasons don't mention one. */
  personal?: boolean;
}): Decision {
  const now = input.now ?? new Date();
  const personal = input.personal === true;
  const s = input.settings;
  const hidden = new Set(s.hidden);
  const catalog = input.catalog
    .filter((c) => !hidden.has(c.key))
    .map((c) => (input.labs === false ? withoutLab(c) : c))
    .sort((a, b) => a.order - b.order);
  const inCatalog = new Set(catalog.map((c) => c.key));
  const byKey = new Map(input.states.map((st) => [st.key, st]));
  const pNow = (st: ConceptState) => sigmoid(abilityNow(st.theta + st.delta, st.lastSeenAt, st.intervalDays, now));
  const states = input.states.filter((st) => !hidden.has(st.key) && (inCatalog.has(st.key) || st.attempts > 0));
  const concept = (key: string) => catalog.find((c) => c.key === key);
  const recentTaken = input.today.recentTaken ?? [];
  const cands: Step[] = [];
  const flagged: string[] = [];
  const labAdded = new Set<string>();
  const add = (st: Omit<Step, "reason">) => cands.push({ ...st, reason: `Next: ${st.title}. ${st.why}` });

  const totalTaken = Object.values(input.today.taken).reduce((a, b) => a + b, 0);
  const reviewShare = (input.today.taken.review ?? 0) / Math.max(1, totalTaken);
  const focusShare = (input.today.taken.focus ?? 0) / Math.max(1, totalTaken);

  const justTookLesson = (key: string) =>
    recentTaken.some((t) => (t.kind === "lesson" || t.kind === "start") && t.concepts.includes(key) && t.minutesAgo <= 180);

  const recentSameStepMinutes = (kind: StepKind, concepts: string[]): number | null => {
    const primary = concepts[0];
    const match = recentTaken.find((t) => {
      if (t.kind !== kind) return false;
      if (!primary) return t.concepts.length === 0;
      return t.concepts.includes(primary);
    });
    return match ? match.minutesAgo : null;
  };

  const practiceOr = (key: string, n: number, target: number): StepAction | null => {
    const c = concept(key);
    if (c && c.questions > 0) return { type: "practice", concepts: [key], target, n };
    if (c?.lesson) return { type: "lesson", docId: c.docId, setId: c.lesson.setId, section: c.lesson.section };
    return null;
  };

  // 1. A recent mistake: reteach the exact point, switch to hands-on lab when available, or re-ask once if it looks like a slip.
  const hasMistake = (st: ConceptState) =>
    Boolean(st.misconception?.trim()) && st.misconception!.trim() !== MOCK_HIDDEN_MISTAKE && st.lastOutcome !== null && st.lastOutcome < RIGHT &&
    (!st.misconceptionAt || now.getTime() - st.misconceptionAt.getTime() < 7 * DAY);
  for (const st of states) {
    if (!hasMistake(st)) continue;
    const p = pNow(st);
    const c = concept(st.key);
    const gap = p < 0.6 || st.repeatWrong >= 1;
    if (gap) {
      const reteachCount = input.today.reteaches[st.key] ?? 0;
      const labAction = c ? labActionFor(c) : null;
      const failedLab = st.lastLabOutcome !== null && st.lastLabOutcome !== undefined && st.lastLabOutcome < RIGHT;
      const labUnpassed = (st.labPassed ?? 0) === 0;
      const preferHandsOn = Boolean(labAction) && (failedLab || (reteachCount >= 1 && labUnpassed) || (st.repeatWrong >= 1 && (st.labAttempts ?? 0) === 0));
      if (labAction && c?.lesson?.lab && preferHandsOn) {
        const word = labKindLabel(c.lesson.lab.kind);
        const switchFromTalk = reteachCount >= 1 || failedLab;
        labAdded.add(st.key);
        add({
          kind: "lab",
          title: `Try the ${word} on ${st.label}`,
          why: failedLab
            ? `${mistakeSentence(st.misconception!)} Have another go in the ${word} to nail the method.`
            : reteachCount >= 1
              ? `${mistakeSentence(st.misconception!)} Trying it hands-on in the ${word} can make it click faster than reading another explanation.`
              : `${mistakeSentence(st.misconception!)} Working it out in the ${word} helps clear up the pattern.`,
          forTeacher: `Trying the ${word} on ${st.label}: ${mistakeClause(st.misconception!)}`,
          evidence: [
            record(st),
            failedLab ? `The ${word} tripped you up last time` : reteachCount >= 1 ? "Switching from explanation to hands-on practice" : "Hands-on practice helps fix repeated slips",
          ],
          concepts: [st.key],
          action: labAction,
          score: switchFromTalk ? 104 + (0.6 - p) * 20 : 96 + (0.6 - p) * 10,
        });
      }
      if (reteachCount >= 2) {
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
      const diff = calibrateDifficulty(diffInput(st, p), s.target);
      const target = Math.max(0.8, diff.target);
      const action = practiceOr(st.key, 2, target);
      if (!action) continue;
      add({
        kind: "retry",
        title: `Two quick questions on ${st.label}`,
        why: `${mistakeSentence(st.misconception!)} You usually get this right, so let's check it was a slip.`,
        forTeacher: `Checking ${st.label} after one slip: ${mistakeClause(st.misconception!)}`,
        evidence: [record(st)],
        concepts: [st.key],
        action,
        ...(action.type === "practice" ? { difficulty: { ...diff, target } } : {}),
        score: 90,
      });
    }
  }

  // 1b. Fix the Tutor's Mistake: erroneous worked example seeded from the student's real recorded misconception.
  // Strictly gated by prior exposure (attempts >= 1) and a non-empty misconception so beginners never get it cold.
  for (const st of states) {
    if (!canRecommendFixMistake(st, now)) continue;
    const p = pNow(st);
    const fsrsStatus = isDueForRefresh(st.fsrs, now);
    const reteachCount = input.today.reteaches[st.key] ?? 0;
    const activeMistake = hasMistake(st);
    if (!activeMistake && !fsrsStatus.due) continue;
    const moderateMastery = p >= 0.45;
    let score = 85;
    if (activeMistake && (fsrsStatus.due || (st.repeatWrong >= 1 && reteachCount >= 1))) {
      score = 106;
    } else if (!activeMistake && fsrsStatus.due) {
      score = 96;
    } else if (activeMistake && moderateMastery && reteachCount >= 1) {
      score = 102;
    }
    if (s.mode === "follow" && !activeMistake) {
      score = Math.min(score, 72);
    }
    const retention = fsrsStatus.retrievability !== null
      ? { retrievability: fsrsStatus.retrievability, status: fsrsStatus.status, label: fsrsStatus.label, dueAt: st.fsrs?.dueAt ? new Date(st.fsrs.dueAt).toISOString() : null }
      : undefined;
    const recallPct = fsrsStatus.retrievability !== null ? Math.round(fsrsStatus.retrievability * 100) : null;
    add({
      kind: "fix_mistake",
      title: `Spot the tutor's mistake on ${st.label}`,
      why: fsrsStatus.due
        ? `${mistakeSentence(st.misconception!)} Recall is fading — catching this exact mistake in a worked solution locks it in.`
        : `${mistakeSentence(st.misconception!)} Spot the same slip in a worked example and explain why it's wrong.`,
      forTeacher: `Spotting a worked-example mistake on ${st.label}: ${mistakeClause(st.misconception!)}`,
      evidence: [
        record(st),
        ...(recallPct !== null && fsrsStatus.due ? [`Estimated recall: ${recallPct}% (${fsrsStatus.label.toLowerCase()})`] : []),
        "Explaining why a step is wrong builds stronger recall than re-reading",
      ],
      concepts: [st.key],
      action: { type: "fix_mistake", concept: st.key, conceptLabel: st.label },
      ...(retention ? { retention } : {}),
      score,
    });
  }

  // 2. The lecturer's focus for the week (no more than about half of a day's steps).
  const focusOn = s.focus.length && (!s.focusUntil || new Date(s.focusUntil).getTime() >= now.getTime() - DAY);
  if (focusOn) {
    for (const key of s.focus) {
      const c = concept(key);
      if (!c) continue;
      const st = byKey.get(key);
      const p = st ? pNow(st) : 0.5;
      if (st && isMasteredState(st, p, now)) continue;
      const diff = calibrateDifficulty(st ? diffInput(st, p) : null, s.target);
      const action: StepAction | null =
        st && st.attempts > 0
          ? practiceOr(key, 4, diff.target)
          : c.lesson
            ? { type: "lesson", docId: c.docId, setId: c.lesson.setId, section: c.lesson.section }
            : practiceOr(key, 4, diff.target);
      if (!action) continue;
      add({
        kind: "focus",
        title: `${c.label}, this week's focus`,
        why: personal ? "You picked this to focus on this week." : "Your lecturer picked this for the week.",
        forTeacher: `This week's focus: ${c.label}`,
        evidence: st?.attempts ? [record(st), ...(action.type === "practice" ? [diff.why] : [])] : ["You haven't practised it yet"],
        concepts: [key],
        action,
        ...(action.type === "practice" ? { difficulty: diff } : {}),
        score: focusShare >= 0.5 ? 55 : 95,
      });
      const focusLab = labActionFor(c);
      if (focusLab && c.lesson?.lab && st && st.attempts > 0 && (st.labPassed ?? 0) === 0 && !labAdded.has(key)) {
        const word = labKindLabel(c.lesson.lab.kind);
        labAdded.add(key);
        add({
          kind: "lab",
          title: `Try the ${word} on ${c.label}`,
          why: `${personal ? "You picked" : "Your lecturer picked"} ${c.label} for this week, and the ${word} lets you practise it hands-on.`,
          forTeacher: `Trying the ${word} on ${c.label} (this week's focus)`,
          evidence: [record(st), `Hands-on ${word} in ${c.docTitle}`],
          concepts: [key],
          action: focusLab,
          score: focusShare >= 0.5 ? 52 : 84,
        });
      }
      break;
    }
  }

  // 3. Autonomous hands-on lab: apply a lesson just opened or cement an idea in the productive zone.
  const labCandidate = (() => {
    // First priority: a concept whose lesson was just opened today and has an unpassed lab.
    for (const c of catalog) {
      if (labAdded.has(c.key) || !c.lesson?.lab) continue;
      const st = byKey.get(c.key);
      if ((st?.labPassed ?? 0) > 0) continue;
      if (justTookLesson(c.key)) return { c, st, mode: "post-lesson" as const };
    }
    // Second priority: an attempted idea in the productive zone whose lab hasn't been passed yet.
    const productive = catalog
      .filter((c) => !labAdded.has(c.key) && Boolean(c.lesson?.lab))
      .map((c) => ({ c, st: byKey.get(c.key) }))
      .filter((x): x is { c: CatalogConcept; st: ConceptState } => {
        if (!x.st || x.st.attempts === 0 || (x.st.labPassed ?? 0) > 0 || hasMistake(x.st)) return false;
        const p = pNow(x.st);
        return p >= 0.5 && p < 0.88 && !isMasteredState(x.st, p, now);
      })
      .sort((a, b) => pNow(a.st) - pNow(b.st));
    if (productive[0]) return { c: productive[0].c, st: productive[0].st, mode: "apply" as const };
    return null;
  })();

  if (labCandidate) {
    const { c, st, mode } = labCandidate;
    const lab = c.lesson!.lab!;
    const labAction = labActionFor(c)!;
    const word = labKindLabel(lab.kind);
    labAdded.add(c.key);
    add({
      kind: "lab",
      title: `Try the ${word} on ${c.label}`,
      why:
        mode === "post-lesson"
          ? `You just went through ${c.label}; trying it hands-on in the ${word} helps it stick.`
          : `You've started ${c.label}, and working through the ${word} turns it into hands-on skill.`,
      forTeacher: `Trying the ${word} on ${c.label}`,
      evidence: [
        ...(st?.attempts ? [record(st)] : [`You just opened part ${c.lesson!.section + 1} of ${c.docTitle}`]),
        `Interactive ${word} in ${c.docTitle}`,
      ],
      concepts: [c.key],
      action: labAction,
      score: mode === "post-lesson" ? 82 : 76,
    });
  }

  // 4. Spaced review of what's due (combining legacy nextReviewAt and FSRS forgetting-curve retrievability),
  // interleaved, at most about a third of the day's steps when new material is waiting.
  const due = states
    .map((st) => ({ st, p: pNow(st), fsrsStatus: isDueForRefresh(st.fsrs, now) }))
    .filter(({ st, p, fsrsStatus }) => {
      if (st.attempts <= 0 || hasMistake(st)) return false;
      const legacyDue = Boolean(st.nextReviewAt && st.nextReviewAt.getTime() <= now.getTime());
      const fsrsFading = fsrsStatus.due && (p >= 0.45 || st.correct >= 1);
      return legacyDue || fsrsFading;
    })
    .sort((a, b) => {
      const ar = a.fsrsStatus.retrievability ?? 1;
      const br = b.fsrsStatus.retrievability ?? 1;
      if (a.fsrsStatus.due !== b.fsrsStatus.due) return a.fsrsStatus.due ? -1 : 1;
      if (Math.abs(ar - br) > 0.02) return ar - br;
      return a.p - b.p;
    });
  const dueWithQuestions = due.filter((d) => (concept(d.st.key)?.questions ?? 0) > 0).slice(0, 4);
  const postLessonCheck = catalog.find((c) => justTookLesson(c.key) && !(byKey.get(c.key)?.attempts) && c.questions > 0);
  const unseen =
    catalog.find((c) => !(byKey.get(c.key)?.attempts || byKey.get(c.key)?.asked || justTookLesson(c.key))) ??
    catalog.find((c) => !(byKey.get(c.key)?.attempts || byKey.get(c.key)?.asked));

  if (dueWithQuestions.length) {
    const labels = dueWithQuestions.map((d) => d.st.label);
    const one = dueWithQuestions.length === 1;
    const fsrsDriven = dueWithQuestions.filter((d) => d.fsrsStatus.due);
    const mostUrgentFsrs = fsrsDriven[0];
    const fsrsBoost = mostUrgentFsrs ? (mostUrgentFsrs.fsrsStatus.status === "due" ? 18 : 12) : 0;
    const reviewDiff: DifficultyChoice = {
      level: "easy",
      target: 0.85,
      label: "Review pace",
      why: "Aimed for smooth recall so older ideas stay fresh.",
    };
    const retention = mostUrgentFsrs
      ? {
          retrievability: mostUrgentFsrs.fsrsStatus.retrievability,
          status: mostUrgentFsrs.fsrsStatus.status,
          label: mostUrgentFsrs.fsrsStatus.label,
          dueAt: mostUrgentFsrs.st.fsrs?.dueAt ? new Date(mostUrgentFsrs.st.fsrs.dueAt).toISOString() : null,
        }
      : undefined;
    add({
      kind: "review",
      title: `Quick review: ${list(labels.slice(0, 3))}`,
      why: mostUrgentFsrs
        ? "Due for a quick memory refresh — recall is fading."
        : `${one ? "It's" : "They're"} due today, so a short review now helps you keep ${one ? "it" : "them"}.`,
      forTeacher: `Reviewing ${list(labels.slice(0, 3))}`,
      evidence: dueWithQuestions.map((d) => {
        const rPct = d.fsrsStatus.retrievability !== null ? Math.round(d.fsrsStatus.retrievability * 100) : null;
        if (d.fsrsStatus.due && rPct !== null) {
          return `${d.st.label}: estimated recall ${rPct}% (${d.fsrsStatus.label.toLowerCase()})`;
        }
        return `${d.st.label}: last practised ${daysAgo(d.st.lastSeenAt, now)}`;
      }),
      concepts: dueWithQuestions.map((d) => d.st.key),
      action: { type: "practice", concepts: dueWithQuestions.map((d) => d.st.key), target: 0.85, n: 5 },
      difficulty: reviewDiff,
      ...(retention ? { retention } : {}),
      score: reviewShare >= 0.35 && unseen ? 50 : 70 + 2 * dueWithQuestions.length + fsrsBoost,
    });
  }

  // 4b. Post-lesson check: if the student just opened a lesson part and hasn't answered questions on it yet, follow up with practice.
  if (postLessonCheck) {
    const diff = calibrateDifficulty(null, s.target);
    add({
      kind: "retry",
      title: `Quick check on ${postLessonCheck.label}`,
      why: `You just opened the lesson on ${postLessonCheck.label}, so try a few quick questions to lock it in.`,
      forTeacher: `Checking ${postLessonCheck.label} after the lesson`,
      evidence: [`Part ${(postLessonCheck.lesson?.section ?? 0) + 1} of ${postLessonCheck.docTitle}`, diff.why],
      concepts: [postLessonCheck.key],
      action: { type: "practice", concepts: [postLessonCheck.key], target: diff.target, n: 3 },
      difficulty: diff,
      score: 78,
    });
  }

  // 5. Move ahead in the course order (always allowed, so students keep pace with the class), with a short warm-up
  //    first when a recent prerequisite before it is still shaky.
  const nothingYet = !states.some((st) => st.attempts > 0) && !recentTaken.some((t) => t.kind === "start" || t.kind === "lesson");
  if (unseen) {
    const idx = catalog.indexOf(unseen);
    // Look at the immediately preceding concept, or one step earlier in the same document if the immediate predecessor has no attempts yet.
    const prereqCandidate = (() => {
      for (const offset of [1, 2]) {
        const j = idx - offset;
        if (j < 0) break;
        const c = catalog[j];
        if (offset === 2 && c.docId !== unseen.docId) break;
        const st = byKey.get(c.key);
        if (st && st.attempts > 0) return { c, st };
      }
      return null;
    })();
    const prev = prereqCandidate?.st;
    const before = prereqCandidate?.c ?? (idx > 0 ? catalog[idx - 1] : null);
    const startDiff = calibrateDifficulty(null, s.target);
    const lessonAction: StepAction = unseen.lesson
      ? { type: "lesson", docId: unseen.docId, setId: unseen.lesson.setId, section: unseen.lesson.section }
      : unseen.questions > 0
        ? { type: "practice", concepts: [unseen.key], target: startDiff.target, n: 4 }
        : { type: "doc", docId: unseen.docId };
    const where = unseen.lesson ? `Part ${unseen.lesson.section + 1} of the lesson on ${unseen.docTitle}` : `In ${unseen.docTitle}`;
    // Is this where the course itself begins, or where it begins once the lecturer's skipped topics are left out?
    const firstOfAll = [...input.catalog].sort((a, b) => a.order - b.order)[0]?.key === unseen.key;
    if (nothingYet) {
      add({
        kind: "start",
        title: `Start with ${unseen.label}`,
        why: firstOfAll ? "It's where this course begins." : personal ? "It's where your material begins." : "Your lecturer starts the course here.",
        forTeacher: `Starting with ${unseen.label}`,
        evidence: [where, "The steps adapt as you answer"],
        concepts: [unseen.key],
        action: lessonAction,
        ...(lessonAction.type === "practice" ? { difficulty: startDiff } : {}),
        score: 60,
      });
    } else if (prev && prev.attempts > 0 && pNow(prev) < 0.6 && s.mode === "adaptive" && (concept(prev.key)?.questions ?? 0) > 0) {
      const warmDiff: DifficultyChoice = {
        level: "easy",
        target: 0.8,
        label: "Building confidence",
        why: "A gentle warm-up on the foundation before moving ahead.",
      };
      add({
        kind: "warmup",
        title: `Warm up on ${prev.label}, then ${unseen.label}`,
        why: `${prev.label} is still a bit shaky, and ${unseen.label} builds on it.`,
        forTeacher: `Warming up on ${prev.label} before ${unseen.label}`,
        evidence: [`${prev.label}: ${record(prev)}`],
        concepts: [prev.key, unseen.key],
        action: { type: "practice", concepts: [prev.key], target: 0.8, n: 2 },
        difficulty: warmDiff,
        then: lessonAction,
        thenLabel: unseen.label,
        score: 62,
      });
    } else {
      const ready = before && prev?.attempts ? pNow(prev) >= 0.6 : null;
      add({
        kind: "lesson",
        title: `Move on to ${unseen.label}`,
        why:
          ready === true
            ? `You're doing well with ${before!.label}, so you're ready for the next part.`
            : ready === false
              ? `It's next in ${personal ? "the order of your material" : "your lecturer's order"}. ${before!.label} will come back for review.`
              : "It's the next part of the course.",
        forTeacher: `Moving on to ${unseen.label}`,
        evidence: [where, ...(before && prev?.attempts ? [`${before.label}: ${record(prev)}`] : [])],
        concepts: [unseen.key],
        action: lessonAction,
        ...(lessonAction.type === "practice" ? { difficulty: startDiff } : {}),
        score: s.mode === "follow" ? 75 : 60,
      });
    }
  }

  // 6. Stretch: harder questions on ideas that come easily, once nothing is due (adaptive mode only).
  if (s.mode === "adaptive" && !dueWithQuestions.length) {
    const easy = states
      .filter((st) => st.attempts > 0 && (concept(st.key)?.questions ?? 0) > 0)
      .map((st) => ({ st, p: pNow(st) }))
      .filter((x) => x.p >= 0.8 && x.st.wrongStreak === 0 && !isMasteredState(x.st, x.p, now))
      .sort((a, b) => b.p - a.p)[0];
    if (easy) {
      const stretchDiff: DifficultyChoice = {
        level: "hard",
        target: 0.6,
        label: "Stretch",
        why: "Stepping up to harder questions after a strong run of right answers.",
      };
      add({
        kind: "stretch",
        title: `Harder questions on ${easy.st.label}`,
        why: `${cap(rightOfLast(easy.st))}, so let's make sure you can do the hard ones too.`,
        forTeacher: `Trying harder questions on ${easy.st.label}`,
        evidence: [record(easy.st), stretchDiff.why],
        concepts: [easy.st.key],
        action: { type: "practice", concepts: [easy.st.key], target: 0.6, n: 4 },
        difficulty: stretchDiff,
        score: 40,
      });
    }
  }

  // Always something to fall back on: a mix from across the class, or the tutor when there are no quizzes yet.
  if (catalog.some((c) => c.questions > 0)) {
    const upToDate = !cands.length;
    const exploreDiff = calibrateDifficulty(null, s.target);
    add({
      kind: "explore",
      title: upToDate ? "You're up to date" : "Mixed practice from this course",
      why: upToDate ? "Nothing is due right now, so here's a mix of 5 questions from this course to keep it all fresh." : "A mix of 5 questions from this course, to keep it all fresh.",
      forTeacher: upToDate ? "Mixed practice: nothing is due" : "Mixed practice",
      evidence: [],
      concepts: [],
      action: { type: "practice", concepts: [], target: s.target, n: 5 },
      difficulty: exploreDiff,
      score: 1,
    });
  } else if (!cands.length) {
    add({
      kind: "explore",
      title: catalog.length ? "You're up to date" : "Nothing to suggest yet",
      why: catalog.length ? "Nothing is due right now. Go through your review cards or ask the tutor about anything." : personal
          ? "Add some material and your next step will show here."
          : "Once this class has lessons or quizzes, your next step shows here.",
      forTeacher: catalog.length ? "Nothing is due" : "Waiting for lessons or quizzes",
      evidence: [],
      concepts: [],
      action: catalog[0] ? { type: "doc", docId: catalog[0].docId } : { type: "home" },
      score: 1,
    });
  }

  // Anti-looping cooldown: if the student already started this exact step recently, dampen its score so the tutor
  // offers a fresh, productive move instead of nagging with the same card (while keeping it available if nothing else fits).
  if (recentTaken.length > 0 && cands.length > 1) {
    for (const c of cands) {
      if (c.kind === "start") continue;
      const mins = recentSameStepMinutes(c.kind, c.concepts);
      if (mins === null) continue;
      if (mins <= 30) c.score -= 35;
      else if (mins <= 90) c.score -= 20;
    }
  }

  // Deterministic ranking: score first, then stable kind priority, then concept keys, then title.
  cands.sort(
    (a, b) =>
      b.score - a.score ||
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.concepts.join(",").localeCompare(b.concepts.join(",")) ||
      a.title.localeCompare(b.title),
  );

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
