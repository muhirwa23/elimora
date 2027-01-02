import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { requireSafetyReviewer } from "@/lib/safety/review";

const body = z.object({ userId: z.string().uuid(), days: z.union([z.literal(1), z.literal(7), z.null()]), flagId: z.string().uuid().nullish() });

/** Pauses a student's AI tutor for a day, a week, or until a staff member lifts it. Reading course files stays open. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const m = await requireSafetyReviewer(user);
  const input = body.parse(await readJson(req));
  const sql = db();
  const [student] = await sql`select 1 from memberships where institution_id = ${m.institutionId} and user_id = ${input.userId} and role = 'student'`;
  if (!student) throw badRequest("That student isn't in your institution.");
  const until = input.days ? new Date(Date.now() + input.days * 86_400_000) : null;
  await sql`insert into tutor_pauses (user_id, institution_id, until, flag_id, created_by)
    values (${input.userId}, ${m.institutionId}, ${until}, ${input.flagId ?? null}, ${user.id})
    on conflict (user_id, institution_id) do update set until = excluded.until, flag_id = excluded.flag_id, created_by = excluded.created_by,
      created_at = now(), appeal_text = null, appeal_at = null`;
  await audit(user, "safety.tutor_paused", { studentId: input.userId, days: input.days, flagId: input.flagId ?? null }, m.institutionId);
  return Response.json({ ok: true, until });
});
