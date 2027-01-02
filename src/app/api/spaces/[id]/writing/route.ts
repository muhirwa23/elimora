import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit, spaceAccess } from "@/lib/access";
import { badRequest, forbidden, readJson, route } from "@/lib/http";
import { ensureWritingSchema } from "@/lib/schema-0026";
import { taskInput } from "@/lib/writing/schemas";

/** The course's writing tasks. Lecturers see all with counts; students see published ones with their own progress. */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/writing">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await spaceAccess(user, id);
  await ensureWritingSchema();
  const sql = db();
  if (access === "manage") {
    const tasks = await sql`
      select t.id, t.title, t.kind, t.due_at, t.coach_level, t.published, t.closed, t.min_words, t.max_words, t.created_at,
             count(w.id) filter (where w.submitted_at is null)::int as in_progress,
             count(w.id) filter (where w.submitted_at is not null)::int as submitted,
             count(w.id) filter (where w.submitted_at is not null and w.marked_at is null)::int as to_mark,
             (select count(*)::int from space_members m where m.space_id = t.space_id and m.role = 'student') as students
      from writing_tasks t left join writing_work w on w.task_id = t.id
      where t.space_id = ${id} group by t.id order by coalesce(t.due_at, t.created_at) desc`;
    return Response.json({ tasks, manage: true, kind: space.kind });
  }
  const tasks = await sql`
    select t.id, t.title, t.kind, t.due_at, t.coach_level, t.closed, t.min_words, t.max_words,
           w.stage, w.submitted_at, w.marked_at, w.late
    from writing_tasks t left join writing_work w on w.task_id = t.id and w.user_id = ${user.id}
    where t.space_id = ${id} and t.published order by coalesce(t.due_at, t.created_at) desc`;
  return Response.json({ tasks, manage: false, kind: space.kind });
});

/** A course lecturer sets a new writing task. */
export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/writing">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await spaceAccess(user, id);
  if (access !== "manage" || space.kind !== "class") throw forbidden("Only the course's lecturers can set writing tasks.");
  await ensureWritingSchema();
  const t = taskInput.parse(await readJson(req));
  const sql = db();
  if (t.sourceDocumentIds.length) {
    const found = await sql`select id from documents where space_id = ${id} and id = any(${t.sourceDocumentIds}::uuid[])`;
    if (found.length !== new Set(t.sourceDocumentIds).size) throw badRequest("Pick source files from this course.");
  }
  const [row] = await sql`
    insert into writing_tasks (space_id, title, instructions, kind, min_words, max_words, due_at, coach_level, rubric, source_document_ids, published, created_by)
    values (${id}, ${t.title}, ${t.instructions}, ${t.kind}, ${t.minWords}, ${t.maxWords}, ${t.dueAt}, ${t.coachLevel}, ${sql.json(t.rubric as never)},
            ${sql.json(t.sourceDocumentIds as never)}, ${t.published}, ${user.id})
    returning id`;
  await audit(user, "writing.task_created", { spaceId: id, taskId: row.id }, space.institutionId);
  return Response.json({ id: row.id });
});
