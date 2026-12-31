import type { Question } from "./schemas";
import { gradeFree, gradeObjective, type Answer, type QuestionResult } from "./exam";
import { updateMastery } from "../learning";

export interface GradedAttempt {
  results: (QuestionResult & { concept: string })[];
  score: number;
  maxScore: number;
  weakConcepts: { concept: string; correct: number; total: number }[];
}

export async function gradeAttempt(
  questions: Question[],
  answers: Record<string, Answer>,
  ctx: { institutionId: string | null; userId: string; spaceId: string },
): Promise<GradedAttempt> {
  const results = await Promise.all(
    questions.map(async (q, i) => {
      const a = answers[String(i)];
      const r = gradeObjective(q, a) ?? (await gradeFree(q as Extract<Question, { type: "free" }>, String(a ?? ""), ctx));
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

/** Removes answers and explanations so a question can be shown during a test. */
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
  return out;
}
