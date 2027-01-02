import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { friendlyAiError, providerFor } from "@/lib/ai/provider";
import { taskAccess, workFor } from "@/lib/writing/store";
import { coachInput } from "@/lib/writing/schemas";
import { coachReply } from "@/lib/writing/coach";
import { assertCoachAllowed, checkWriting, taskPassages } from "@/lib/writing/guard";
import { COACHES_PLANNING } from "@/lib/writing/text";

export const maxDuration = 60;

/** One message to the coach in the current stage. Its words are safety-checked first; the reply never writes for them. */
export const POST = route(async (req, ctx: RouteContext<"/api/writing/[taskId]/coach">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, space, access } = await taskAccess(user, taskId);
  if (access !== "learn") throw forbidden("Only students use the coach.");
  const input = coachInput.parse(await readJson(req));
  if (task.coachLevel === "off") throw badRequest("The coach is off for this task: it's your own writing from start to finish.");
  if (!COACHES_PLANNING(task.coachLevel) && input.stage !== "feedback") throw badRequest("For this task the coach only gives feedback on your draft.");
  if (task.closed) throw new HttpError(409, "Your lecturer has closed this task.", "closed");
  await assertCoachAllowed(user, space);
  const work = (await workFor(taskId, user.id, true))!;
  if (work.submittedAt) throw badRequest("You've submitted this work.");
  await rateLimit(`writing-coach:${work.id}`, 40, 24 * 3600_000);
  const sql = db();
  const provider = await providerFor(space.institutionId);
  const safety = await checkWriting(user, space, [input.message, input.paragraph ?? ""].join("\n"), work.id, provider);
  await sql`insert into writing_messages (work_id, role, stage, content) values (${work.id}, 'user', ${input.stage}, ${input.message})`;
  if (safety.action === "reply" && safety.reply) {
    const [m] = await sql`insert into writing_messages (work_id, role, stage, content, extras) values (${work.id}, 'coach', ${input.stage}, ${safety.reply}, ${sql.json({ safety: safety.severity } as never)}) returning id, role, stage, content, extras, created_at`;
    return Response.json({ message: m });
  }
  if (!provider) throw new HttpError(503, "The coach isn't available right now. You can keep writing; your work is saved.", "ai_unavailable");
  const history = await sql<{ role: "user" | "coach"; content: string }[]>`select role, content from writing_messages where work_id = ${work.id} order by created_at desc limit 7`;
  history.reverse();
  history.pop(); // the message just saved goes in as the current one
  const passages = await taskPassages(user, space, access, task, `${input.message} ${input.paragraph ?? ""}`, provider);
  const reply = await coachReply(provider, { institutionId: space.institutionId, userId: user.id }, {
    stage: input.stage,
    task,
    work,
    message: input.message,
    paragraph: input.paragraph,
    passages,
    history,
  }).catch((err) => {
    console.error("[writing] coach failed", err);
    throw new HttpError(502, friendlyAiError(err), "ai_failed");
  });
  const cites = [...new Map(passages.map((p) => [`${p.documentId}:${p.pageNo}`, { documentId: p.documentId, title: p.documentTitle, page: p.pageNo }])).values()];
  const [m] = await sql`insert into writing_messages (work_id, role, stage, content, extras)
    values (${work.id}, 'coach', ${input.stage}, ${reply.text}, ${sql.json({ sources: cites, guarded: reply.guarded } as never)})
    returning id, role, stage, content, extras, created_at`;
  if (input.stage === "draft") await sql`insert into writing_events (work_id, kind, detail) values (${work.id}, 'nudge', '{}'::jsonb)`;
  return Response.json({ message: m });
});
