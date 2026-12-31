import { db } from "./db";
import { activeMemberships, can, type Membership, type Viewer } from "./auth";
import { ensureDepartmentHeadsSchema } from "./schema-0021";

/**
 * Heads of department. A coordinator ("Head of department" on screen) may be given one department: their
 * institution-wide rights (course:manage_any, material:manage_any, report:view_all) then reach only the courses
 * whose department matches, and the students enrolled in them. A coordinator without a department keeps the whole
 * institution, and owners, admins and course administrators are never limited. Every route that uses those rights
 * asks this file, so the rule lives in one place.
 */

export const DEPARTMENT_MAX = 80;

/** Trims, folds runs of spaces and caps the length. Empty means no department. */
export function normaliseDepartment(v: string | null | undefined): string | null {
  const s = (v ?? "").replace(/\s+/g, " ").trim().slice(0, DEPARTMENT_MAX).trim();
  return s ? s : null;
}

/** The form departments are compared in: normalised and lower case. */
export function departmentKey(v: string | null | undefined): string | null {
  return normaliseDepartment(v)?.toLowerCase() ?? null;
}

/** Same department, ignoring case and extra spaces. Two empty departments are not "the same". */
export function sameDepartment(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = departmentKey(a);
  return ka !== null && ka === departmentKey(b);
}

/**
 * Roles that may move a course to another department (which moves it into or out of a head's reach). A head of
 * department may only keep their own course in their department.
 */
export function canMoveDepartment(role: string): boolean {
  return role === "owner" || role === "admin";
}

/** Only coordinators can be limited to a department. */
export const SCOPABLE_ROLE = "coordinator";

/** What a membership's institution-wide rights cover: the whole institution (department null) or one department. */
export interface Reach {
  institutionId: string;
  department: string | null;
}

/**
 * Pure rule: does an institution-wide right of this reach cover the course? A course of another institution never;
 * with no department, every course of the institution; with one, only courses of that department (a course with no
 * department is outside every department).
 */
export function reachCovers(reach: Reach, course: { institutionId: string | null; department: string | null }): boolean {
  if (!course.institutionId || course.institutionId !== reach.institutionId) return false;
  return reach.department === null || sameDepartment(course.department, reach.department);
}

const cache = new WeakMap<Membership, Promise<string | null>>();

/** The department a membership is limited to, or null for the whole institution. One query per request at most. */
export function departmentOf(m: Membership): Promise<string | null> {
  if (m.role !== SCOPABLE_ROLE) return Promise.resolve(null);
  let p = cache.get(m);
  if (!p) {
    p = (async () => {
      await ensureDepartmentHeadsSchema();
      const [row] = await db()<{ department: string | null }[]>`select department from memberships where id = ${m.id}`;
      return normaliseDepartment(row?.department);
    })();
    p.catch(() => cache.delete(m));
    cache.set(m, p);
  }
  return p;
}

export async function reachOf(m: Membership): Promise<Reach> {
  return { institutionId: m.institutionId, department: await departmentOf(m) };
}

/** True for a head of department who is limited to one department. */
export async function isDepartmentLimited(m: Membership): Promise<boolean> {
  return (await departmentOf(m)) !== null;
}

/** SQL for the department key of a spaces row (alias "sp" by default), matching departmentKey(). */
export function departmentKeySql(alias = "sp") {
  const sql = db();
  return sql`lower(btrim(regexp_replace(${sql(alias)}.department, '\\s+', ' ', 'g')))`;
}

/** SQL condition on a spaces alias: the course is inside the reach's department (always true with no department). */
export function inReachSql(reach: Reach, alias = "sp") {
  const sql = db();
  const key = departmentKey(reach.department);
  if (key === null) return sql`true`;
  return sql`(${departmentKeySql(alias)} = ${key})`;
}

/**
 * course:manage_any (and material:manage_any) for this course, limited by a head's department. Pass the spaces row;
 * when it lacks a department field it is read from the database.
 */
export async function canManageAnyCourse(m: Membership | null, course: { id: string; institutionId: string | null; department?: string | null }): Promise<boolean> {
  if (!m || !can(m, { course: ["manage_any"] }) || course.institutionId !== m.institutionId) return false;
  if (m.role !== SCOPABLE_ROLE) return true;
  const reach = await reachOf(m);
  if (reach.department === null) return true;
  const department = course.department !== undefined ? course.department : await courseDepartment(course.id);
  return reachCovers(reach, { institutionId: course.institutionId, department });
}

async function courseDepartment(id: string): Promise<string | null> {
  const [row] = await db()<{ department: string | null }[]>`select department from spaces where id = ${id}`;
  return row?.department ?? null;
}

/**
 * Class courses an institution-wide right reaches: every course of the institution, or the department's.
 * `right` names the permission the caller relies on (report:view_all or course:manage_any); without it, none.
 */
export async function wideCourseIds(m: Membership, right: "report" | "course"): Promise<string[] | null> {
  const has = right === "report" ? can(m, { report: ["view_all"] }) || can(m, { course: ["manage_any"] }) : can(m, { course: ["manage_any"] });
  if (!has) return null;
  const reach = await reachOf(m);
  const rows = await db()<{ id: string }[]>`
    select sp.id from spaces sp where sp.institution_id = ${m.institutionId} and sp.kind = 'class' and ${inReachSql(reach)}`;
  return rows.map((r) => r.id);
}

/**
 * Students a head of department reaches with their institution-wide rights: those enrolled in a course of their
 * department. Null when the membership isn't limited (the caller then uses the whole institution). This, not the
 * report scope, decides what a head may do to a student's account (suspend, record consent) and whom they may add
 * to a course: students of a course they merely teach outside it are not theirs to manage.
 */
export async function departmentStudentIds(m: Membership): Promise<string[] | null> {
  const reach = await reachOf(m);
  if (reach.department === null) return null;
  const rows = await db()<{ userId: string }[]>`
    select distinct s.user_id from space_members s join spaces sp on sp.id = s.space_id
    where s.role = 'student' and sp.institution_id = ${m.institutionId} and sp.kind = 'class' and ${inReachSql(reach)}`;
  return rows.map((r) => r.userId);
}

/** Where a viewer's course:manage_any reaches: whole institutions, and (institution, department) pairs for heads. */
export interface ManageAnyReach {
  whole: string[];
  institutions: string[];
  keys: string[];
}

/** Every course the viewer manages through course:manage_any, across their institutions, with heads limited. */
export async function manageAnyReach(user: Viewer): Promise<ManageAnyReach> {
  const out: ManageAnyReach = { whole: [], institutions: [], keys: [] };
  for (const m of activeMemberships(user).filter((x) => can(x, { course: ["manage_any"] }))) {
    const key = departmentKey(await departmentOf(m));
    if (key === null) out.whole.push(m.institutionId);
    else {
      out.institutions.push(m.institutionId);
      out.keys.push(key);
    }
  }
  return out;
}

/**
 * SQL condition on a spaces alias for a ManageAnyReach, for lists such as spaceLists(). Kept synchronous on purpose:
 * a postgres fragment returned from an async function would be awaited, and so run, as a query.
 */
export function manageAnySpacesSql(reach: ManageAnyReach, alias = "s") {
  const sql = db();
  const whole = sql`${sql(alias)}.institution_id = any(${reach.whole}::uuid[])`;
  if (!reach.institutions.length) return sql`(${whole})`;
  return sql`(${whole} or exists (
    select 1 from unnest(${reach.institutions}::uuid[], ${reach.keys}::text[]) as dept_reach(institution_id, key)
    where dept_reach.institution_id = ${sql(alias)}.institution_id and dept_reach.key = ${departmentKeySql(alias)}))`;
}

/** Words for the portal: "Head of department (Sciences)". */
export function headLabel(base: string, department: string | null): string {
  return department ? `${base} (${department})` : base;
}
