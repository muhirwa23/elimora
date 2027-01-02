import { z } from "zod";
import { aiAllowed, requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { recordActivity, spaceAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { badRequest, forbidden, HttpError, notFound, readJson, route } from "@/lib/http";
import { providerFor } from "@/lib/ai/provider";
import { ensureMemorySchema } from "@/lib/memory/schema";
import { recordOutcomes, safely } from "@/lib/memory";
import { formatReviewWindow, isDueForRefresh } from "@/lib/adaptive/fsrs";
import { gradeMistakeFix, MIN_EXPLANATION_LENGTH, type MistakeExercise, type WorkedStep } from "@/lib/adaptive/mistake-fix";
import type { Difficulty } from "@/lib/adaptive/model";
import { assertStudyToolsAllowed } from "@/lib/integrity";
import { checkStudentText } from "@/lib/safety/check";

export const maxDuration = 60;

const gradeSchema = z.object({
  exerciseId: z.string().uuid(),
  selectedStepIndex: z.number().int().min(0).max(5),
  explanation: z.string().trim().min(MIN_EXPLANATION_LENGTH, `Please explain why this step is wrong (at least ${MIN_EXPLANATION_LENGTH} characters).`).max(1000),
  correctedWork: z.string().trim().max(600).optional(),
  clientId: z.string().max(64).optional(),
});

/** Grades a student's "Fix the Tutor's Mistake" submission and updates Elo + FSRS + closed-loop outcomes. */
export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/mistake-fix/grade">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await spaceAccess(user, id);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent first.");
  await assertStudyToolsAllowed(user, id);
  await rateLimit(`ai-mistake-grade:${user.id}`, 30, 10 * 60_000);
  await ensureMemorySchema();

  const input = gradeSchema.parse(await readJson(req));
  const sql = db();
  // The student's own explanation is checked before a model marks it.
  const safety = await checkStudentText({
    user,
    institutionId: space.institutionId,
    institutionKind: (user.memberships ?? []).find((m) => m.institutionId === space.institutionId)?.institutionKind ?? null,
    spaceId: id,
    courseName: space.name,
    text: [input.explanation, input.correctedWork ?? ""].join("\n"),
    source: "answer",
    sourceId: input.exerciseId,
  });
  if (safety.action === "reply" && safety.reply) throw new HttpError(422, safety.reply, "safety");

  const [row] = await sql<{
    id: string;
    conceptKey: string;
    conceptLabel: string;
    misconception: string;
    difficulty: string;
    problem: string;
    steps: WorkedStep[];
    errorStepIndex: number;
    correctStep: string;
    expectedReasoning: string;
    gradedAt: Date | null;
  }[]>`
    select id, concept_key, concept_label, misconception, difficulty, problem, steps, error_step_index, correct_step, expected_reasoning, graded_at
    from mistake_fix_exercises
    where id = ${input.exerciseId} and user_id = ${user.id} and space_id = ${id}
    limit 1`;

  if (!row) throw notFound("Exercise not found.");
  if (row.gradedAt !== null) {
    throw new HttpError(409, "This exercise has already been graded.", "already_graded");
  }
  if (!Array.isArray(row.steps) || input.selectedStepIndex >= row.steps.length) {
    throw badRequest("Selected step is out of range.");
  }

  const exercise: MistakeExercise = {
    conceptKey: row.conceptKey,
    conceptName: row.conceptLabel,
    misconception: row.misconception,
    difficulty: (row.difficulty === "easy" || row.difficulty === "hard" ? row.difficulty : "medium") as Difficulty,
    problem: row.problem,
    steps: row.steps,
    errorStepIndex: row.errorStepIndex,
    correctStep: row.correctStep,
    expectedReasoning: row.expectedReasoning,
  };

  const provider = await providerFor(space.institutionId);
  if (input.selectedStepIndex === row.errorStepIndex && !provider) {
    throw new HttpError(503, "AI tutor is temporarily unavailable to grade this exercise. Please try again.", "ai_unavailable");
  }

  const grade = await gradeMistakeFix({
    exercise,
    selectedStepIndex: input.selectedStepIndex,
    explanation: input.explanation,
    correctedWork: input.correctedWork,
    provider,
    meta: { institutionId: space.institutionId, userId: user.id, purpose: "mistake_fix_grade" },
  });

  const [claimed] = await sql<{ id: string }[]>`
    update mistake_fix_exercises set
      graded_at = now(),
      selected_step_index = ${input.selectedStepIndex},
      explanation = ${input.explanation},
      corrected_work = ${input.correctedWork ?? null},
      passed = ${grade.passed},
      explanation_score = ${grade.explanationScore},
      feedback = ${grade.feedback}
    where id = ${row.id} and user_id = ${user.id} and space_id = ${id} and graded_at is null
    returning id`;

  if (!claimed) {
    throw new HttpError(409, "This exercise has already been graded.", "already_graded");
  }

  await safely("mistake_fix", () =>
    recordOutcomes(user.id, id, [
      {
        label: row.conceptLabel,
        outcome: grade.eloScore,
        kind: "mistake_fix",
        mistake: grade.passed ? null : row.misconception,
        fsrsRating: grade.fsrsRating,
        clearMisconception: grade.passed ? row.misconception : undefined,
        detail: {
          exerciseId: row.id,
          stepCorrect: grade.stepCorrect,
          explanationScore: grade.explanationScore,
          verdict: grade.verdict,
        },
        source: { type: "mistake_fix", id: row.id },
        clientId: `mistake_fix:${row.id}`,
      },
    ]),
  );

  const [updated] = await sql<{
    mastery: number;
    fsrsStability: number | null;
    fsrsDifficulty: number | null;
    fsrsReps: number;
    fsrsLapses: number;
    fsrsState: number;
    fsrsDueAt: Date | null;
    fsrsLastReviewAt: Date | null;
  }[]>`
    select mastery, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, fsrs_state, fsrs_due_at, fsrs_last_review_at
    from learner_concepts
    where user_id = ${user.id} and space_id = ${id} and concept_key = ${row.conceptKey}
    limit 1`;

  const now = new Date();
  const fsrsSummary = updated?.fsrsDueAt
    ? {
        dueAt: new Date(updated.fsrsDueAt).toISOString(),
        nextReviewLabel: formatReviewWindow(updated.fsrsDueAt, now),
        stabilityDays: updated.fsrsStability ? Math.round(updated.fsrsStability * 10) / 10 : null,
        refresh: isDueForRefresh(
          {
            stability: updated.fsrsStability ?? 0,
            difficulty: updated.fsrsDifficulty ?? 5,
            reps: updated.fsrsReps,
            lapses: updated.fsrsLapses,
            state: updated.fsrsState,
            dueAt: new Date(updated.fsrsDueAt),
            lastReviewAt: updated.fsrsLastReviewAt ? new Date(updated.fsrsLastReviewAt) : now,
          },
          now,
        ),
      }
    : null;

  await recordActivity(user.id, id);

  return Response.json({
    grade,
    memory: {
      conceptKey: row.conceptKey,
      conceptName: row.conceptLabel,
      mastery: updated ? Math.round(updated.mastery * 100) : null,
      fsrs: fsrsSummary,
    },
  });
});
