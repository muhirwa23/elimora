import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { studySetAccess } from "@/lib/access";
import { forbidden, notFound, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";
import { assertStudyToolsAllowed } from "@/lib/integrity";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;

export const POST = route(async (_req, ctx: RouteContext<"/api/study-sets/[id]/regenerate">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const [set] = await db()<{ spaceId: string; documentId: string | null; createdBy: string; status: string; hasContent: boolean }[]>`
    select space_id, document_id, created_by, status, content is not null as has_content from study_sets where id = ${id}`;
  if (!set) throw notFound();
  const { access } = await studySetAccess(user, set, id);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before you can use AI study tools.");
  await assertStudyToolsAllowed(user, set.spaceId);
  if (access !== "manage" && set.createdBy !== user.id) throw forbidden("Ask your lecturer to remake shared study sets.");
  await rateLimit(`study-set-regenerate:${user.id}`, 10, 10 * 60_000);
  if (set.status === "ready" && set.hasContent) {
    // Keep the current version on screen and in use until the new one is ready; a failed remake keeps it.
    await db()`update jobs set status = 'failed', last_error = 'replaced by a newer remake'
      where kind = 'study_set' and payload->>'setId' = ${id} and status = 'queued'`;
    await enqueue("study_set", { setId: id, remake: true });
    kickJobs();
    return Response.json({ ok: true, remake: true });
  }
  await db()`update study_sets set status = 'queued', error = null, updated_at = now() where id = ${id}`;
  await enqueue("study_set", { setId: id });
  kickJobs();
  return Response.json({ ok: true, remake: false });
});
