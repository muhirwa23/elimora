import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { seatStatus } from "@/lib/tenancy";
import { ROLE_LABELS } from "@/lib/identity/permissions";
import { departmentOf, headLabel } from "@/lib/department-scope";
import { canReviewSafety } from "@/lib/safety/people";

/** The institution the portal is on, the viewer's role and what they may do there. */
export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const [inst] = await db()`select id, name, kind, slug, status, created_at from institutions where id = ${m.institutionId}`;
  const department = await departmentOf(m);
  return Response.json({
    institution: inst,
    role: m.role,
    roleLabel: headLabel(ROLE_LABELS[m.role], department),
    /** A head of department's department: their courses, students and reports are limited to it. Null: no limit. */
    department,
    permissions: {
      manageStaff: can(m, { staff: ["invite"] }),
      manageStudents: can(m, { student: ["invite"] }),
      codes: can(m, { code: ["create"] }),
      courses: can(m, { course: ["create"] }),
      reports: can(m, { report: ["view_all"] }),
      export: can(m, { report: ["export"] }),
      licence: can(m, { licence: ["view"] }),
      settings: can(m, { institution: ["update"] }),
      audit: can(m, { institution: ["audit"] }),
      monitor: m.role !== "contributor",
      safety: await canReviewSafety(user, m),
    },
    seats: can(m, { licence: ["view"] }) ? await seatStatus(db(), m.institutionId) : null,
    institutions: user.memberships
      .filter((x) => x.role !== "student" && x.status === "active")
      .map((x) => ({ id: x.institutionId, name: x.institutionName, role: x.role })),
  });
});
