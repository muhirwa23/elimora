import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { requireSafetyReviewer } from "@/lib/safety/review";

/** One flag with its frozen context. Every look is recorded in the activity log. */
export const GET = route(async (_req, ctx: RouteContext<"/api/institution/safety/flags/[id]">) => {
  const user = await requireUser();
  const m = await requireSafetyReviewer(user);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const sql = db();
  const [flag] = await sql`
    select f.id, f.created_at, f.category, f.severity, f.status, f.source, f.detector, f.confidence, f.excerpt, f.context,
           f.review_note, f.reviewed_at, r.name as reviewed_by_name, f.user_id as student_id, u.name as student_name, u.email as student_email,
           s.id as course_id, s.name as course_name,
           (select jsonb_build_object('until', p.until, 'appealText', p.appeal_text, 'appealAt', p.appeal_at) from tutor_pauses p
              where p.user_id = f.user_id and p.institution_id = f.institution_id and (p.until is null or p.until > now())) as pause
    from safety_flags f join users u on u.id = f.user_id left join spaces s on s.id = f.space_id left join users r on r.id = f.reviewed_by
    where f.id = ${id} and f.institution_id = ${m.institutionId}`;
  if (!flag) throw notFound("Flag not found.");
  await sql`update safety_flags set first_viewed_at = coalesce(first_viewed_at, now()) where id = ${id}`;
  await audit(user, "safety.flag_viewed", { flagId: id, studentId: flag.studentId }, m.institutionId);
  const [others] = await sql<{ n: number }[]>`select count(*)::int as n from safety_flags where user_id = ${flag.studentId} and institution_id = ${m.institutionId} and id <> ${id}`;
  return Response.json({ flag, otherFlags: others?.n ?? 0 });
});

const body = z.object({ status: z.enum(["handled", "cleared"]), note: z.string().trim().max(2000).optional() });

/** Clear (a false alarm) or mark handled (what was done is required). */
export const PATCH = route(async (req, ctx: RouteContext<"/api/institution/safety/flags/[id]">) => {
  const user = await requireUser();
  const m = await requireSafetyReviewer(user);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const input = body.parse(await readJson(req));
  if (input.status === "handled" && (input.note ?? "").length < 3) throw badRequest("Write a short note on what you did.");
  const [row] = await db()`update safety_flags set status = ${input.status}, review_note = ${input.note ?? null}, reviewed_by = ${user.id}, reviewed_at = now()
    where id = ${id} and institution_id = ${m.institutionId} returning id, user_id`;
  if (!row) throw notFound("Flag not found.");
  await audit(user, `safety.flag_${input.status}`, { flagId: id, studentId: row.userId }, m.institutionId);
  return Response.json({ ok: true });
});
