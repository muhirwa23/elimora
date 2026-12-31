// The cited-answer test sets kept in evals/cited (one per course document). The course texts themselves are read by
// the caller: the script from disk, the console from files bundled with the app (src/lib/evals/course-texts.ts).
import { z } from "zod";
import photosynthesis from "../../../evals/cited/photosynthesis-respiration.json";
import interest from "../../../evals/cited/simple-compound-interest.json";
import type { EvalCase, EvalSet } from "./score";

const caseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  question: z.string().min(5).max(600),
  kind: z.enum(["in_course", "not_in_course"]),
  mustInclude: z.array(z.string().min(1)),
  anyOf: z.array(z.array(z.string().min(1)).min(1)).optional(),
  expectPages: z.array(z.number().int().positive()),
  forbid: z.array(z.string().min(1)).optional(),
  evidence: z.string().min(3).optional(),
});

export const evalSetSchema = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(3),
  document: z.object({ title: z.string().min(3), file: z.string().regex(/^courses\/[a-z0-9-]+\.(md|txt)$/), subject: z.string().optional(), level: z.string().optional() }),
  cases: z.array(caseSchema).min(1),
});

/** The sets the console and the script run, in order. */
export const EVAL_SETS: EvalSet[] = [photosynthesis, interest].map((s) => evalSetSchema.parse(s) as EvalSet);

export function allCases(sets: EvalSet[] = EVAL_SETS): { set: EvalSet; case: EvalCase }[] {
  return sets.flatMap((set) => set.cases.map((c) => ({ set, case: c })));
}

export function findCase(caseId: string, sets: EvalSet[] = EVAL_SETS): { set: EvalSet; case: EvalCase } | null {
  return allCases(sets).find((x) => x.case.id === caseId) ?? null;
}
