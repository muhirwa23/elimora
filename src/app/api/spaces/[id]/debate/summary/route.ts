import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";
import { debateSpace } from "@/lib/debate/store";

interface Row { ownMotion: boolean; motionId: string | null; motion: string | null; sessions: number; students: number; levels: { criterion: string; level: string; n: number }[] | null }

/**
 * For the course's lecturers: per motion, finished sessions, how many students, and how many reached each level on
 * each criterion. Students' own motions are counted together, without their wording. Counts only, students only:
 * never a transcript, a quote or a name.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/debate/summary">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await debateSpace(user, id);
  if (access !== "manage") throw forbidden("Only the course's lecturers can see this.");
  const rows = await db()<Row[]>`
    with done as (
      select d.*, coalesce(d.motion_id::text, case when d.own_motion then 'own' else 'removed:' || d.motion_text end) as k
      from debate_sessions d join space_members m on m.space_id = d.space_id and m.user_id = d.user_id and m.role = 'student'
      where d.space_id = ${id} and d.status = 'finished' and d.feedback is not null
    )
    select bool_or(d.own_motion) as own_motion, (array_agg(d.motion_id))[1] as motion_id,
           case when bool_or(d.own_motion) then null else coalesce((select text from debate_motions where id = (array_agg(d.motion_id))[1]), min(d.motion_text)) end as motion,
           count(*)::int as sessions, count(distinct d.user_id)::int as students,
           (select jsonb_agg(jsonb_build_object('criterion', c, 'level', l, 'n', n)) from (
              select x->>'id' as c, x->>'level' as l, count(*)::int as n from done d2, jsonb_array_elements(d2.feedback->'criteria') x
              where d2.k = d.k group by 1, 2) y) as levels
    from done d group by d.k order by count(*) desc limit 50`;
  return Response.json({
    motions: rows.map((r) => ({ motionId: r.motionId, motion: r.ownMotion ? "Students' own motions" : r.motionId ? r.motion : `${r.motion ?? "A motion"} (removed)`, sessions: r.sessions, students: r.students, levels: r.levels ?? [] })),
  });
});
