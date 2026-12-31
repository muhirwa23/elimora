import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { route } from "@/lib/http";
import { courseCode } from "@/lib/tenancy";
import { logStudentView } from "@/lib/privacy/access-log";

/** The lecturer's view of a class: who is active, what they ask, which concepts are weak. */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/dashboard">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  // Names, emails, consent and students' own questions are shown, so the look is recorded first.
  await logStudentView(user, { spaceId: id, institutionId: space.institutionId, what: "course questions" });
  const sql = db();
  const students = await sql`
    select u.id, u.name, u.email, u.needs_guardian_consent, u.guardian_consent_at,
      (select max(day) from activity_days a where a.user_id = u.id) as last_active,
      (select count(*)::int from activity_days a where a.user_id = u.id and a.day > now() - interval '7 days') as active_days_7,
      (select avg(score) from mastery m where m.user_id = u.id and m.space_id = ${id}) as mastery,
      (select count(*)::int from messages msg join chats c on c.id = msg.chat_id where c.user_id = u.id and c.space_id = ${id} and msg.role = 'user') as questions,
      (select avg(score / nullif(max_score, 0)) from attempts t where t.user_id = u.id and t.space_id = ${id} and t.submitted_at is not null) as avg_score
    from space_members sm join users u on u.id = sm.user_id
    where sm.space_id = ${id} and sm.role = 'student' order by u.name`;
  const concepts = await sql`
    select concept, avg(score) as score, count(*)::int as students, sum(evidence)::int as evidence
    from mastery where space_id = ${id} group by concept order by avg(score) asc limit 40`;
  const questions = await sql`
    select msg.content, msg.created_at, d.title as document_title
    from messages msg join chats c on c.id = msg.chat_id left join documents d on d.id = c.document_id
    join space_members sm on sm.user_id = c.user_id and sm.space_id = c.space_id and sm.role = 'student'
    where c.space_id = ${id} and msg.role = 'user' order by msg.created_at desc limit 40`;
  const pending = await sql`
    select st.id, st.kind, st.title, st.created_at, d.title as document_title, d.id as document_id
    from study_sets st join documents d on d.id = st.document_id
    where st.space_id = ${id} and st.status = 'ready' and st.approved_at is null order by st.created_at desc`;
  const [usage] = await sql`
    select coalesce(sum(prompt_tokens), 0)::bigint as prompt_tokens, coalesce(sum(completion_tokens), 0)::bigint as completion_tokens, count(*)::int as calls
    from ai_usage u join space_members sm on sm.user_id = u.user_id and sm.space_id = ${id}
    where u.created_at > now() - interval '30 days'`;
  const now = Date.now();
  const behind = students.filter((s) => {
    const inactive = !s.lastActive || now - new Date(s.lastActive).getTime() > 7 * 864e5;
    return inactive || (s.mastery !== null && Number(s.mastery) < 0.5) || (s.avgScore !== null && Number(s.avgScore) < 0.5);
  });
  return Response.json({ space: { id: space.id, name: space.name, joinCode: await courseCode(space.id) }, students, concepts, questions, pending, behind: behind.map((b) => b.id), usage });
});
