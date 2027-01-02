import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { requireSafetyReviewer } from "@/lib/safety/review";

const query = z.object({
  status: z.enum(["open", "handled", "cleared", "all"]).default("open"),
  severity: z.enum(["urgent", "notice", "all"]).default("all"),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});
const PER_PAGE = 50;

/** Flags in the reviewer's institution, urgent first among the open ones, then newest first. No message text here. */
export const GET = route(async (req) => {
  const user = await requireUser();
  const m = await requireSafetyReviewer(user);
  const p = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const rows = await db()`
    select f.id, f.created_at, f.category, f.severity, f.status, f.source, f.detector, f.confidence, f.first_viewed_at,
           u.name as student_name, s.name as course_name,
           count(*) over () as total
    from safety_flags f join users u on u.id = f.user_id left join spaces s on s.id = f.space_id
    where f.institution_id = ${m.institutionId}
      and (${p.status} = 'all' or f.status = ${p.status})
      and (${p.severity} = 'all' or f.severity = ${p.severity})
    order by (f.status = 'open' and f.severity = 'urgent') desc, f.created_at desc
    limit ${PER_PAGE} offset ${p.page * PER_PAGE}`;
  const [counts] = await db()<{ openUrgent: number; openNotice: number }[]>`
    select count(*) filter (where severity = 'urgent')::int as open_urgent, count(*) filter (where severity = 'notice')::int as open_notice
    from safety_flags where institution_id = ${m.institutionId} and status = 'open'`;
  const total = rows.length ? Number(rows[0].total) : 0;
  return Response.json({ flags: rows.map(({ total: _t, ...r }) => (void _t, r)), total, perPage: PER_PAGE, counts });
});
