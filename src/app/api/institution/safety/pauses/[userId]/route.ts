import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { notFound, route } from "@/lib/http";
import { requireSafetyReviewer } from "@/lib/safety/review";

/** Lifts a student's tutor pause. */
export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/safety/pauses/[userId]">) => {
  const user = await requireUser();
  const m = await requireSafetyReviewer(user);
  const { userId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw notFound();
  const rows = await db()`delete from tutor_pauses where user_id = ${userId} and institution_id = ${m.institutionId} returning user_id`;
  if (!rows.length) throw notFound("No pause to lift.");
  await audit(user, "safety.tutor_unpaused", { studentId: userId }, m.institutionId);
  return Response.json({ ok: true });
});
