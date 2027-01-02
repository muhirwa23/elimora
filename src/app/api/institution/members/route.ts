import { z } from "zod";
import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { forbidden, readJson, route } from "@/lib/http";
import { INSTITUTION_ROLES } from "@/lib/identity/permissions";
import { invite } from "@/lib/tenancy";
import { DEPARTMENT_MAX, departmentOf } from "@/lib/department-scope";
import { studentScope } from "@/lib/reports";
import { ensureDepartmentHeadsSchema } from "@/lib/schema-0021";

const query = z.object({
  group: z.enum(["students", "staff", "all"]).default("all"),
  status: z.enum(["active", "suspended", "deactivated", "any"]).default("any"),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(["name", "joined", "activity"]).default("name"),
});

/**
 * Members of the active institution. Students are visible to roles with report:view_all (a head of department: the
 * students of their department's courses); staff lists to staff managers.
 */
/** The most members one answer lists; a search narrows it. */
const MEMBER_LIMIT = 5000;

export const GET = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const p = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const seeStudents = can(m, { report: ["view_all"] });
  const seeStaff = can(m, { staff: ["invite"] }) || can(m, { course: ["manage_any"] });
  if (p.group === "students" && !seeStudents) throw forbidden("Your role doesn't allow this.");
  if (p.group === "staff" && !seeStaff) throw forbidden("Your role doesn't allow this.");
  const like = p.q ? `%${p.q.replace(/[%_]/g, "")}%` : null;
  const sql = db();
  await ensureDepartmentHeadsSchema();
  // A head of department sees the students of their department's courses (and of courses they teach).
  const studentIds = seeStudents && (await departmentOf(m)) !== null ? (await studentScope(user, m)).ids : null;
  const rows = await sql`
    select mb.id, mb.user_id, u.name, u.email, mb.role, mb.status, mb.access_source, mb.created_at as joined_at, mb.department,
           c.code as joined_with_code, c.label as code_label, u.birth_year, u.needs_guardian_consent, u.guardian_consent_at,
           (select max(day) from institution_activity a where a.institution_id = mb.institution_id and a.user_id = mb.user_id) as last_active,
           count(*) over () as total_count
    from memberships mb join users u on u.id = mb.user_id
    left join enrollment_codes c on c.id = mb.code_id
    where mb.institution_id = ${m.institutionId}
      and (${p.group} = 'all' or (${p.group} = 'students' and mb.role = 'student') or (${p.group} = 'staff' and mb.role <> 'student'))
      and (${seeStudents} or mb.role <> 'student')
      and (mb.role <> 'student' or ${studentIds}::uuid[] is null or mb.user_id = any(${studentIds}::uuid[]))
      and (${seeStaff} or mb.role = 'student')
      and (${p.status} = 'any' or mb.status = ${p.status})
      and (${like}::text is null or u.name ilike ${like} or u.email ilike ${like})
    order by ${p.sort === "joined" ? sql`mb.created_at desc` : p.sort === "activity" ? sql`last_active desc nulls last` : sql`lower(u.name)`}
    limit ${MEMBER_LIMIT}`;
  const [usage] = can(m, { institution: ["update"] })
    ? await sql`select coalesce(sum(prompt_tokens),0)::bigint as prompt_tokens, coalesce(sum(completion_tokens),0)::bigint as completion_tokens, count(*)::int as calls
        from ai_usage where institution_id = ${m.institutionId} and created_at > now() - interval '30 days'`
    : [null];
  // A school bigger than the list says so (and how many there are), so nobody is left out without a word; the page
  // then searches on the server.
  const total = rows.length ? Number(rows[0].totalCount) : 0;
  return Response.json({ members: rows.map((r) => {
    const { totalCount, ...rest } = r;
    void totalCount;
    return rest;
  }), total, truncated: total > rows.length, usage });
});

const body = z.object({
  emails: z.array(z.string().trim().toLowerCase().email().max(160)).min(1).max(200),
  role: z.enum(INSTITUTION_ROLES as [string, ...string[]]),
  courseId: z.string().uuid().nullable().optional(),
  /** For a head of department (coordinator): the department they lead. Empty: the whole institution. */
  department: z.string().trim().max(DEPARTMENT_MAX).nullable().optional(),
});

/** Invites one or many people. Each address is handled on its own; the response says what happened to each. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const input = body.parse(await readJson(req));
  const results: { email: string; ok: boolean; error?: string }[] = [];
  for (const email of [...new Set(input.emails)]) {
    try {
      await invite(user, m.institutionId, { email, role: input.role as never, courseId: input.courseId ?? null, department: input.department ?? null });
      results.push({ email, ok: true });
    } catch (err) {
      const e = err as { status?: number; code?: string; message: string };
      if (!e.status || e.status >= 500) throw err;
      results.push({ email, ok: false, error: e.message });
      // Role not allowed, or the day's invitation limit reached: the same answer for every address. A refusal of the
      // course alone is too, since every address here goes to the same course.
      if (e.status === 403 || e.status === 429) break;
    }
  }
  return Response.json({ results });
});
