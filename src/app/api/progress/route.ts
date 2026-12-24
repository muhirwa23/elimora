import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { streak } from "@/lib/learning";

export const GET = route(async () => {
  const user = await requireUser();
  const sql = db();
  const mastery = await sql`
    select m.space_id, s.name as space_name, m.concept, m.score, m.evidence, m.updated_at
    from mastery m join spaces s on s.id = m.space_id where m.user_id = ${user.id} order by s.name, m.score`;
  const attempts = await sql`
    select a.id, a.score, a.max_score, a.submitted_at, coalesce(e.title, st.title) as title, a.exam_id, a.set_id
    from attempts a left join exams e on e.id = a.exam_id left join study_sets st on st.id = a.set_id
    where a.user_id = ${user.id} and a.submitted_at is not null order by a.submitted_at desc limit 20`;
  const days = await sql`select day, events from activity_days where user_id = ${user.id} and day > now() - interval '84 days' order by day`;
  const [cards] = await sql`select count(*)::int as reviewed, count(*) filter (where due_at <= now())::int as due from card_reviews where user_id = ${user.id}`;
  return Response.json({ mastery, attempts, days, cards, streak: await streak(user.id) });
});
