import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { studySetAccess } from "@/lib/access";
import { forbidden, notFound, route } from "@/lib/http";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;

export const POST = route(async (_req, ctx: RouteContext<"/api/study-sets/[id]/regenerate">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const [set] = await db()<{ spaceId: string; documentId: string | null; createdBy: string }[]>`select space_id, document_id, created_by from study_sets where id = ${id}`;
  if (!set) throw notFound();
  const { access } = await studySetAccess(user, set);
  if (access !== "manage" && set.createdBy !== user.id) throw forbidden("Ask your lecturer to remake shared study sets.");
  await db()`update study_sets set status = 'queued', error = null, updated_at = now() where id = ${id}`;
  await enqueue("study_set", { setId: id });
  kickJobs();
  return Response.json({ ok: true });
});
