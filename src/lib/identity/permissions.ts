import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";

/**
 * One definition of institution roles and what each may do.
 * Used by Better Auth's organization plugin and by Algojua's own authorisation (src/lib/auth.ts).
 * Course-level rights ("assigned" teacher, contributor) are granted by course staff assignment, not here.
 */
export const statements = {
  ...defaultStatements,
  institution: ["update", "delete", "audit"],
  staff: ["invite", "update", "suspend"],
  student: ["invite", "update", "suspend"],
  code: ["create", "revoke"],
  course: ["create", "manage_any"],
  material: ["manage_any", "publish_any"],
  report: ["view_all", "export"],
  licence: ["view", "request"],
  consent: ["record_any"],
} as const;

export const ac = createAccessControl(statements);

const all = <K extends keyof typeof statements>(k: K) => [...statements[k]] as (typeof statements)[K][number][];

export const roles = {
  owner: ac.newRole({
    organization: ["update", "delete"], member: ["create", "update", "delete"], invitation: ["create", "cancel"],
    institution: all("institution"), staff: all("staff"), student: all("student"), code: all("code"),
    course: all("course"), material: all("material"), report: all("report"), licence: all("licence"), consent: all("consent"),
  }),
  admin: ac.newRole({
    organization: ["update"], member: ["create", "update", "delete"], invitation: ["create", "cancel"],
    institution: ["update", "audit"], staff: all("staff"), student: all("student"), code: all("code"),
    course: all("course"), material: all("material"), report: all("report"), licence: all("licence"), consent: all("consent"),
  }),
  coordinator: ac.newRole({
    invitation: ["create", "cancel"],
    student: all("student"), code: all("code"), course: all("course"), material: all("material"),
    report: all("report"), consent: all("consent"),
  }),
  course_admin: ac.newRole({
    code: all("code"), course: all("course"), material: all("material"), report: ["view_all"],
  }),
  teacher: ac.newRole({}),
  contributor: ac.newRole({}),
  student: ac.newRole({}),
};

export type InstitutionRole = keyof typeof roles;
export const INSTITUTION_ROLES = Object.keys(roles) as InstitutionRole[];
export const STAFF_ROLES: InstitutionRole[] = ["owner", "admin", "coordinator", "course_admin", "teacher", "contributor"];
/** Roles an inviter may hand out: nobody grants owner; only owner/admin grant staff roles. */
export const INVITABLE_STAFF_ROLES: InstitutionRole[] = ["admin", "coordinator", "course_admin", "teacher", "contributor"];

export type Permission = { [K in keyof typeof statements]?: (typeof statements)[K][number][] };

export function roleCan(role: string, permission: Permission): boolean {
  const r = roles[role as InstitutionRole];
  if (!r) return false;
  if (Object.keys(permission).length === 0) return true; // membership alone
  return r.authorize(permission as never).success;
}

export const ROLE_LABELS: Record<InstitutionRole, string> = {
  owner: "Owner",
  admin: "Institution admin",
  coordinator: "Department coordinator",
  course_admin: "Course administrator",
  teacher: "Teacher / lecturer",
  contributor: "Material contributor",
  student: "Student",
};
