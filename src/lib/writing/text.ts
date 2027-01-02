// Pure helpers for the writing coach: counting words, splitting paragraphs, recognising a paste of the student's own
// earlier text, thinning saved versions, and the code checks that keep coach feedback from writing for the student.
// No database or network here, so everything is unit-tested.

export const STAGES = ["understand", "plan", "draft", "feedback", "submitted"] as const;
export type Stage = (typeof STAGES)[number];
export const WORK_STAGES = ["understand", "plan", "draft", "feedback"] as const;

export const COACH_LEVELS = ["full", "feedback", "off"] as const;
export type CoachLevel = (typeof COACH_LEVELS)[number];
/** Feedback rounds a student may ask for, by the task's coach level. */
export const FEEDBACK_ROUNDS: Record<CoachLevel, number> = { full: 3, feedback: 2, off: 0 };
/** Whether the coach helps with understanding, planning and drafting (not only feedback). */
export const COACHES_PLANNING = (level: CoachLevel) => level === "full";

export const TASK_KINDS = ["essay", "report", "lab_report", "reflection"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const TASK_KIND_LABEL: Record<TaskKind, string> = { essay: "Essay", report: "Report", lab_report: "Lab report", reflection: "Reflection" };

export interface OutlinePoint {
  text: string;
  children: string[];
}

export function wordCount(text: string): number {
  const m = (text ?? "").trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

/** Paragraphs as the student wrote them: split on blank lines (or single line breaks), empty ones dropped. */
export function paragraphs(body: string): string[] {
  return (body ?? "")
    .split(/\n\s*\n|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function outlineText(outline: OutlinePoint[] | null | undefined): string {
  return (outline ?? []).map((p, i) => [`${i + 1}. ${p.text}`, ...p.children.map((c) => `   - ${c}`)].join("\n")).join("\n");
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * True when pasted text comes from the student's own earlier writing (their outline, restatement or an earlier
 * version): most of it appears there word for word. A short paste is compared whole; a long one by its sentences.
 */
export function pastedFromOwn(pasted: string, own: string[]): boolean {
  const p = norm(pasted);
  if (!p) return true;
  const hay = norm(own.join(" \n "));
  if (!hay) return false;
  if (hay.includes(p)) return true;
  const parts = pasted.split(/(?<=[.!?])\s+/).map(norm).filter((s) => s.split(" ").length >= 4);
  if (!parts.length) return false;
  const found = parts.filter((s) => hay.includes(s)).length;
  return found / parts.length >= 0.8;
}

/**
 * Which saved versions to drop when a work holds more than `max`: every other one of the oldest half, so recent
 * history stays fine-grained and old history coarse. Returns the seq numbers to delete.
 */
export function versionsToDrop(seqs: number[], max = 60): number[] {
  const sorted = [...seqs].sort((a, b) => a - b);
  if (sorted.length <= max) return [];
  const oldHalf = sorted.slice(0, Math.floor(sorted.length / 2));
  const drop = oldHalf.filter((_, i) => i % 2 === 1);
  // Still over? Drop the oldest of what's left until it fits.
  const left = sorted.filter((s) => !drop.includes(s));
  while (left.length > max) drop.push(left.shift()!);
  return drop;
}

/**
 * Text that a coach comment offers the student to put in their work: anything in quotes (double, single or «»), and
 * whatever follows a lead such as "You could write:", "Here's a thesis:", "A possible opening is" or "Change your
 * opening to". A plain question or tip offers nothing to paste.
 */
export function offeredText(comment: string): string[] {
  const quoted = [...comment.matchAll(/["“”«]([^"“”«»]{12,})["“”»]/g)].map((m) => m[1]);
  const single = [...comment.matchAll(/(?:^|[\s(:])['‘]([^'‘’\n]{12,}?)['’](?=[\s.,;:!?)]|$)/g)].map((m) => m[1]);
  const led = [
    ...comment.matchAll(
      /(?:you could (?:write|say|put|start with|open with|begin with)|try (?:writing|saying|something like|this)|rewrite (?:it|this|the sentence|your [\w ]{1,25}?) as|change (?:it|this|your [\w ]{1,25}?) to|replace (?:it|this|your [\w ]{1,25}?) with|here(?:'s| is) (?:a|an|one|your|my)? ?[\w ]{0,25}?:|a (?:possible|good|better|stronger|sample|model) (?:opening|thesis|first sentence|topic sentence|conclusion|introduction|sentence|title|paragraph)(?: \w+){0,3} (?:is|could be|might be|would be)|(?:your|the) (?:thesis|opening|topic sentence|conclusion|introduction) (?:could|might|should) (?:be|read|say)|for example|e\.g\.|such as|something like)\s*[:,-]?\s*([^?]{20,})/gi,
    ),
  ].map((m) => m[1]);
  return [...quoted, ...single, ...led];
}

const ADDRESSES_STUDENT = /\b(you|your|you're|yours|yourself|i|i'm|i'd|let's|we|us)\b/i;
const ABOUT_THE_WRITING = /\b(paragraph|sentence|draft|essay|report|point|argument|reader|introduction|conclusion|thesis|quote|rubric|section|wording|outline|plan|task|question|source|reading)s?\b/i;

/**
 * Sentences that read as content for the work rather than coaching: a statement (not a question) of 12 or more
 * words that neither speaks to the student nor talks about their writing, and isn't their own words quoted back.
 * "Enzymes lose their shape at high temperatures because the bonds holding the active site break." is caught;
 * "Look again at your second paragraph: which result shows this?" is not.
 */
export function proseForStudent(reply: string, student: string): string[] {
  const hay = ` ${norm(student)} `;
  return reply
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s && !s.endsWith("?"))
    .filter((s) => {
      if (s.split(/\s+/).length < 12 || ADDRESSES_STUDENT.test(s) || ABOUT_THE_WRITING.test(s)) return false;
      const words = norm(s).split(" ").filter(Boolean);
      return !hay.includes(` ${words.join(" ")} `);
    });
}

/**
 * Whether a coach reply or comment writes for the student: it offers 8 or more words to paste (in quotes or after
 * "Try:", "You could write" and the like) that aren't the student's own words quoted back, or it contains a
 * statement that reads as content for their work (see proseForStudent).
 */
export function writesForStudent(comment: string, student: string): boolean {
  const hay = ` ${norm(student)} `;
  const offers = offeredText(comment).some((offer) => {
    const words = norm(offer).split(" ").filter(Boolean);
    return words.length >= 8 && !hay.includes(` ${words.join(" ")} `);
  });
  return offers || proseForStudent(comment, student).length > 0;
}

export interface FeedbackComment {
  paragraph: number;
  quote: string;
  criterion: string;
  kind: "question" | "praise" | "suggestion";
  text: string;
}

/**
 * The code checks before feedback is shown: the quote must be an exact part of its paragraph (else the comment is
 * dropped), the comment at most 250 characters and not writing for the student (writesForStudent), at most 12 kept.
 */
export function checkComments(comments: FeedbackComment[], paras: string[]): { kept: FeedbackComment[]; dropped: number } {
  const kept: FeedbackComment[] = [];
  let dropped = 0;
  const all = paras.join("\n");
  for (const c of comments) {
    const p = paras[c.paragraph - 1];
    const ok =
      p !== undefined &&
      c.quote.trim().length >= 2 &&
      p.includes(c.quote.trim()) &&
      c.text.length <= 250 &&
      !writesForStudent(c.text, all);
    if (ok && kept.length < 12) kept.push({ ...c, quote: c.quote.trim() });
    else dropped++;
  }
  return { kept, dropped };
}

/** Adds the seconds spent since the last save to the stage's total, capped so a tab left open doesn't count. */
export function addStageSeconds(current: Record<string, number>, stage: string, seconds: number): Record<string, number> {
  const add = Math.max(0, Math.min(600, Math.round(Number(seconds) || 0)));
  return { ...current, [stage]: (current[stage] ?? 0) + add };
}
