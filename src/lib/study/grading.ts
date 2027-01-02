import type { Question } from "./schemas";
import { gradeFree, gradeObjective, heldForTeacher, marksOf, type Answer, type QuestionResult } from "./exam";
import { checkStudentTextById } from "../safety/check";
import { updateMastery } from "../learning";

export interface GradedAttempt {
  results: (QuestionResult & { concept: string })[];
  score: number;
  maxScore: number;
  weakConcepts: { concept: string; correct: number; total: number }[];
}

/**
 * A written answer goes through the safety check before a model marks it. A flagged answer is never sent to the
 * model: it is held for the teacher, and an urgent one carries the help numbers in its feedback.
 */
async function gradeWritten(q: Extract<Question, { type: "free" }>, answer: string, ctx: { institutionId: string | null; userId: string; spaceId: string }): Promise<QuestionResult> {
  if (answer.trim()) {
    const safety = await checkStudentTextById(ctx, answer, "answer");
    if (safety.action === "reply") {
      const held = heldForTeacher(q);
      return safety.severity === "urgent" && safety.reply ? { ...held, feedback: safety.reply } : held;
    }
  }
  return gradeFree(q, answer, ctx);
}

export async function gradeAttempt(
  questions: Question[],
  answers: Record<string, Answer>,
  ctx: { institutionId: string | null; userId: string; spaceId: string },
): Promise<GradedAttempt> {
  const results = await Promise.all(
    questions.map(async (q, i) => {
      const a = answers[String(i)];
      const r = gradeObjective(q, a) ?? (await gradeWritten(q as Extract<Question, { type: "free" }>, String(a ?? ""), ctx));
      return { ...r, concept: q.concept || "General" };
    }),
  );
  const byConcept = new Map<string, { score: number; max: number; correct: number; total: number }>();
  for (const r of results) {
    // An answer held for the teacher to mark says nothing yet about what the student knows.
    if ((r as { pending?: boolean }).pending) continue;
    const c = byConcept.get(r.concept) ?? { score: 0, max: 0, correct: 0, total: 0 };
    c.score += r.score;
    c.max += r.max;
    c.total += 1;
    c.correct += r.correct ? 1 : 0;
    byConcept.set(r.concept, c);
  }
  for (const [concept, c] of byConcept) await updateMastery(ctx.userId, ctx.spaceId, concept, c.max ? c.score / c.max : 0, 1);
  const weakConcepts = [...byConcept.entries()]
    .filter(([, c]) => c.max && c.score / c.max < 0.7)
    .map(([concept, c]) => ({ concept, correct: c.correct, total: c.total }))
    .sort((a, b) => a.correct / a.total - b.correct / b.total);
  return {
    results,
    score: results.reduce((n, r) => n + r.score, 0),
    maxScore: results.reduce((n, r) => n + r.max, 0),
    weakConcepts,
  };
}

/**
 * Removes answers, explanations and the lecturer's review tick so a question can be shown during a test.
 * Kept for students: the prompt, options, type, concept, difficulty, marks and the topic tag (the syllabus unit says
 * what is examined, not the answer).
 */
export function redactQuestion(q: Question) {
  const { explanation: _e, pages: _p, ...rest } = q as Question & Record<string, unknown>;
  void _e;
  void _p;
  const out = { ...rest } as Record<string, unknown>;
  delete out.answer;
  delete out.answers;
  delete out.accept;
  delete out.modelAnswer;
  delete out.keyPoints;
  delete out.reviewed;
  return out;
}

/** A question with only the lecturer's review tick removed: what a student sees once their feedback is open. */
export function withoutReviewTick(q: Question): Question {
  const out = { ...q } as Question & { reviewed?: boolean };
  delete out.reviewed;
  return out;
}

export interface MarkSchemeRow {
  number: number;
  type: Question["type"];
  prompt: string;
  topic?: string;
  concept: string;
  marks: number;
  /** The correct answer in words: the option(s), True/False, or the expected word(s). Written answers: the model answer. */
  answer: string;
  /** Other answers accepted (fill in the blank). */
  accepted: string[];
  /** Points a full written answer makes. */
  keyPoints: string[];
  explanation: string;
}

const LETTERS = "ABCDEFG";

/** The mark scheme of an exam: every question with its answer, accepted answers, key points and marks, and the total. */
export function markScheme(questions: Question[]): { rows: MarkSchemeRow[]; total: number } {
  const rows = questions.map((q, i): MarkSchemeRow => {
    const base = { number: i + 1, type: q.type, prompt: q.prompt, concept: q.concept, marks: marksOf(q), explanation: q.explanation, accepted: [] as string[], keyPoints: [] as string[], ...(q.topic ? { topic: q.topic } : {}) };
    switch (q.type) {
      case "mcq":
        return { ...base, answer: q.options[q.answer] !== undefined ? `${LETTERS[q.answer]}. ${q.options[q.answer]}` : "" };
      case "multi":
        return { ...base, answer: q.answers.filter((a) => q.options[a] !== undefined).map((a) => `${LETTERS[a]}. ${q.options[a]}`).join("; ") };
      case "tf":
        return { ...base, answer: q.answer ? "True" : "False" };
      case "fill":
        return { ...base, answer: q.answer, accepted: q.accept.filter((a) => a.trim() && a.trim().toLowerCase() !== q.answer.trim().toLowerCase()) };
      case "free":
        return { ...base, answer: q.modelAnswer, keyPoints: q.keyPoints };
    }
  });
  return { rows, total: rows.reduce((n, r) => n + r.marks, 0) };
}

export interface TopicResult {
  topic: string;
  /** Average score as a share of the marks, 0..100. */
  percent: number;
  /** Marked answers counted. */
  answers: number;
}

/**
 * The class's average per topic tag over handed-in attempts. Answers still held for the teacher are left out, and
 * questions without a topic aren't counted. Attempts whose results don't line up with the questions are skipped.
 */
export function topicAverages(questions: Question[], attempts: { results: { results?: { score: number; max: number; pending?: boolean }[] } | null }[]): TopicResult[] {
  const by = new Map<string, { score: number; max: number; n: number }>();
  for (const a of attempts) {
    const rs = a.results?.results;
    if (!rs || rs.length !== questions.length) continue;
    rs.forEach((r, i) => {
      const topic = questions[i]?.topic;
      if (!topic || r.pending || !(r.max > 0)) return;
      const t = by.get(topic) ?? { score: 0, max: 0, n: 0 };
      t.score += r.score;
      t.max += r.max;
      t.n += 1;
      by.set(topic, t);
    });
  }
  return [...by.entries()]
    .map(([topic, t]) => ({ topic, percent: Math.round((t.score / t.max) * 100), answers: t.n }))
    .sort((x, y) => x.percent - y.percent || x.topic.localeCompare(y.topic));
}

/**
 * A mock attempt's results while its time is still running: the total stays, but per-question results, feedback and
 * weak topics are removed until feedbackAt.
 */
export function hideMockResults<R extends { results?: unknown[]; weakConcepts?: unknown[] }>(results: R | null, feedbackAt: string | null): (Omit<R, "results" | "weakConcepts"> & { results: []; weakConcepts: []; feedbackHidden: true; feedbackAt: string | null }) | null {
  if (!results) return null;
  return { ...results, results: [], weakConcepts: [], feedbackHidden: true, feedbackAt };
}
