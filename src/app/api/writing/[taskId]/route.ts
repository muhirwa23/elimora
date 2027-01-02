import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit, learnerCanSee } from "@/lib/access";
import { badRequest, forbidden, readJson, route } from "@/lib/http";
import { taskAccess } from "@/lib/writing/store";
import { taskPatch } from "@/lib/writing/schemas";

/** One task. Students get it with the course files it may cite; lecturers also get counts. */
export const GET = route(async (_req, ctx: RouteContext<"/api/writing/[taskId]">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, space, access } = await taskAccess(user, taskId);
  const sources = task.sourceDocumentIds.length
    ? await db()`select d.id, d.title from documents d where d.id = any(${task.sourceDocumentIds}::uuid[]) and d.space_id = ${task.spaceId}
        and (${access !== "learn"} or ${learnerCanSee(user.id)})`
    : [];
  const [counts] = access === "manage" ? await db()`select count(*) filter (where submitted_at is not null)::int as submitted, count(*)::int as started from writing_work where task_id = ${taskId}` : [null];
  return Response.json({ task, sources, manage: access === "manage", course: { id: space.id, name: space.name }, counts });
});

/** Edits a task. The coach level is fixed once someone has submitted, so everyone worked under the same rules. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/writing/[taskId]">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, space, access } = await taskAccess(user, taskId);
  if (access !== "manage") throw forbidden("Only the course's lecturers can change this task.");
  const p = taskPatch.parse(await readJson(req));
  const sql = db();
  if (p.coachLevel && p.coachLevel !== task.coachLevel) {
    const [s] = await sql<{ n: number }[]>`select count(*)::int as n from writing_work where task_id = ${taskId} and (submitted_at is not null or reopened_at is not null)`;
    if ((s?.n ?? 0) > 0) throw badRequest("The coach level can't change after a student has submitted.");
  }
  const min = p.minWords === undefined ? task.minWords : p.minWords;
  const max = p.maxWords === undefined ? task.maxWords : p.maxWords;
  if (min !== null && max !== null && min > max) throw badRequest("The least words must be no more than the most words.");
  if (p.sourceDocumentIds?.length) {
    const found = await sql`select id from documents where space_id = ${task.spaceId} and id = any(${p.sourceDocumentIds}::uuid[])`;
    if (found.length !== new Set(p.sourceDocumentIds).size) throw badRequest("Pick source files from this course.");
  }
  await sql`update writing_tasks set
      title = ${p.title ?? task.title}, instructions = ${p.instructions ?? task.instructions}, kind = ${p.kind ?? task.kind},
      min_words = ${min}, max_words = ${max}, due_at = ${p.dueAt === undefined ? task.dueAt : p.dueAt},
      coach_level = ${p.coachLevel ?? task.coachLevel}, rubric = ${sql.json((p.rubric ?? task.rubric) as never)},
      source_document_ids = ${sql.json((p.sourceDocumentIds ?? task.sourceDocumentIds) as never)},
      published = ${p.published ?? task.published}, closed = ${p.closed ?? task.closed}, updated_at = now()
    where id = ${taskId}`;
  await audit(user, "writing.task_updated", { spaceId: task.spaceId, taskId, fields: Object.keys(p) }, space.institutionId);
  return Response.json({ ok: true });
});

/** Deletes a task and all its work. Only before anyone has handed in (a reopened work counts as handed in). */
export const DELETE = route(async (_req, ctx: RouteContext<"/api/writing/[taskId]">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, space, access } = await taskAccess(user, taskId);
  if (access !== "manage") throw forbidden("Only the course's lecturers can delete this task.");
  const [s] = await db()<{ n: number }[]>`select count(*)::int as n from writing_work where task_id = ${taskId} and (submitted_at is not null or reopened_at is not null)`;
  if ((s?.n ?? 0) > 0) throw badRequest("Students have submitted work for this task. Close it instead.");
  await db()`delete from writing_tasks where id = ${taskId}`;
  await audit(user, "writing.task_deleted", { spaceId: task.spaceId, taskId }, space.institutionId);
  return Response.json({ ok: true });
});
