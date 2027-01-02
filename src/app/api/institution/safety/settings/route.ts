import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { canReviewSafety, safetyContactIds } from "@/lib/safety/people";

/** The safety contacts, and the staff who could be one. Any staff member may read who their safety contacts are. */
export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const contacts = await safetyContactIds(m.institutionId);
  const staff = await db()`
    select u.id, u.name, u.email, m.role from memberships m join users u on u.id = m.user_id
    where m.institution_id = ${m.institutionId} and m.status = 'active' and m.role not in ('student', 'contributor')
    order by lower(u.name) limit 500`;
  return Response.json({
    contacts,
    staff,
    kind: m.institutionKind,
    canEdit: m.role === "owner" || m.role === "admin",
    canReview: await canReviewSafety(user, m),
  });
});

const body = z.object({ contacts: z.array(z.string().uuid()).max(10) });

/** Owners and admins choose up to 10 safety contacts from active staff. */
export const PUT = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { institution: ["update"] });
  const input = body.parse(await readJson(req));
  const ids = [...new Set(input.contacts)];
  const sql = db();
  const ok = ids.length
    ? await sql<{ userId: string }[]>`select user_id from memberships where institution_id = ${m.institutionId} and status = 'active' and role not in ('student', 'contributor') and user_id = any(${ids}::uuid[])`
    : [];
  if (ok.length !== ids.length) throw badRequest("Pick safety contacts from your active staff.");
  await sql`update institutions set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{safety}', coalesce(settings->'safety', '{}'::jsonb) || jsonb_build_object('contacts', ${sql.json(ids as never)}::jsonb))
    where id = ${m.institutionId}`;
  await audit(user, "safety.contacts_set", { count: ids.length }, m.institutionId);
  return Response.json({ ok: true, contacts: ids });
});
