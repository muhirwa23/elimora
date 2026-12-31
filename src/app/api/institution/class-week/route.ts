import { db } from "@/lib/db";
import { requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { forbidden, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { courseScope, reportScope } from "@/lib/reports";
import { departmentOf } from "@/lib/department-scope";
import { institutionWeek, institutionWeekCsv } from "@/lib/classview";

/**
 * "This week" across courses: one row per active course with its top 3 misunderstood ideas, how many students need
 * help and how the AI tutor was used. Coordinators, deans and admins (report:view_all) see every course, a head of
 * department their department's; teachers see the courses they teach, as in the reports. Counts only: no student is named here. ?department= narrows it;
 * ?format=csv downloads it.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  if (m.role === "contributor") throw forbidden("Material contributors don't have reports.");
  const params = new URL(req.url).searchParams;
  const csv = params.get("format") === "csv";
  if (csv) await rateLimit(`class-week-csv:${user.id}`, 10, 10 * 60_000);
  const scope = await courseScope(user, m);
  const all = await db()<{ id: string; name: string; courseCode: string | null; department: string | null }[]>`
    select id, name, course_code, nullif(btrim(department), '') as department from spaces
    where id = any(${scope}::uuid[]) and kind = 'class' and status = 'active' order by lower(name), id`;
  const departments = [...new Set(all.map((c) => c.department).filter((d): d is string => Boolean(d)))].sort((a, b) => a.localeCompare(b));
  const department = (params.get("department") ?? "").trim().slice(0, 120);
  const courses = department ? all.filter((c) => c.department === department) : all;
  const week = await institutionWeek(courses);
  if (!csv) {
    return Response.json(
      { scope: await reportScope(m), headDepartment: await departmentOf(m), departments, department: department || null, ...week },
      { headers: { "cache-control": "no-store" } },
    );
  }
  await audit(user, "report.export_class_week", { courses: courses.length, department: department || null }, m.institutionId);
  return new Response(institutionWeekCsv(week), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="this-week-courses-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
});
