import { createEmptyCard, fsrs, Rating, type Card, type Grade } from "ts-fsrs";
import { db } from "./db";

const scheduler = fsrs({ enable_fuzz: true, request_retention: 0.9 });

export type ReviewGrade = "again" | "hard" | "good" | "easy";
const GRADES: Record<ReviewGrade, Grade> = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
const MASTERY_SIGNAL: Record<ReviewGrade, number> = { again: 0, hard: 0.6, good: 0.9, easy: 1 };

function reviveCard(state: Record<string, unknown> | null): Card {
  if (!state) return createEmptyCard(new Date());
  return {
    ...(state as unknown as Card),
    due: new Date(state.due as string),
    last_review: state.last_review ? new Date(state.last_review as string) : undefined,
  } as Card;
}

/** Schedules the next review of one flashcard with FSRS and feeds the concept's mastery. */
export async function reviewCard(opts: { userId: string; spaceId: string; setId: string; cardNo: number; grade: ReviewGrade; concept: string }) {
  const sql = db();
  const [row] = await sql<{ state: Record<string, unknown> }[]>`
    select state from card_reviews where user_id = ${opts.userId} and set_id = ${opts.setId} and card_no = ${opts.cardNo}`;
  const now = new Date();
  const { card } = scheduler.next(reviveCard(row?.state ?? null), now, GRADES[opts.grade]);
  await sql`
    insert into card_reviews (user_id, set_id, card_no, state, due_at, reps, lapses, updated_at)
    values (${opts.userId}, ${opts.setId}, ${opts.cardNo}, ${sql.json(card as never)}, ${card.due}, ${card.reps}, ${card.lapses}, now())
    on conflict (user_id, set_id, card_no) do update
      set state = excluded.state, due_at = excluded.due_at, reps = excluded.reps, lapses = excluded.lapses, updated_at = now()`;
  await updateMastery(opts.userId, opts.spaceId, opts.concept, MASTERY_SIGNAL[opts.grade], 0.5);
  return { due: card.due };
}

/**
 * Mastery is a 0..1 moving estimate per concept. Quiz and exam answers count more than flashcard ratings.
 */
export async function updateMastery(userId: string, spaceId: string, concept: string, signal: number, weight = 1) {
  const c = (concept || "General").trim().slice(0, 120) || "General";
  const rate = 0.35 * weight;
  await db()`
    insert into mastery (user_id, space_id, concept, score, evidence, updated_at)
    values (${userId}, ${spaceId}, ${c}, ${0.5 + (signal - 0.5) * 0.6}, 1, now())
    on conflict (user_id, space_id, concept) do update
      set score = mastery.score + (${signal} - mastery.score) * least(0.6, ${rate} + 0.5 / (mastery.evidence + 1)),
          evidence = mastery.evidence + 1, updated_at = now()`;
}

/** Weeks in a row with at least two study days (the student's streak). */
export async function streak(userId: string): Promise<{ weeks: number; daysThisWeek: number; goal: number }> {
  const rows = await db()<{ week: string; days: number }[]>`
    select to_char(date_trunc('week', day), 'YYYY-MM-DD') as week, count(*)::int as days
    from activity_days where user_id = ${userId} and day > now() - interval '400 days'
    group by 1 order by 1 desc`;
  const goal = 2;
  const thisWeek = new Date();
  const monday = new Date(Date.UTC(thisWeek.getUTCFullYear(), thisWeek.getUTCMonth(), thisWeek.getUTCDate() - ((thisWeek.getUTCDay() + 6) % 7)));
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const byWeek = new Map(rows.map((r) => [r.week, r.days]));
  const daysThisWeek = byWeek.get(key(monday)) ?? 0;
  let weeks = daysThisWeek >= goal ? 1 : 0;
  const cursor = new Date(monday);
  for (;;) {
    cursor.setUTCDate(cursor.getUTCDate() - 7);
    if ((byWeek.get(key(cursor)) ?? 0) >= goal) weeks++;
    else break;
  }
  return { weeks, daysThisWeek, goal };
}
