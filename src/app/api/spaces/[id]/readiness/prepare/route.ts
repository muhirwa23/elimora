import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { requireManage, recordActivity, audit } from "@/lib/access";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { kickJobs } from "@/lib/background";
import { prepareDocument, requestPrepare } from "@/lib/setup";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;

const body = z.object({ documentId: z.string().uuid() });

/**
 * "Prepare now": queues the lesson, quiz and flashcards one material still lacks (each made by the AI), in the
 * lecturer's name. A material still being read is got ready once it is read.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/readiness/prepare">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  if (space.kind !== "class") throw badRequest("Only course material is got ready for students.");
  if (!aiAllowed(user)) throw forbidden("AI study tools wait for a parent's or guardian's consent.");
  const { documentId } = body.parse(await readJson(req));
  const [doc] = await db()<{ status: string; purpose: string }[]>`select status, purpose from documents where id = ${documentId} and space_id = ${space.id}`;
  if (!doc) throw notFound("Material not found.");
  if (doc.purpose !== "material") throw badRequest("Past papers and the syllabus don't get lessons. Add them as class material instead.");
  if (doc.status === "failed") throw badRequest("This file couldn't be read. Try reading it again first.");
  await rateLimit(`ai-study-set:${user.id}`, 10, 10 * 60_000);
  if (doc.status !== "ready") {
    await requestPrepare(documentId, user.id, false);
    return Response.json({ queued: [], waiting: true });
  }
  const queued = await prepareDocument(documentId, user.id);
  if (queued.length) kickJobs();
  await recordActivity(user.id, space.id);
  await audit(user, "course.prepare", { documentId, spaceId: space.id, queued }, space.institutionId);
  return Response.json({ queued, waiting: false });
});
