import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";
import { departmentKey, departmentOf, normaliseDepartment } from "@/lib/department-scope";

/**
 * The departments named on the institution's courses, for picking a head of department's department (or a new
 * course's). One entry per department, ignoring case and extra spaces. A head of department gets only their own.
 */
export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  if (!can(m, { staff: ["update"] }) && !can(m, { course: ["create"] })) throw forbidden("Your role doesn't allow this.");
  const own = await departmentOf(m);
  if (own) return Response.json({ departments: [own], department: own });
  // Spellings with more courses first, then the first one used: that spelling names the department.
  const rows = await db()<{ department: string; courses: number }[]>`
    select department, count(*)::int as courses from spaces
    where institution_id = ${m.institutionId} and kind = 'class' and nullif(btrim(department), '') is not null
    group by department order by count(*) desc, min(created_at), department`;
  const byKey = new Map<string, { name: string; courses: number }>();
  for (const r of rows) {
    const name = normaliseDepartment(r.department)!;
    const key = departmentKey(name)!;
    const cur = byKey.get(key);
    if (cur) cur.courses += r.courses;
    else byKey.set(key, { name, courses: r.courses });
  }
  const departments = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  return Response.json({ departments: departments.map((d) => d.name), counts: Object.fromEntries(departments.map((d) => [d.name, d.courses])), department: null });
});
