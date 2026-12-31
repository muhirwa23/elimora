import { db } from "./db";
import { requireStaffInstitution, type Viewer } from "./auth";
import { canManageAnyCourse } from "./department-scope";
import { spaceAccess, type SpaceRow } from "./access";
import { forbidden, notFound } from "./http";

export interface CourseRow extends SpaceRow {
  courseCode: string | null;
  department: string | null;
  programme: string | null;
  description: string | null;
}

/**
 * A course of the institution the portal is on, with what the viewer may do there.
 * manageAny: administers every course (course:manage_any); access comes from spaceAccess (teachers: manage, contributors: contribute).
 */
export async function portalCourse(user: Viewer, courseId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(courseId)) throw notFound("Course not found.");
  const m = requireStaffInstitution(user);
  const [row] = await db()<CourseRow[]>`select * from spaces where id = ${courseId} and kind = 'class' and institution_id = ${m.institutionId}`;
  if (!row) throw notFound("Course not found.");
  const { access } = await spaceAccess(user, courseId);
  return { course: row, membership: m, access, manageAny: await canManageAnyCourse(m, row) };
}

export async function requireCourseManage(user: Viewer, courseId: string) {
  const c = await portalCourse(user, courseId);
  if (c.access !== "manage") throw forbidden("Only the course's teachers and administrators can do this.");
  return c;
}

export async function requireCourseAdmin(user: Viewer, courseId: string) {
  const c = await portalCourse(user, courseId);
  if (!c.manageAny) throw forbidden("Only course administrators can do this.");
  return c;
}
