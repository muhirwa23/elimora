import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { createCode } from "@/lib/tenancy";

export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { code: ["create"] });
  const codes = await db()`
    select c.id, c.code, c.label, c.purpose, c.course_id, s.name as course_name, c.max_uses, c.uses, c.expires_at, c.revoked_at, c.created_at,
      (select count(*)::int from code_redemptions r where r.code_id = c.id) as redemptions,
      case when c.revoked_at is not null then 'revoked' when c.expires_at < now() then 'expired'
           when c.max_uses is not null and c.uses >= c.max_uses then 'used_up' else 'active' end as state
    from enrollment_codes c left join spaces s on s.id = c.course_id
    where c.institution_id = ${m.institutionId} order by c.created_at desc`;
  return Response.json({ codes });
});

const body = z.object({
  label: z.string().trim().min(2).max(80),
  purpose: z.enum(["student", "sponsored"]).default("student"),
  courseId: z.string().uuid().nullable().optional(),
  maxUses: z.coerce.number().int().min(1).max(100000).nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const POST = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const input = body.parse(await readJson(req));
  return Response.json(await createCode(user, m.institutionId, input));
});
