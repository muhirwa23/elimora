import { db } from "@/lib/db";
import { requireRole, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

export const GET = route(async () => {
  const user = await requireUser();
  requireRole(user, "admin");
  const sql = db();
  const members = await sql`select id, name, email, role, birth_year, needs_guardian_consent, guardian_consent_at, created_at
    from users where institution_id = ${user.institutionId} order by role, name`;
  const [usage] = await sql`select coalesce(sum(prompt_tokens),0)::bigint as prompt_tokens, coalesce(sum(completion_tokens),0)::bigint as completion_tokens, count(*)::int as calls
    from ai_usage where institution_id = ${user.institutionId} and created_at > now() - interval '30 days'`;
  return Response.json({ members, usage });
});
