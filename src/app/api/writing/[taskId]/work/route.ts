import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { forbidden, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { saveWork, studentView, taskAccess, workFor } from "@/lib/writing/store";
import { saveInput } from "@/lib/writing/schemas";

/** The student's own work on the task (started on first open), with the coach conversation so far. */
export const GET = route(async (_req, ctx: RouteContext<"/api/writing/[taskId]/work">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, access } = await taskAccess(user, taskId);
  if (access !== "learn") throw forbidden("Only students write here. Lecturers read submissions from the task page.");
  const work = (await workFor(taskId, user.id, true))!;
  const messages = await db()`select id, role, stage, content, extras, created_at from writing_messages where work_id = ${work.id} order by created_at limit 200`;
  return Response.json({ work: studentView(work), messages, closed: task.closed });
});

/** Autosave. See saveWork for the rule that keeps an older or other-device save from writing over newer text. */
export const PUT = route(async (req, ctx: RouteContext<"/api/writing/[taskId]/work">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, access } = await taskAccess(user, taskId);
  if (access !== "learn") throw forbidden("Only students write here.");
  if (task.closed) throw new HttpError(409, "Your lecturer has closed this task.", "closed");
  await rateLimit(`writing-save:${user.id}`, 240, 10 * 60_000);
  const input = saveInput.parse(await readJson(req));
  const work = (await workFor(taskId, user.id, true))!;
  const out = await saveWork(work, input);
  if (out.ok) return Response.json({ ok: true, rev: out.rev });
  if (out.reason === "stale") return Response.json({ ok: true, stale: true, rev: work.rev });
  if (out.reason === "submitted") return Response.json({ ok: false, submitted: true }, { status: 409 });
  const latest = (await workFor(taskId, user.id, false))!;
  return Response.json({ ok: false, conflict: true, work: studentView(latest) }, { status: 409 });
});
