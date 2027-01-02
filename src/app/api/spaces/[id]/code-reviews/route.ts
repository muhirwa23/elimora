import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { route } from "@/lib/http";
import { ensureCodeReviewSchema } from "@/lib/schema-0027";

type Count = { name: string; n: number };
interface Row { studySetId: string; title: string; step: string; reviews: number; students: number; kinds: Count[] | null; failing: Count[] | null }

/**
 * For the course's lecturers: per code lab, how often students asked for a review, how many students, the most
 * common kinds of issue and the lesson's tests that failed most. Counts only, never a student's code or name.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/code-reviews">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await requireManage(user, id);
  await ensureCodeReviewSchema();
  // Names go in as values, not JSON keys, so the camelCase transform leaves a test like sum_list([1, 2]) as written.
  const rows = await db()<Row[]>`
    with mine as (
      select r.* from code_reviews r join study_sets s on s.id = r.study_set_id
      join space_members m on m.space_id = s.space_id and m.user_id = r.user_id and m.role = 'student'
      where s.space_id = ${id} and r.review is not null
    )
    select r.study_set_id, s.title, r.step, count(*)::int as reviews, count(distinct r.user_id)::int as students,
           (select jsonb_agg(jsonb_build_object('name', k, 'n', n) order by n desc, k) from (select i->>'kind' as k, count(*)::int as n from mine r2, jsonb_array_elements(r2.review->'issues') i
              where r2.study_set_id = r.study_set_id and r2.step = r.step group by 1 order by 2 desc, 1 limit 3) x) as kinds,
           (select jsonb_agg(jsonb_build_object('name', c, 'n', n) order by n desc, c) from (select c, count(*)::int as n from mine r3, jsonb_array_elements_text(r3.failing) c
              where r3.study_set_id = r.study_set_id and r3.step = r.step and c <> '' group by 1 order by 2 desc, 1 limit 3) y) as failing
    from mine r join study_sets s on s.id = r.study_set_id
    group by r.study_set_id, s.title, r.step order by count(*) desc limit 20`;
  return Response.json({ labs: rows.map((r) => ({ studySetId: r.studySetId, title: r.title, step: r.step, reviews: r.reviews, students: r.students, kinds: r.kinds ?? [], failing: r.failing ?? [] })) });
});
