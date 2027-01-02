import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { ownSession, publicSession } from "@/lib/debate/store";
import { nextKind, WORD_LIMIT } from "@/lib/debate/text";

/** The student's own debate: anyone else, lecturers included, gets "not found". */
export const GET = route(async (_req, ctx: RouteContext<"/api/debate/[sessionId]">) => {
  const user = await requireUser();
  const { sessionId } = await ctx.params;
  const { session, space } = await ownSession(user, sessionId);
  const next = session.status === "open" ? nextKind(session.turns, session.rounds) : null;
  return Response.json({ session: publicSession(session), course: { id: space.id, name: space.name }, next, limit: next ? WORD_LIMIT[next] : null });
});
