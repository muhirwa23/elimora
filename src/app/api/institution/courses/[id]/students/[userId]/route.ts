import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { route } from "@/lib/http";
import { requireCourseManage } from "@/lib/courses";

/** Removes a student from the course (and its groups). Their institution membership stays. */
export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/courses/[id]/students/[userId]">) => {
  const { id, userId } = await ctx.params;
  const user = await requireUser();
  const { course } = await requireCourseManage(user, id);
  await db()`delete from space_members where space_id = ${id} and user_id = ${userId} and role = 'student'`;
  await audit(user, "course.unenrol", { courseId: id, userId }, course.institutionId);
  return Response.json({ ok: true });
});
