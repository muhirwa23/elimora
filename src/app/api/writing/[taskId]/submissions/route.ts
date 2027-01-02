import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";
import { taskAccess } from "@/lib/writing/store";

/** The course's students and where each is with the task: not started, writing, submitted (late), marked. */
export const GET = route(async (_req, ctx: RouteContext<"/api/writing/[taskId]/submissions">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, access } = await taskAccess(user, taskId);
  if (access !== "manage") throw forbidden("Only the course's lecturers can see submissions.");
  const rows = await db()`
    select u.id as user_id, u.name, w.id as work_id, w.stage, w.submitted_at, w.late, w.marked_at, w.feedback_rounds, w.saved_at,
           coalesce(array_length(regexp_split_to_array(nullif(trim(w.body), ''), '\\s+'), 1), 0) as words,
           (select count(*)::int from writing_events e where e.work_id = w.id and e.kind = 'paste' and not coalesce((e.detail->>'fromOwn')::boolean, false)) as outside_pastes
    from space_members m join users u on u.id = m.user_id
    left join writing_work w on w.task_id = ${taskId} and w.user_id = u.id
    where m.space_id = ${task.spaceId} and m.role = 'student'
    order by (w.submitted_at is null), w.submitted_at desc nulls last, lower(u.name)`;
  return Response.json({ students: rows });
});
