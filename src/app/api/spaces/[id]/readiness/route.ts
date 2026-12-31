import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { badRequest, route } from "@/lib/http";
import { courseCode } from "@/lib/tenancy";
import { courseReadiness } from "@/lib/setup";

/**
 * The course set-up checklist for its lecturers: material read, lesson/quiz/flashcards ready per material, an exam
 * made and shared, students joined, and how long material took to get ready. Counts and titles only: no student's
 * name or work is in it.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/readiness">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  if (space.kind !== "class") throw badRequest("Only courses have a set-up checklist.");
  return Response.json(await courseReadiness(space.id, await courseCode(space.id)));
});
