import { db } from "@/lib/db";
import type { Viewer } from "@/lib/auth";
import { portalCourse } from "@/lib/courses";
import { canManageAnyCourse } from "@/lib/department-scope";
import { forbidden, notFound } from "@/lib/http";

/**
 * A course of the portal's institution as the institution routes see it, with a head of department's
 * course:manage_any limited to their department (src/lib/department-scope.ts). Outside it, a head only has what a
 * course assignment gives them, like any teacher; with no assignment the course answers as not found.
 */
export async function institutionCourse(user: Viewer, courseId: string) {
  const c = await portalCourse(user, courseId);
  if (!c.manageAny || (await canManageAnyCourse(c.membership, c.course))) return c;
  const [member] = await db()<{ role: string }[]>`select role from space_members where space_id = ${c.course.id} and user_id = ${user.id}`;
  const access = member?.role === "lecturer" ? "manage" as const : member?.role === "contributor" ? "contribute" as const : null;
  if (!access) throw notFound("Course not found.");
  return { ...c, access, manageAny: false };
}

export async function requireInstitutionCourseManage(user: Viewer, courseId: string) {
  const c = await institutionCourse(user, courseId);
  if (c.access !== "manage") throw forbidden("Only the course's teachers and administrators can do this.");
  return c;
}

export async function requireInstitutionCourseAdmin(user: Viewer, courseId: string) {
  const c = await institutionCourse(user, courseId);
  if (!c.manageAny) throw forbidden("Only course administrators can do this.");
  return c;
}
