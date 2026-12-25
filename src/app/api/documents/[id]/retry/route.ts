import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { forbidden, route } from "@/lib/http";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";

// Reading runs right after the answer, in this function: give it time (the AI may watch a whole video).
export const maxDuration = 300;

export const POST = route(async (_req, ctx: RouteContext<"/api/documents/[id]/retry">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await documentAccess(user, id);
  if (access !== "manage") throw forbidden();
  await db()`update documents set status = 'queued', error = null where id = ${id}`;
  await enqueue("ingest", { documentId: id });
  kickJobs();
  return Response.json({ ok: true });
});
