import { z } from "zod";
import { aiAllowed, requireUser } from "@/lib/auth";
import { spaceAccess, visibleDocumentIds } from "@/lib/access";
import { db } from "@/lib/db";
import { badRequest, forbidden, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { providerFor } from "@/lib/ai/provider";
import { ensureMemorySchema } from "@/lib/memory/schema";
import { conceptKey } from "@/lib/memory/core";
import { generateMistakeExercise, sanitizeMistakeExercise } from "@/lib/adaptive/mistake-fix";
import { assertStudyToolsAllowed } from "@/lib/integrity";

export const maxDuration = 60;

const bodySchema = z.object({
  concept: z.string().max(120).optional(),
  difficulty: z.enum(["easy", "medium", "hard"]).optional(),
});

/** Generates and persists a "Fix the Tutor's Mistake" exercise from the student's recorded misconception. */
export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/mistake-fix">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await spaceAccess(user, id);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent first.");
  await assertStudyToolsAllowed(user, id);
  await rateLimit(`mistake-fix:${user.id}`, 20, 10 * 60_000);
  await ensureMemorySchema();

  const raw = await readJson(req).catch(() => ({}));
  const input = bodySchema.parse(raw ?? {});
  const sql = db();

  const requestedKey = input.concept?.trim() ? conceptKey(input.concept.trim()) : null;
  const rows = requestedKey
    ? await sql<{ conceptKey: string; label: string; misconception: string | null; attempts: number }[]>`
        select concept_key, label, misconception, attempts from learner_concepts
        where user_id = ${user.id} and space_id = ${id} and concept_key = ${requestedKey} limit 1`
    : await sql<{ conceptKey: string; label: string; misconception: string | null; attempts: number }[]>`
        select concept_key, label, misconception, attempts from learner_concepts
        where user_id = ${user.id} and space_id = ${id} and attempts >= 1 and misconception is not null and btrim(misconception) <> ''
        order by coalesce(fsrs_due_at, next_review_at, now()) asc, misconception_at desc nulls last
        limit 1`;

  const target = rows[0];
  if (!target || target.attempts < 1 || !target.misconception?.trim()) {
    throw badRequest("No recorded mistake to practice yet. Complete a quiz or lesson check first so the tutor can build a targeted mistake-spotting exercise.");
  }

  const provider = await providerFor(space.institutionId);
  if (!provider) {
    throw new HttpError(503, "AI tutor is temporarily unavailable to build this exercise. Please try again.", "ai_unavailable");
  }

  // Best-effort short source excerpt from visible class documents.
  let sourceContext: string | undefined;
  try {
    const vis = await visibleDocumentIds(user, id, access);
    const chunks =
      vis && vis.length === 0
        ? []
        : vis
          ? await sql<{ text: string }[]>`
              select c.text from chunks c join documents d on d.id = c.document_id
              where d.space_id = ${id} and d.status = 'ready' and d.id = any(${vis}::uuid[]) and c.text ilike ${`%${target.label.slice(0, 40)}%`}
              limit 2`
          : await sql<{ text: string }[]>`
              select c.text from chunks c join documents d on d.id = c.document_id
              where d.space_id = ${id} and d.status = 'ready' and c.text ilike ${`%${target.label.slice(0, 40)}%`}
              limit 2`;
    if (chunks.length) sourceContext = chunks.map((c) => c.text).join("\n\n").slice(0, 1200);
  } catch (err) {
    console.error("[mistake-fix] context query failed", err);
  }

  const exercise = await generateMistakeExercise({
    conceptName: target.label,
    misconception: target.misconception,
    sourceContext,
    difficulty: input.difficulty ?? "medium",
    provider,
    meta: { institutionId: space.institutionId, userId: user.id, purpose: "mistake_fix_generate" },
  });

  const [saved] = await sql<{ id: string }[]>`
    insert into mistake_fix_exercises (
      user_id, space_id, concept_key, concept_label, misconception, difficulty,
      problem, steps, error_step_index, correct_step, expected_reasoning
    ) values (
      ${user.id}, ${id}, ${target.conceptKey}, ${target.label}, ${target.misconception}, ${exercise.difficulty},
      ${exercise.problem}, ${sql.json(exercise.steps as never)}, ${exercise.errorStepIndex}, ${exercise.correctStep}, ${exercise.expectedReasoning}
    ) returning id`;

  return Response.json({
    exercise: sanitizeMistakeExercise(saved.id, exercise),
  });
});
