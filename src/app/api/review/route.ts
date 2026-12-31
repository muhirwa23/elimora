import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { spaceLists } from "@/lib/views";
import { learnerCanSee } from "@/lib/access";

/**
 * Flashcards due now, across every space the student can see. New cards are offered after due ones. In a course
 * they learn in, only sets the lecturer has checked, or their own: never a classmate's unchecked set.
 */
export const GET = route(async () => {
  const user = await requireUser();
  const sql = db();
  const { staff, learn } = await spaceLists(user);
  const ok = db()`(s.space_id = any(${staff}::uuid[]) or (s.space_id = any(${learn}::uuid[]) and ${learnerCanSee(user.id)}
    and (s.approved_at is not null or s.created_by = ${user.id})))`;
  const due = await sql`
    select r.set_id, r.card_no, r.due_at, s.content->'cards'->r.card_no as card, s.space_id, d.title as document_title, d.id as document_id
    from card_reviews r join study_sets s on s.id = r.set_id join documents d on d.id = s.document_id
    where r.user_id = ${user.id} and r.due_at <= now() and ${ok}
    order by r.due_at limit 50`;
  const fresh = await sql`
    select s.id as set_id, gs.n::int as card_no, s.content->'cards'->gs.n::int as card, s.space_id, d.title as document_title, d.id as document_id
    from study_sets s
    join documents d on d.id = s.document_id
    cross join lateral generate_series(0, jsonb_array_length(coalesce(s.content->'cards','[]'::jsonb)) - 1) as gs(n)
    where s.kind = 'flashcards' and s.status = 'ready' and ${ok}
      and not exists (select 1 from card_reviews r where r.user_id = ${user.id} and r.set_id = s.id and r.card_no = gs.n)
    order by s.created_at, gs.n limit ${Math.max(0, 20 - due.length)}`;
  const [next] = await sql`select min(due_at) as next_due_at from card_reviews where user_id = ${user.id} and due_at > now()`;
  return Response.json({ due, fresh, nextDueAt: next?.nextDueAt ?? null });
});
