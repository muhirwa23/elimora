import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { providerFor } from "@/lib/ai/provider";
import { debateSpace } from "@/lib/debate/store";
import { checkMotion } from "@/lib/debate/ai";
import { motionInput, settingsInput } from "@/lib/debate/schemas";
import { SESSIONS_PER_DAY } from "@/lib/debate/text";

/**
 * The course's debate motions. Lecturers see all of them, with the motion check's concern on any it doubts;
 * students see the ones they can start, whether they may write their own, their own recent sessions and how many
 * they can start today.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/debate/motions">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await debateSpace(user, id);
  const sql = db();
  const manage = access === "manage";
  const [settings] = await sql<{ allowStudentMotions: boolean }[]>`select allow_student_motions from debate_settings where space_id = ${id}`;
  const motions = manage
    ? await sql`select id, text, source_document_ids, warning, created_at from debate_motions where space_id = ${id} order by created_at desc`
    : await sql`select id, text, created_at from debate_motions where space_id = ${id} and warning is null order by created_at desc`;
  const sessions = await sql`
    select id, motion_text, side, rounds, status, created_at, feedback->'criteria' as criteria
    from debate_sessions where user_id = ${user.id} and space_id = ${id} order by created_at desc limit 10`;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from debate_sessions where user_id = ${user.id} and created_at > now() - interval '24 hours'`;
  return Response.json({ motions, allowStudentMotions: settings?.allowStudentMotions ?? false, manage, sessions, left: Math.max(0, SESSIONS_PER_DAY - n) });
});

/** A lecturer adds a motion. The motion check runs on it too: a doubtful one is saved with a warning and kept from students. */
export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/debate/motions">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await debateSpace(user, id);
  if (access !== "manage") throw forbidden("Only the course's lecturers can set motions.");
  const m = motionInput.parse(await readJson(req));
  await rateLimit(`debate-motion:${user.id}`, 30, 60 * 60_000);
  const sql = db();
  if (m.sourceDocumentIds.length) {
    const found = await sql`select id from documents where space_id = ${id} and id = any(${m.sourceDocumentIds}::uuid[])`;
    if (found.length !== new Set(m.sourceDocumentIds).size) throw badRequest("Pick files from this course.");
  }
  const check = await checkMotion(await providerFor(space.institutionId), { institutionId: space.institutionId, userId: user.id }, m.text);
  const warning = check.ok
    ? null
    : check.by === "unavailable"
      ? "Algojua couldn't check this motion yet, so students can't start it. Delete it and add it again later."
      : `${check.reason} Students can't start this motion.`;
  const [row] = await sql`insert into debate_motions (space_id, text, source_document_ids, warning, created_by)
    values (${id}, ${m.text}, ${sql.json(m.sourceDocumentIds as never)}, ${warning}, ${user.id}) returning id, text, source_document_ids, warning, created_at`;
  await audit(user, "debate.motion_added", { spaceId: id, motionId: row.id, warned: !!warning }, space.institutionId);
  return Response.json({ motion: row });
});

/** A lecturer lets students write their own motions (each goes through the motion check) or stops it. */
export const PUT = route(async (req, ctx: RouteContext<"/api/spaces/[id]/debate/motions">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await debateSpace(user, id);
  if (access !== "manage") throw forbidden("Only the course's lecturers can change this.");
  const s = settingsInput.parse(await readJson(req));
  await db()`insert into debate_settings (space_id, allow_student_motions) values (${id}, ${s.allowStudentMotions})
    on conflict (space_id) do update set allow_student_motions = excluded.allow_student_motions, updated_at = now()`;
  return Response.json({ allowStudentMotions: s.allowStudentMotions });
});

/** A lecturer removes a motion. Students' sessions on it keep their own copy of its text. */
export const DELETE = route(async (req, ctx: RouteContext<"/api/spaces/[id]/debate/motions">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await debateSpace(user, id);
  if (access !== "manage") throw forbidden("Only the course's lecturers can remove motions.");
  const motionId = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(motionId)) throw badRequest("Which motion?");
  const gone = await db()`delete from debate_motions where id = ${motionId} and space_id = ${id} returning id`;
  if (!gone.length) throw notFound("Motion not found.");
  await audit(user, "debate.motion_removed", { spaceId: id, motionId }, space.institutionId);
  return Response.json({ ok: true });
});
