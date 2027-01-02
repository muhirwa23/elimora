import { db } from "@/lib/db";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { ensureSafetySchema } from "@/lib/schema-0025";

/** For the Algojua team: flag counts per week and category, to tune the checks. Never any text or names. */
export const GET = route(async () => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  await ensureSafetySchema();
  const rows = await db()`
    select date_trunc('week', created_at)::date as week, category, severity, detector, status, count(*)::int as n
    from safety_flags where created_at > now() - interval '26 weeks'
    group by 1, 2, 3, 4, 5 order by 1 desc, 2`;
  return Response.json({ rows });
});
