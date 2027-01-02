import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit, spaceAccess } from "@/lib/access";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { logStudentView } from "@/lib/privacy/access-log";
import { ensureWritingSchema } from "@/lib/schema-0026";
import { versionsOf, type TaskRow, type WorkRow } from "@/lib/writing/store";
import { markInput } from "@/lib/writing/schemas";

async function load(user: Awaited<ReturnType<typeof requireUser>>, workId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(workId)) throw notFound("Work not found.");
  await ensureWritingSchema();
  const [work] = await db()<(WorkRow & { studentName: string })[]>`
    select w.*, w.save_seq::text as save_seq, u.name as student_name from writing_work w join users u on u.id = w.user_id where w.id = ${workId}`;
  if (!work) throw notFound("Work not found.");
  const [task] = await db()<TaskRow[]>`select * from writing_tasks where id = ${work.taskId}`;
  const { space, access } = await spaceAccess(user, task.spaceId);
  if (access !== "manage") throw forbidden("Only the course's lecturers can read a student's writing.");
  // Drafts stay the student's own until they hand the work in (or it was handed in and reopened for revision).
  if (!work.submittedAt && !work.reopenedAt) throw notFound("This work hasn't been handed in yet.");
  return { work, task, space };
}

/** One student's submission with the process record: stage times, sessions, versions, pastes, the coach's feedback. */
export const GET = route(async (_req, ctx: RouteContext<"/api/writing/work/[workId]">) => {
  const user = await requireUser();
  const { workId } = await ctx.params;
  const { work, task, space } = await load(user, workId);
  const sql = db();
  const [events, feedback, versions] = await Promise.all([
    sql`select kind, detail, created_at from writing_events where work_id = ${workId} order by created_at`,
    sql`select content, extras, created_at from writing_messages where work_id = ${workId} and role = 'coach' and stage = 'feedback' order by created_at`,
    versionsOf(workId),
  ]);
  await logStudentView(user, { studentId: work.userId, spaceId: space.id, institutionId: space.institutionId, what: "writing submission" });
  return Response.json({ work, task, events, feedback, versions, course: { id: space.id, name: space.name } });
});

/** Saves the lecturer's marks and comment, or reopens a submitted work once so the student can revise it. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/writing/work/[workId]">) => {
  const user = await requireUser();
  const { workId } = await ctx.params;
  const { work, task, space } = await load(user, workId);
  const input = markInput.parse(await readJson(req));
  const sql = db();
  if (input.reopen) {
    if (!work.submittedAt) throw badRequest("This work isn't submitted.");
    if (work.reopenedAt) throw badRequest("This work has already been reopened once.");
    await sql`update writing_work set submitted_at = null, stage = 'feedback', reopened_at = now(), mark = null, marked_at = null, marked_by = null where id = ${workId}`;
    await sql`insert into writing_events (work_id, kind, detail) values (${workId}, 'reopen', '{}'::jsonb)`;
    await audit(user, "writing.reopened", { studentId: work.userId, spaceId: space.id, taskId: task.id }, space.institutionId);
    return Response.json({ ok: true });
  }
  if (!work.submittedAt) throw badRequest("You can mark it once the student submits.");
  const ids = new Set(task.rubric.map((c) => c.id));
  for (const k of Object.keys(input.criteria)) if (!ids.has(k)) throw badRequest("That criterion isn't in this task's rubric.");
  const mark = { criteria: input.criteria, comment: input.comment ?? "", score: input.score ?? null };
  await sql`update writing_work set mark = ${sql.json(mark as never)}, marked_by = ${user.id}, marked_at = now() where id = ${workId}`;
  await audit(user, "writing.marked", { studentId: work.userId, spaceId: space.id, taskId: task.id }, space.institutionId);
  return Response.json({ ok: true });
});
