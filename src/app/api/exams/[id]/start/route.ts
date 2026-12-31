import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { spaceAccess, recordActivity } from "@/lib/access";
import { badRequest, notFound, route } from "@/lib/http";
import { mockRetryAt, type AttemptTimes, type ExamSettings } from "@/lib/study/exam";

export const POST = route(async (_req, ctx: RouteContext<"/api/exams/[id]/start">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [exam] = await db()<{ spaceId: string; status: string; published: boolean; createdBy: string; settings: ExamSettings | null; dbNow: string }[]>`
    select space_id, status, published, created_by, settings, now() as db_now from exams where id = ${id}`;
  if (!exam) throw notFound();
  const { access } = await spaceAccess(user, exam.spaceId);
  if (!exam.published && access !== "manage" && exam.createdBy !== user.id) throw notFound();
  if (exam.status !== "ready") throw badRequest("This exam is still being prepared.");
  const [open] = await db()`select id from attempts where exam_id = ${id} and user_id = ${user.id} and submitted_at is null order by started_at desc limit 1`;
  if (open) return Response.json({ attemptId: open.id });
  // A mock starts again only once every earlier attempt's time is up, so nobody hands in early, reads the answers and
  // starts again with them in hand.
  if (exam.settings?.mock === true) {
    const past = await db()<AttemptTimes[]>`select id, started_at, submitted_at from attempts where exam_id = ${id} and user_id = ${user.id}`;
    const retryAt = mockRetryAt(exam.settings, past, new Date(exam.dbNow).getTime());
    if (retryAt) {
      return Response.json(
        { error: "You can try this mock exam again once the time on your last attempt is up.", code: "mock_retry_later", retryAt },
        { status: 409 },
      );
    }
  }
  const [a] = await db()`insert into attempts (user_id, space_id, exam_id) values (${user.id}, ${exam.spaceId}, ${id}) returning id`;
  await recordActivity(user.id, exam.spaceId);
  return Response.json({ attemptId: a.id });
});
