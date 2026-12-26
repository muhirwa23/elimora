import { z } from "zod";
import { db } from "@/lib/db";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { licenceSummary } from "@/lib/licensing";
import { sendMail } from "@/lib/mail";

async function institution(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [i] = await db()`select id, name, kind, slug, status, created_at from institutions where id = ${id}`;
  if (!i) throw notFound("Institution not found.");
  return i;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/platform/institutions/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  requirePlatformAdmin(user);
  const inst = await institution(id);
  const sql = db();
  const [counts] = await sql`select
      (select count(*)::int from memberships where institution_id = ${id} and role = 'student' and status = 'active') as students,
      (select count(*)::int from memberships where institution_id = ${id} and role <> 'student' and status = 'active') as staff,
      (select count(*)::int from spaces where institution_id = ${id} and kind = 'class' and status = 'active') as courses,
      (select count(*)::int from documents d join spaces s on s.id = d.space_id where s.institution_id = ${id}) as materials,
      (select count(distinct user_id)::int from institution_activity where institution_id = ${id} and day > current_date - 7) as active7,
      (select count(distinct user_id)::int from institution_activity where institution_id = ${id} and day > current_date - 30) as active30`;
  const admins = await sql`select u.name, u.email, m.role from memberships m join users u on u.id = m.user_id
    where m.institution_id = ${id} and m.role in ('owner','admin') and m.status = 'active' order by m.role desc, lower(u.name)`;
  const requests = await sql`select r.id, r.seats, r.message, r.status, r.response, r.created_at, r.handled_at, u.name as requested_by, u.email as requested_by_email
    from licence_requests r left join users u on u.id = r.requested_by where r.institution_id = ${id} order by r.created_at desc limit 20`;
  return Response.json({ institution: inst, counts, admins, requests, ...(await licenceSummary(id)) });
});

const body = z.object({ status: z.enum(["active", "suspended"]), reason: z.string().trim().max(500).optional() });

/** Suspends or reactivates a whole institution: while suspended nobody there can sign in to it, join it or use its courses. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/platform/institutions/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  requirePlatformAdmin(user);
  const inst = await institution(id);
  const { status, reason } = body.parse(await readJson(req));
  if (inst.status === status) return Response.json({ ok: true });
  await db()`update institutions set status = ${status} where id = ${id}`;
  await audit(user, `platform.institution_${status}`, { reason: reason ?? null }, id);
  const admins = await db()<{ email: string }[]>`select u.email from memberships m join users u on u.id = m.user_id
    where m.institution_id = ${id} and m.role in ('owner','admin') and m.status = 'active'`;
  const text = status === "suspended"
    ? `Algojua has paused ${inst.name}'s account.${reason ? ` Reason: ${reason}` : ""} Students and staff can't use its courses until it is reactivated. Reply to this email to talk to us.`
    : `${inst.name}'s Algojua account is active again. Students and staff can use its courses.`;
  for (const a of admins) await sendMail(a.email, status === "suspended" ? `${inst.name} is paused on Algojua` : `${inst.name} is active again on Algojua`, text, "notice").catch(() => {});
  return Response.json({ ok: true });
});

const removeBody = z.object({ confirmName: z.string().trim().min(1).max(200) });

/**
 * Deletes an organisation for good: its courses, material, memberships, codes, licences and activity go with it.
 * People's own accounts and personal libraries stay. Meant for test organisations; the team types the
 * organisation's name to confirm. The record of the deletion is kept in the platform audit log.
 */
export const DELETE = route(async (req, ctx: RouteContext<"/api/platform/institutions/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  requirePlatformAdmin(user);
  const inst = await institution(id);
  const { confirmName } = removeBody.parse(await readJson(req));
  if (confirmName.toLowerCase() !== String(inst.name).trim().toLowerCase()) throw badRequest(`Type the organisation's name, ${inst.name}, to confirm.`);
  const sql = db();
  const removed = await sql.begin(async (tx) => {
    const [counts] = await tx<{ students: number; staff: number; courses: number }[]>`select
        (select count(*)::int from memberships where institution_id = ${id} and role = 'student') as students,
        (select count(*)::int from memberships where institution_id = ${id} and role <> 'student') as staff,
        (select count(*)::int from spaces where institution_id = ${id}) as courses`;
    await tx`delete from institutions where id = ${id}`;
    return counts;
  });
  // Kept outside the organisation (institution_id null), so the record survives the organisation itself.
  await audit(user, "platform.institution_delete", { institutionId: id, name: inst.name, ...removed });
  return Response.json({ ok: true, removed });
});
