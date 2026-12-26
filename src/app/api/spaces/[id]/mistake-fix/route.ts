import { z } from "zod";
import { aiAllowed, requireUser } from "@/lib/auth";
import { spaceAccess, visibleDocumentIds } from "@/lib/access";
import { db } from "@/lib/db";
import { badRequest, readJson, route } from "@/lib/http";
import { providerFor } from "@/lib/ai/provider";
import { ensureMemorySchema } from "@/lib/memory/schema";
import { conceptKey } from "@/lib/memory/core";
import { generateMistakeExercise, sanitizeMistakeExercise } from "@/lib/adaptive/mistake-fix";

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

  // Best-effort short source excerpt from visible class documents.
  let sourceContext: string | undefined;
  try {
    const vis = await visibleDocumentIds(user, id, access);
    const chunks = vis
      ? await sql<{ content: string }[]>`
          select c.content from chunks c join documents d on d.id = c.document_id
          where d.space_id = ${id} and d.id = any(${vis}) and c.content ilike ${`%${target.label.slice(0, 40)}%`}
          limit 2`
      : await sql<{ content: string }[]>`
          select c.content from chunks c join documents d on d.id = c.document_id
          where d.space_id = ${id} and c.content ilike ${`%${target.label.slice(0, 40)}%`}
          limit 2`;
    if (chunks.length) sourceContext = chunks.map((c) => c.content).join("\n\n").slice(0, 1200);
  } catch {
    // Optional context only.
  }

  const provider = aiAllowed(user) ? await providerFor(space.institutionId) : null;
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
