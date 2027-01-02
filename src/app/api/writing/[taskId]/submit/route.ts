import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, forbidden, HttpError, readJson, route } from "@/lib/http";
import { maybeKeepVersion, taskAccess, workFor } from "@/lib/writing/store";
import { submitInput } from "@/lib/writing/schemas";
import { wordCount } from "@/lib/writing/text";

/** Submits the work with a short reflection. The text is locked; after the due date it is marked late. */
export const POST = route(async (req, ctx: RouteContext<"/api/writing/[taskId]/submit">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, space, access } = await taskAccess(user, taskId);
  if (access !== "learn") throw forbidden("Only students submit.");
  if (task.closed) throw new HttpError(409, "Your lecturer has closed this task.", "closed");
  const { reflection } = submitInput.parse(await readJson(req));
  const work = (await workFor(taskId, user.id, true))!;
  if (work.submittedAt) return Response.json({ ok: true, already: true });
  const words = wordCount(work.body);
  if (words < 1) throw badRequest("Write your work before submitting.");
  if (task.minWords && words < task.minWords) throw badRequest(`Your work has ${words} words; this task asks for at least ${task.minWords}.`);
  if (task.maxWords && words > task.maxWords) throw badRequest(`Your work has ${words} words; this task asks for at most ${task.maxWords}.`);
  const rw = wordCount(reflection);
  if (rw < 20 || rw > 300) throw badRequest("Write 20 to 300 words on what you changed after feedback.");
  const sql = db();
  const [row] = await sql`update writing_work set reflection = ${reflection}, stage = 'submitted', submitted_at = now(),
      late = ${task.dueAt ? new Date(task.dueAt).getTime() < Date.now() : false}
    where id = ${work.id} and submitted_at is null returning late`;
  if (!row) return Response.json({ ok: true, already: true });
  await maybeKeepVersion(work.id, work.body, true);
  await sql`insert into writing_events (work_id, kind, detail) values (${work.id}, 'submit', ${sql.json({ words, late: row.late } as never)})`;
  await audit(user, "writing.submitted", { spaceId: space.id, taskId }, space.institutionId);
  return Response.json({ ok: true, late: row.late });
});
