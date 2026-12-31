import { z } from "zod";
import { after } from "next/server";
import { embedAfterConsent } from "@/lib/ingest";
import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { departmentOf, departmentStudentIds } from "@/lib/department-scope";
import { audit } from "@/lib/access";
import { forbidden, notFound, readJson, route } from "@/lib/http";

const body = z.object({
  userId: z.string().uuid(),
  guardianName: z.string().trim().min(2).max(120),
  guardianContact: z.string().trim().min(4).max(160),
  method: z.string().trim().min(3).max(120),
});

/**
 * Records that a parent or guardian agreed (required for students under 16 under Rwanda's data protection law).
 * Allowed for roles with consent:record_any, and for teachers of a course the student is enrolled in.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const input = body.parse(await readJson(req));
  const sql = db();
  const [student] = await sql`select 1 from memberships where user_id = ${input.userId} and institution_id = ${m.institutionId} and role = 'student'`;
  if (!student) throw notFound("Student not found.");
  // A head of department records consent only for students in their own department's courses.
  if (can(m, { consent: ["record_any"] }) && (await departmentOf(m)) !== null) {
    const ids = await departmentStudentIds(m);
    if (ids && !ids.includes(input.userId)) throw notFound("Student not found.");
  }
  if (!can(m, { consent: ["record_any"] })) {
    const [teaches] = await sql`
      select 1 from space_members t join space_members s on s.space_id = t.space_id
      join spaces sp on sp.id = t.space_id and sp.institution_id = ${m.institutionId}
      where t.user_id = ${user.id} and t.role = 'lecturer' and s.user_id = ${input.userId} and s.role = 'student' limit 1`;
    if (!teaches) throw forbidden("Only staff who teach this student can record consent.");
  }
  await sql.begin(async (tx) => {
    await tx`insert into guardian_consents (user_id, guardian_name, guardian_contact, method, recorded_by)
      values (${input.userId}, ${input.guardianName}, ${input.guardianContact}, ${input.method}, ${user.id})`;
    await tx`update users set guardian_consent_at = now() where id = ${input.userId}`;
  });
  await audit(user, "guardian_consent.record", { studentId: input.userId }, m.institutionId);
  // Uploads this student made while waiting for consent were kept out of the AI; read them now.
  after(() => embedAfterConsent(input.userId).catch((err) => console.error("embed after consent failed", err instanceof Error ? err.message : err)));
  return Response.json({ ok: true });
});
