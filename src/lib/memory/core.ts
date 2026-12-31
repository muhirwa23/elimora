// Pure parts of the learner memory: no database here, so they can be unit tested.
import type { Question } from "../study/schemas";

export type MemoryKind = "quiz" | "exam" | "practice" | "flashcard" | "lesson_check" | "chat" | "reteach" | "lab" | "mistake_fix";
export type Style = "steps" | "examples" | "short" | "visual";
export type Pace = "slower" | "normal" | "faster";

/** The same idea written slightly differently ("Photosynthesis.", "photosynthesis ") gets one key. */
export function conceptKey(label: string): string {
  return (
    (label || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\b(the|a|an|of|and)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "general"
  );
}

export function cleanLabel(label: string): string {
  const t = (label || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return t || "General";
}

/**
 * Takes contact details and other things that are not about the subject out of text that a student typed,
 * before any of it is kept. Kept text is a short piece of their answer to a class question, nothing more.
 */
export function scrub(text: string, max = 160): string {
  const t = (text || "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\+?\d(?:[\s-]?\d){8,}/g, "[number]")
    .replace(/https?:\/\/\S+/g, "[link]")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

const quote = (s: string, max = 90) => `"${scrub(s, max)}"`;

export type AnswerValue = number | number[] | boolean | string | null | undefined;

/** The mistake in one wrong answer, in plain words, from the question's own key. No AI needed. */
export function describeMistake(q: Question, given: AnswerValue, feedback?: string): string | null {
  switch (q.type) {
    case "mcq": {
      const pick = typeof given === "number" ? q.options[given] : undefined;
      const right = q.options[q.answer];
      if (pick === undefined) return right ? `Left it blank; the answer is ${quote(right)}.` : null;
      return `Chose ${quote(pick)} instead of ${quote(right ?? "")}.`;
    }
    case "multi": {
      const picked = new Set(Array.isArray(given) ? given : []);
      const want = new Set(q.answers);
      const missed = q.answers.filter((i) => !picked.has(i)).map((i) => q.options[i]).filter(Boolean);
      const extra = [...picked].filter((i) => !want.has(i)).map((i) => q.options[i]).filter(Boolean);
      const parts = [];
      if (extra.length) parts.push(`also picked ${extra.map((o) => quote(o, 60)).join(", ")}`);
      if (missed.length) parts.push(`missed ${missed.map((o) => quote(o, 60)).join(", ")}`);
      return parts.length ? `${parts.join(" and ")}.`.replace(/^./, (c) => c.toUpperCase()) : null;
    }
    case "tf":
      return typeof given === "boolean" ? `Said ${given ? "true" : "false"} when it is ${q.answer ? "true" : "false"}.` : `Left it blank; it is ${q.answer ? "true" : "false"}.`;
    case "fill":
      return typeof given === "string" && given.trim() ? `Wrote ${quote(given)} instead of ${quote(q.answer)}.` : `Left it blank; the answer is ${quote(q.answer)}.`;
    case "free":
      return feedback ? scrub(feedback, 220) : null;
  }
}

/**
 * What a mock exam's wrong answer is remembered as until the attempt's feedback opens. It names no answer, so a
 * student who hands in early can't read the answers off their memory or the tutor's recap and pass them on.
 */
export const MOCK_HIDDEN_MISTAKE = "Got this wrong in a mock exam. The details show when the exam time is up.";
/** Used when a mock answer's details open but the question gives nothing more to say. */
export const MOCK_REVEALED_FALLBACK = "Got this wrong in a mock exam.";

/**
 * The first mistake per idea in a marked attempt, keyed like the memory keys it (conceptKey of the idea's label):
 * the same rule recordAttempt uses, so a mock's hidden mistakes can be filled in later with the same text.
 */
export function attemptMistakes(
  questions: Question[],
  answers: Record<string, unknown>,
  results: { score: number; max: number; feedback?: string; concept?: string }[],
): Map<string, string> {
  const out = new Map<string, string>();
  results.forEach((r, i) => {
    const q = questions[i];
    if (!q) return;
    const key = conceptKey(cleanLabel(r.concept || q.concept));
    if (out.has(key) || !r.max || r.score / r.max >= RIGHT) return;
    const text = describeMistake(q, answers[String(i)] as AnswerValue, r.feedback);
    if (text) out.set(key, scrub(text, 240));
  });
  return out;
}

/** A quick question in a lesson: the wrong option picked, and the lesson's own reason it is wrong when it has one. */
export function describeCheckMistake(options: string[], answer: number, picked: number, whyNot?: string[]): string {
  const reason = whyNot?.[picked] ? ` ${scrub(whyNot[picked], 140)}` : "";
  return `Chose ${quote(options[picked] ?? "")} instead of ${quote(options[answer] ?? "")}.${reason}`;
}

export interface ConceptState {
  mastery: number;
  attempts: number;
  correct: number;
  wrong: number;
  repeatWrong: number;
  streak: number;
  lastOutcome: number | null;
  intervalDays: number;
}

export const RIGHT = 0.7;
export const WRONG = 0.5;

/**
 * One new result for an idea. Right answers push the next review further away (about 1, 3, 7, 18 days...);
 * a wrong one brings the idea back at the next session. Flashcard ratings count half as much as quiz answers.
 */
export function applyOutcome(prev: ConceptState, outcome: number, weight = 1): ConceptState & { dueInDays: number; wasWrongBefore: boolean } {
  const rate = Math.min(0.6, 0.35 * weight + 0.5 / (prev.attempts + 1));
  const mastery = prev.attempts === 0 ? 0.5 + (outcome - 0.5) * 0.6 : prev.mastery + (outcome - prev.mastery) * rate;
  const wasWrongBefore = prev.lastOutcome !== null && prev.lastOutcome < WRONG;
  let intervalDays = prev.intervalDays;
  let streak = prev.streak;
  let correct = prev.correct;
  let wrong = prev.wrong;
  let repeatWrong = prev.repeatWrong;
  if (outcome >= RIGHT) {
    correct++;
    streak++;
    intervalDays = intervalDays < 1 ? 1 : Math.min(120, intervalDays * (outcome >= 0.95 ? 2.6 : 2.2));
  } else if (outcome < WRONG) {
    wrong++;
    if (wasWrongBefore) repeatWrong++;
    streak = 0;
    intervalDays = 0;
  } else {
    streak = 0;
    intervalDays = Math.max(0.5, intervalDays * 1.2);
  }
  return {
    mastery: Math.max(0, Math.min(1, mastery)),
    attempts: prev.attempts + 1,
    correct,
    wrong,
    repeatWrong,
    streak,
    lastOutcome: outcome,
    intervalDays,
    dueInDays: intervalDays,
    wasWrongBefore,
  };
}

/**
 * How sure the tutor is that the student still knows it today: mastery fades with time since the last look,
 * slower for ideas reviewed many times.
 */
export function recallNow(mastery: number, lastSeen: Date | null, intervalDays: number, now = new Date()): number {
  if (!lastSeen) return mastery;
  const days = Math.max(0, (now.getTime() - lastSeen.getTime()) / 86_400_000);
  const half = Math.max(1, intervalDays * 1.5);
  return 0.25 + (mastery - 0.25) * Math.pow(0.5, days / half);
}

export type ConceptStatus = "strong" | "learning" | "needs_work" | "new";

export function statusOf(c: { mastery: number; attempts: number; lastOutcome: number | null }): ConceptStatus {
  if (!c.attempts) return "new";
  if (c.lastOutcome !== null && c.lastOutcome < WRONG) return "needs_work";
  if (c.mastery >= 0.8) return "strong";
  if (c.mastery < 0.45) return "needs_work";
  return "learning";
}

const STOP = new Set("the a an of and or to in on for is are was were be it this that what why how which with from by as at do does i me my you your".split(" "));
export function words(text: string): string[] {
  return conceptKey(text)
    .split(" ")
    .filter((w) => w.length > 2 && !STOP.has(w));
}

/** How much a remembered idea has to do with what the student just asked (0 = nothing). */
export function relevance(question: string, c: { label: string; misconception?: string | null }): number {
  const q = new Set(words(question));
  if (!q.size) return 0;
  const label = words(c.label);
  const hit = label.filter((w) => q.has(w) || [...q].some((x) => x.length > 4 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5)))));
  let score = label.length ? hit.length / label.length : 0;
  if (c.misconception) {
    const m = words(c.misconception).filter((w) => q.has(w));
    score += Math.min(0.5, m.length * 0.15);
  }
  return score;
}

/** A stable split for the optional comparison group: the same student and idea always land on the same side. */
export function variantFor(userId: string, key: string, holdoutPercent: number): "personal" | "holdout" {
  if (!holdoutPercent || holdoutPercent <= 0) return "personal";
  let h = 2166136261;
  for (const ch of `${userId}:${key}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % 100 < Math.min(50, holdoutPercent) ? "holdout" : "personal";
}

export interface TurnConcept {
  key: string;
  label: string;
  mastery: number;
  lastOutcome: number | null;
  misconception: string | null;
  helped: string | null;
  attempts: number;
  due: boolean;
  /** The mistake is recent and still stands (the tutor addresses it). Defaults to judging by the last outcome. */
  recentMistake?: boolean;
}

const STYLE_TEXT: Record<Style, string> = {
  steps: "They asked for explanations step by step: number the steps and keep each one small.",
  examples: "They asked to learn from examples: start with a short worked example, then the rule.",
  short: "They asked for short answers: give the key point in a few sentences, then offer more.",
  visual: "They asked for visual explanations: use a small table, list or labelled diagram in text where it helps.",
};
const PACE_TEXT: Record<Pace, string> = {
  slower: "They asked to go slower: one idea at a time, simple words, check understanding before moving on.",
  normal: "",
  faster: "They asked to go faster: skip the basics they already show they know and get to the point.",
};

/**
 * The short note the tutor gets with one chat turn: only the few remembered ideas that touch this question,
 * plus how the student asked to be taught. A few hundred characters at most, to keep AI cost low.
 */
export function learnerBlock(concepts: TurnConcept[], profile: { style: Style | null; pace: Pace | null } | null): string {
  const lines: string[] = [];
  for (const c of concepts.slice(0, 3)) {
    const level = c.attempts === 0 ? "not practised yet" : c.mastery >= 0.8 ? "knows it well" : c.mastery >= 0.5 ? "partly knows it" : "finds it hard";
    let line = `- "${c.label}": ${level}`;
    if (c.misconception && c.lastOutcome !== null && c.lastOutcome < RIGHT && c.recentMistake !== false) line += `. Last mistake: ${c.misconception} Address this exact mistake, then check it with one short question.`;
    else if (c.misconception && c.lastOutcome !== null && c.lastOutcome >= RIGHT) line += `. An earlier mistake, now fixed: ${c.misconception}`;
    else if (c.misconception) line += `. An earlier mistake (some time ago): ${c.misconception}`;
    if (c.helped) line += ` What helped before: ${c.helped}.`;
    if (c.due && !(c.lastOutcome !== null && c.lastOutcome < WRONG)) line += " It is due for review: add one quick recall question at the end.";
    lines.push(line);
  }
  const how = [profile?.style ? STYLE_TEXT[profile.style] : "", profile?.pace ? PACE_TEXT[profile.pace] : ""].filter(Boolean);
  if (!lines.length && !how.length) return "";
  return [
    "WHAT YOU KNOW ABOUT THIS STUDENT (from their own answers in this class). Use it to teach better. Don't quote it, don't say you keep records, and never guess anything personal about them:",
    ...lines,
    ...how.map((h) => `- ${h}`),
  ].join("\n");
}
