import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { spaceAccess, recordActivity } from "@/lib/access";
import { badRequest, notFound, route } from "@/lib/http";

export const POST = route(async (_req, ctx: RouteContext<"/api/exams/[id]/start">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const [exam] = await db()<{ spaceId: string; status: string; published: boolean; createdBy: string }[]>`select space_id, status, published, created_by from exams where id = ${id}`;
  if (!exam) throw notFound();
  const { access } = await spaceAccess(user, exam.spaceId);
  if (!exam.published && access !== "manage" && exam.createdBy !== user.id) throw notFound();
  if (exam.status !== "ready") throw badRequest("This exam is still being prepared.");
  const [open] = await db()`select id from attempts where exam_id = ${id} and user_id = ${user.id} and submitted_at is null order by started_at desc limit 1`;
  if (open) return Response.json({ attemptId: open.id });
  const [a] = await db()`insert into attempts (user_id, space_id, exam_id) values (${user.id}, ${exam.spaceId}, ${id}) returning id`;
  await recordActivity(user.id, exam.spaceId);
  return Response.json({ attemptId: a.id });
});
