import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { route } from "@/lib/http";
import { requireInstitutionCourseManage as requireCourseManage } from "@/app/api/institution/courses/[id]/course-access";
import { forget } from "@/lib/memory";

/** Removes a student from the course (and its groups) and deletes the tutor's memory of them there. Their institution membership stays. */
export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/courses/[id]/students/[userId]">) => {
  const { id, userId } = await ctx.params;
  const user = await requireUser();
  const { course } = await requireCourseManage(user, id);
  const removed = await db()`delete from space_members where space_id = ${id} and user_id = ${userId} and role = 'student' returning user_id`;
  // What the tutor remembered about them in this course goes with them; their marks stay with the course.
  if (removed.length) await forget(userId, { spaceId: id });
  await audit(user, "course.unenrol", { courseId: id, userId }, course.institutionId);
  return Response.json({ ok: true });
});
