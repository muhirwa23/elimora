import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { notFound, readJson, route } from "@/lib/http";

const body = z.object({
  userId: z.string().uuid(),
  guardianName: z.string().trim().min(2).max(120),
  guardianContact: z.string().trim().min(4).max(160),
  method: z.string().trim().min(3).max(120),
});

/** Records that a parent or guardian agreed (required for students under 16 under Rwanda's data protection law). */
export const POST = route(async (req) => {
  const user = await requireUser();
  requireRole(user, "admin", "lecturer");
  const input = body.parse(await readJson(req));
  const sql = db();
  const [student] = await sql`select id from users where id = ${input.userId} and institution_id = ${user.institutionId} and role = 'student'`;
  if (!student) throw notFound("Student not found.");
  await sql.begin(async (tx) => {
    await tx`insert into guardian_consents (user_id, guardian_name, guardian_contact, method, recorded_by)
      values (${input.userId}, ${input.guardianName}, ${input.guardianContact}, ${input.method}, ${user.id})`;
    await tx`update users set guardian_consent_at = now() where id = ${input.userId}`;
  });
  await audit(user, "guardian_consent.record", { studentId: input.userId });
  return Response.json({ ok: true });
});
