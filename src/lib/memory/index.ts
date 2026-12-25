// Learner memory: what the tutor remembers about each student, per class and per idea, with the answer
// that each memory came from. See docs/LEARNER_MEMORY.md for the design and the privacy rules.
import { db } from "../db";
import type { Question } from "../study/schemas";
import { ensureMemorySchema } from "./schema";
import {
  applyOutcome,
  cleanLabel,
  conceptKey,
  describeMistake,
  learnerBlock,
  recallNow,
  relevance,
  RIGHT,
  scrub,
  statusOf,
  variantFor,
  WRONG,
  type AnswerValue,
  type ConceptState,
  type MemoryKind,
  type Pace,
  type Style,
  type TurnConcept,
} from "./core";

export { conceptKey } from "./core";

/** Memory never gets in the way of the work itself: a failure is logged and the request carries on. */
export async function safely<T>(what: string, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (err) {
    console.error(`memory: ${what} failed`, err);
    return undefined;
  }
}

const HOLDOUT = () => Math.max(0, Math.min(50, Number(process.env.MEMORY_HOLDOUT_PERCENT ?? 0) || 0));

export interface Profile {
  style: Style | null;
  pace: Pace | null;
  paused: boolean;
}

/**
 * Memory is kept only for someone allowed to use the AI tutor (a student under 16 needs a parent's consent
 * first) who hasn't paused it.
 */
export async function memoryState(userId: string): Promise<{ allowed: boolean; profile: Profile }> {
  await ensureMemorySchema();
  const [row] = await db()<{ needsGuardianConsent: boolean; guardianConsentAt: Date | null; style: Style | null; pace: Pace | null; paused: boolean | null }[]>`
    select u.needs_guardian_consent, u.guardian_consent_at, p.style, p.pace, p.paused
    from users u left join learner_profiles p on p.user_id = u.id where u.id = ${userId}`;
  if (!row) return { allowed: false, profile: { style: null, pace: null, paused: false } };
  const profile = { style: row.style, pace: row.pace, paused: Boolean(row.paused) };
  const consent = !row.needsGuardianConsent || Boolean(row.guardianConsentAt);
  return { allowed: consent && !profile.paused, profile };
}

export interface OutcomeItem {
  label: string;
  outcome: number; // 0..1
  kind: MemoryKind;
  weight?: number;
  mistake?: string | null;
  detail?: Record<string, unknown>;
  variant?: "personal" | "default" | "holdout" | null;
  source?: { type: string; id: string };
}

const EXPOSURE_TEXT: Record<string, string> = {
  reteach: "the tutor went over the exact mistake again",
  practice: "practising it with questions picked for them",
};

/** Records results for one student in one class. Returns false when memory is off for them. */
export async function recordOutcomes(userId: string, spaceId: string, items: OutcomeItem[]): Promise<boolean> {
  if (!items.length) return true;
  const { allowed } = await memoryState(userId);
  if (!allowed) return false;
  const sql = db();
  for (const it of items) {
    const label = cleanLabel(it.label);
    const key = conceptKey(label);
    const outcome = Math.max(0, Math.min(1, it.outcome));
    const mistake = outcome < RIGHT && it.mistake ? scrub(it.mistake, 240) : null;
    await sql.begin(async (tx) => {
      const [ev] = await tx<{ id: string }[]>`
        insert into learner_events (user_id, space_id, concept_key, label, kind, outcome, variant, detail, source_type, source_id)
        values (${userId}, ${spaceId}, ${key}, ${label}, ${it.kind}, ${outcome}, ${it.variant ?? null},
                ${tx.json({ ...(it.detail ?? {}), ...(mistake ? { mistake } : {}) } as never)}, ${it.source?.type ?? null}, ${it.source?.id ?? null})
        returning id`;
      const [prev] = await tx<(ConceptState & { lastSeenAt: Date | null })[]>`
        select mastery, attempts, correct, wrong, repeat_wrong, streak, last_outcome, interval_days, last_seen_at
        from learner_concepts where user_id = ${userId} and space_id = ${spaceId} and concept_key = ${key} for update`;
      const next = applyOutcome(
        prev ?? { mastery: 0.5, attempts: 0, correct: 0, wrong: 0, repeatWrong: 0, streak: 0, lastOutcome: null, intervalDays: 0 },
        outcome,
        it.weight ?? 1,
      );
      // A right answer after a mistake: was there a reteach or a personal practice in between? That is what helped.
      let helped: { text: string; id: string } | null = null;
      if (outcome >= RIGHT && next.wasWrongBefore && it.kind === "practice" && it.variant === "personal") {
        helped = { text: EXPOSURE_TEXT.practice, id: ev.id };
      } else if (outcome >= RIGHT && next.wasWrongBefore) {
        const [ex] = await tx<{ id: string; kind: string }[]>`
          select e.id, e.kind from learner_events e
          where e.user_id = ${userId} and e.space_id = ${spaceId} and e.concept_key = ${key} and e.id < ${ev.id}
            and e.variant = 'personal' and e.kind in ('reteach','practice')
            and e.created_at > coalesce((select max(w.created_at) from learner_events w where w.user_id = ${userId} and w.space_id = ${spaceId}
                  and w.concept_key = ${key} and w.id < ${ev.id} and w.outcome < ${WRONG}), '-infinity')
          order by e.id desc limit 1`;
        if (ex) helped = { text: EXPOSURE_TEXT[ex.kind] ?? ex.kind, id: ex.id };
      }
      await tx`
        insert into learner_concepts (user_id, space_id, concept_key, label, mastery, attempts, correct, wrong, repeat_wrong, streak,
          last_outcome, last_seen_at, interval_days, next_review_at, misconception, misconception_event_id, misconception_at, helped, helped_event_id, updated_at)
        values (${userId}, ${spaceId}, ${key}, ${label}, ${next.mastery}, ${next.attempts}, ${next.correct}, ${next.wrong}, ${next.repeatWrong}, ${next.streak},
          ${outcome}, now(), ${next.intervalDays}, now() + make_interval(secs => ${Math.round(next.dueInDays * 86400)}),
          ${mistake}, ${mistake ? ev.id : null}, ${mistake ? new Date() : null}, ${helped?.text ?? null}, ${helped?.id ?? null}, now())
        on conflict (user_id, space_id, concept_key) do update set
          label = excluded.label, mastery = excluded.mastery, attempts = excluded.attempts, correct = excluded.correct, wrong = excluded.wrong,
          repeat_wrong = excluded.repeat_wrong, streak = excluded.streak, last_outcome = excluded.last_outcome, last_seen_at = now(),
          interval_days = excluded.interval_days, next_review_at = excluded.next_review_at,
          misconception = coalesce(excluded.misconception, learner_concepts.misconception),
          misconception_event_id = coalesce(excluded.misconception_event_id, learner_concepts.misconception_event_id),
          misconception_at = coalesce(excluded.misconception_at, learner_concepts.misconception_at),
          helped = coalesce(excluded.helped, learner_concepts.helped),
          helped_event_id = coalesce(excluded.helped_event_id, learner_concepts.helped_event_id),
          updated_at = now()`;
    });
  }
  void purgeOld();
  return true;
}

export interface GradedQuestion {
  correct: boolean;
  score: number;
  max: number;
  feedback: string;
  concept: string;
}

/**
 * One quiz, exam or practice attempt becomes one memory per idea it tested: the average mark on that idea and
 * the first mistake made on it, linked to the attempt.
 */
export async function recordAttempt(
  userId: string,
  spaceId: string,
  kind: "quiz" | "exam" | "practice",
  questions: Question[],
  answers: Record<string, unknown>,
  results: GradedQuestion[],
  source: { type: string; id: string },
): Promise<boolean> {
  const by = new Map<string, { label: string; score: number; max: number; n: number; mistake: string | null; question: string | null }>();
  results.forEach((r, i) => {
    const q = questions[i];
    if (!q) return;
    const label = cleanLabel(r.concept || q.concept);
    const key = conceptKey(label);
    const c = by.get(key) ?? { label, score: 0, max: 0, n: 0, mistake: null, question: null };
    c.score += r.score;
    c.max += r.max || 1;
    c.n++;
    if (!c.mistake && r.max && r.score / r.max < RIGHT) {
      c.mistake = describeMistake(q, answers[String(i)] as AnswerValue, r.feedback);
      c.question = scrub(q.prompt, 160);
    }
    by.set(key, c);
  });
  return recordOutcomes(
    userId,
    spaceId,
    [...by.values()].map((c) => ({
      label: c.label,
      outcome: c.max ? c.score / c.max : 0,
      kind,
      mistake: c.mistake,
      detail: { questions: c.n, ...(c.question ? { question: c.question } : {}) },
      variant: kind === "practice" ? "personal" : null,
      source,
    })),
  );
}

interface ConceptRow {
  conceptKey: string;
  label: string;
  mastery: number;
  attempts: number;
  correct: number;
  wrong: number;
  repeatWrong: number;
  lastOutcome: number | null;
  lastSeenAt: Date | null;
  intervalDays: number;
  nextReviewAt: Date | null;
  misconception: string | null;
  misconceptionEventId: string | null;
  misconceptionAt: Date | null;
  helped: string | null;
  asked: number;
}

async function concepts(userId: string, spaceId: string, limit = 120): Promise<ConceptRow[]> {
  return db()<ConceptRow[]>`
    select concept_key, label, mastery, attempts, correct, wrong, repeat_wrong, last_outcome, last_seen_at, interval_days, next_review_at,
      misconception, misconception_event_id, misconception_at, helped, asked
    from learner_concepts where user_id = ${userId} and space_id = ${spaceId}
    order by updated_at desc limit ${limit}`;
}

const isDue = (c: ConceptRow, now = new Date()) => c.attempts > 0 && c.nextReviewAt !== null && new Date(c.nextReviewAt) <= now;

export interface TurnMemory {
  block: string;
  /** Ideas this turn is about, to log as exposures once the answer is saved. */
  touched: { key: string; label: string; variant: "personal" | "holdout"; reteach: boolean }[];
}

/**
 * What the tutor gets for one chat or lesson question: only the remembered ideas that touch it, so the prompt stays
 * small. Nothing (and no cost) when memory is off or nothing matches.
 */
export async function memoryForTurn(userId: string, spaceId: string, question: string): Promise<TurnMemory> {
  const { allowed, profile } = await memoryState(userId);
  if (!allowed) return { block: "", touched: [] };
  const all = await concepts(userId, spaceId);
  const now = new Date();
  const scored = all
    .map((c) => ({ c, r: relevance(question, c) }))
    .filter((x) => x.r >= 0.34)
    .sort((a, b) => b.r - a.r || a.c.mastery - b.c.mastery)
    .slice(0, 3);
  const holdout = HOLDOUT();
  const touched: TurnMemory["touched"] = [];
  const shown: TurnConcept[] = [];
  for (const { c } of scored) {
    const variant = variantFor(userId, c.conceptKey, holdout);
    const reteach = c.lastOutcome !== null && c.lastOutcome < WRONG && Boolean(c.misconception);
    touched.push({ key: c.conceptKey, label: c.label, variant, reteach });
    if (variant === "holdout") continue;
    shown.push({
      key: c.conceptKey,
      label: c.label,
      mastery: recallNow(c.mastery, c.lastSeenAt ? new Date(c.lastSeenAt) : null, c.intervalDays, now),
      lastOutcome: c.lastOutcome,
      misconception: c.misconception,
      helped: c.helped,
      attempts: c.attempts,
      due: isDue(c, now),
    });
  }
  return { block: learnerBlock(shown, profile), touched };
}

/** After an answer that used memory: one exposure per idea (a reteach when it targeted a mistake), linked to the message. */
export async function recordTurn(userId: string, spaceId: string, turn: TurnMemory, source: { type: string; id: string }): Promise<void> {
  if (!turn.touched.length) return;
  const sql = db();
  for (const t of turn.touched) {
    await sql`insert into learner_events (user_id, space_id, concept_key, label, kind, outcome, variant, source_type, source_id)
      values (${userId}, ${spaceId}, ${t.key}, ${t.label}, ${t.reteach ? "reteach" : "chat"}, null, ${t.variant}, ${source.type}, ${source.id})`;
    await sql`update learner_concepts set asked = asked + 1 where user_id = ${userId} and space_id = ${spaceId} and concept_key = ${t.key}`;
  }
}

export interface Recap {
  due: { key: string; label: string; status: string }[];
  mistake: { key: string; label: string; text: string } | null;
  strong: number;
  total: number;
  paused: boolean;
}

/** The short "since last time" note when a student opens a chat. Read from memory only, no AI. */
export async function recap(userId: string, spaceId: string): Promise<Recap> {
  const { allowed, profile } = await memoryState(userId);
  if (!allowed) return { due: [], mistake: null, strong: 0, total: 0, paused: profile.paused };
  const all = await concepts(userId, spaceId);
  const now = new Date();
  const due = all
    .filter((c) => isDue(c, now))
    .sort((a, b) => a.mastery - b.mastery)
    .slice(0, 5)
    .map((c) => ({ key: c.conceptKey, label: c.label, status: statusOf(c) }));
  const wrong = all
    .filter((c) => c.lastOutcome !== null && c.lastOutcome < WRONG && c.misconception)
    .sort((a, b) => new Date(b.misconceptionAt ?? 0).getTime() - new Date(a.misconceptionAt ?? 0).getTime())[0];
  return {
    due,
    mistake: wrong ? { key: wrong.conceptKey, label: wrong.label, text: wrong.misconception! } : null,
    strong: all.filter((c) => statusOf(c) === "strong").length,
    total: all.filter((c) => c.attempts > 0).length,
    paused: false,
  };
}

/* ------------------------------------------------------------------ */
/* What the student can see and delete                                 */
/* ------------------------------------------------------------------ */

export interface StudentConcept {
  key: string;
  label: string;
  status: string;
  mastery: number;
  attempts: number;
  correct: number;
  wrong: number;
  due: boolean;
  nextReviewAt: string | null;
  lastSeenAt: string | null;
  mistake: string | null;
  helped: string | null;
  from: { kind: string; title: string | null; at: string } | null;
}

export async function studentMemory(userId: string): Promise<{ profile: Profile; allowed: boolean; spaces: { id: string; name: string; concepts: StudentConcept[] }[] }> {
  const { allowed, profile } = await memoryState(userId);
  const sql = db();
  const rows = await sql<(ConceptRow & { spaceId: string; spaceName: string; evKind: string | null; evSourceType: string | null; evSourceId: string | null; evAt: Date | null })[]>`
    select c.*, s.name as space_name, e.kind as ev_kind, e.source_type as ev_source_type, e.source_id as ev_source_id, e.created_at as ev_at
    from learner_concepts c join spaces s on s.id = c.space_id
    left join lateral (
      select kind, source_type, source_id, created_at from learner_events e
      where e.id = c.misconception_event_id
         or (c.misconception_event_id is null and e.user_id = c.user_id and e.space_id = c.space_id and e.concept_key = c.concept_key and e.outcome is not null)
      order by (e.id = c.misconception_event_id) desc, e.created_at desc limit 1) e on true
    where c.user_id = ${userId}
    order by s.name, c.mastery asc, c.label`;
  const titles = await sourceTitles(rows.map((r) => ({ type: r.evSourceType, id: r.evSourceId })));
  const now = new Date();
  const spaces = new Map<string, { id: string; name: string; concepts: StudentConcept[] }>();
  for (const r of rows) {
    const s = spaces.get(r.spaceId) ?? { id: r.spaceId, name: r.spaceName, concepts: [] };
    s.concepts.push({
      key: r.conceptKey,
      label: r.label,
      status: statusOf(r),
      mastery: Math.round(r.mastery * 100) / 100,
      attempts: r.attempts,
      correct: r.correct,
      wrong: r.wrong,
      due: isDue(r, now),
      nextReviewAt: r.nextReviewAt ? new Date(r.nextReviewAt).toISOString() : null,
      lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : null,
      mistake: r.misconception,
      helped: r.helped,
      from: r.evKind ? { kind: r.evKind, title: titles.get(`${r.evSourceType}:${r.evSourceId}`) ?? null, at: new Date(r.evAt!).toISOString() } : null,
    });
    spaces.set(r.spaceId, s);
  }
  return { profile, allowed, spaces: [...spaces.values()] };
}

async function sourceTitles(refs: { type: string | null; id: string | null }[]): Promise<Map<string, string>> {
  const sql = db();
  const out = new Map<string, string>();
  const ids = (t: string) => [...new Set(refs.filter((r) => r.type === t && r.id && /^[0-9a-f-]{36}$/i.test(r.id)).map((r) => r.id!))];
  const sets = ids("study_set");
  if (sets.length) for (const s of await sql<{ id: string; title: string }[]>`select id, title from study_sets where id = any(${sets})`) out.set(`study_set:${s.id}`, s.title);
  const attempts = ids("attempt");
  if (attempts.length) {
    for (const a of await sql<{ id: string; title: string | null }[]>`
      select a.id, coalesce(e.title, s.title) as title from attempts a left join exams e on e.id = a.exam_id left join study_sets s on s.id = a.set_id
      where a.id = any(${attempts})`) if (a.title) out.set(`attempt:${a.id}`, a.title);
  }
  return out;
}

/**
 * Deletes what the tutor remembers: one idea, or everything in a class, or everything. The concept scores
 * that feed the class progress view go too. Quiz and exam marks stay, because they are the class record.
 */
export async function forget(userId: string, scope: { spaceId?: string; key?: string }): Promise<number> {
  await ensureMemorySchema();
  const sql = db();
  const space = scope.spaceId ?? null;
  const key = scope.key ?? null;
  const gone = await sql`delete from learner_concepts where user_id = ${userId}
    and (${space}::uuid is null or space_id = ${space}::uuid) and (${key}::text is null or concept_key = ${key}::text) returning concept_key`;
  await sql`delete from learner_events where user_id = ${userId}
    and (${space}::uuid is null or space_id = ${space}::uuid) and (${key}::text is null or concept_key = ${key}::text)`;
  const mastery = await sql<{ spaceId: string; concept: string }[]>`select space_id, concept from mastery where user_id = ${userId}
    and (${space}::uuid is null or space_id = ${space}::uuid)`;
  const drop = mastery.filter((m) => !key || conceptKey(m.concept) === key);
  for (const m of drop) await sql`delete from mastery where user_id = ${userId} and space_id = ${m.spaceId} and concept = ${m.concept}`;
  return gone.length;
}

export async function setProfile(userId: string, patch: Partial<Profile>): Promise<Profile> {
  await ensureMemorySchema();
  const sql = db();
  const [cur] = await sql<Profile[]>`select style, pace, paused from learner_profiles where user_id = ${userId}`;
  const next: Profile = {
    style: patch.style !== undefined ? patch.style : (cur?.style ?? null),
    pace: patch.pace !== undefined ? patch.pace : (cur?.pace ?? null),
    paused: patch.paused !== undefined ? patch.paused : (cur?.paused ?? false),
  };
  await sql`insert into learner_profiles (user_id, style, pace, paused, updated_at) values (${userId}, ${next.style}, ${next.pace}, ${next.paused}, now())
    on conflict (user_id) do update set style = excluded.style, pace = excluded.pace, paused = excluded.paused, updated_at = now()`;
  return next;
}

/* ------------------------------------------------------------------ */
/* Practice what's due: questions picked from the class's own quizzes   */
/* ------------------------------------------------------------------ */

export interface PracticeItem {
  ref: string; // setId:index
  question: Question;
  concept: string;
  why: "due" | "mistake" | "weak" | "more";
}

/**
 * Picks up to `limit` questions from the class's ready quizzes, weighted to the student's ideas that are due,
 * got wrong last time, or weak; then other questions to fill. No AI call.
 */
export async function practiceItems(userId: string, spaceId: string, visibleDocs: string[] | undefined, limit = 8): Promise<PracticeItem[]> {
  const { allowed } = await memoryState(userId);
  const sql = db();
  const sets = await sql<{ id: string; documentId: string | null; content: { questions?: Question[] } }[]>`
    select id, document_id, content from study_sets
    where space_id = ${spaceId} and kind = 'quiz' and status = 'ready' and content is not null
      and (approved_at is not null or created_by = ${userId})
    order by created_at desc limit 30`;
  const pool: { ref: string; q: Question; key: string }[] = [];
  for (const s of sets) {
    if (visibleDocs && s.documentId && !visibleDocs.includes(s.documentId)) continue;
    (s.content?.questions ?? []).forEach((q, i) => pool.push({ ref: `${s.id}:${i}`, q, key: conceptKey(cleanLabel(q.concept)) }));
  }
  if (!pool.length) return [];
  const mine = allowed ? await concepts(userId, spaceId) : [];
  const now = new Date();
  const why = new Map<string, PracticeItem["why"]>();
  const rank = new Map<string, number>();
  for (const c of mine) {
    const w: PracticeItem["why"] | null =
      c.lastOutcome !== null && c.lastOutcome < WRONG ? "mistake" : isDue(c, now) ? "due" : c.mastery < 0.6 ? "weak" : null;
    if (!w) continue;
    why.set(c.conceptKey, w);
    rank.set(c.conceptKey, (w === "mistake" ? 0 : w === "due" ? 1 : 2) + c.mastery);
  }
  // Questions answered right in the last day are left out so practice doesn't repeat itself.
  const recent = new Set(
    (
      await sql<{ sourceId: string }[]>`select distinct source_id from learner_events
        where user_id = ${userId} and space_id = ${spaceId} and kind = 'practice' and outcome >= ${RIGHT} and created_at > now() - interval '1 day'`.catch(() => [])
    ).map((r) => r.sourceId),
  );
  const targets = [...rank.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  const picked: PracticeItem[] = [];
  const used = new Set<string>();
  const shuffle = <T,>(a: T[]) => a.map((x) => [Math.random(), x] as const).sort((p, q) => p[0] - q[0]).map(([, x]) => x);
  for (let round = 0; round < 2 && picked.length < limit; round++) {
    for (const key of targets) {
      if (picked.length >= limit) break;
      const q = shuffle(pool.filter((p) => p.key === key && !used.has(p.ref) && !recent.has(p.ref)))[0];
      if (!q) continue;
      used.add(q.ref);
      picked.push({ ref: q.ref, question: q.q, concept: cleanLabel(q.q.concept), why: why.get(key)! });
    }
  }
  const min = Math.min(limit, Math.max(5, picked.length));
  for (const q of shuffle(pool.filter((p) => !used.has(p.ref)))) {
    if (picked.length >= min) break;
    used.add(q.ref);
    picked.push({ ref: q.ref, question: q.q, concept: cleanLabel(q.q.concept), why: "more" });
  }
  return picked;
}

/** Looks up practice questions by reference, only from ready quizzes of this class that the student may see. */
export async function practiceQuestions(spaceId: string, refs: string[], visibleDocs: string[] | undefined, userId: string): Promise<Question[] | null> {
  const ids = [...new Set(refs.map((r) => r.split(":")[0]))];
  if (!ids.every((id) => /^[0-9a-f-]{36}$/i.test(id))) return null;
  const sets = await db()<{ id: string; documentId: string | null; content: { questions?: Question[] } }[]>`
    select id, document_id, content from study_sets where id = any(${ids}) and space_id = ${spaceId} and kind = 'quiz' and status = 'ready'
      and (approved_at is not null or created_by = ${userId})`;
  const byId = new Map(sets.filter((s) => !visibleDocs || !s.documentId || visibleDocs.includes(s.documentId)).map((s) => [s.id, s]));
  const out: Question[] = [];
  for (const r of refs) {
    const [id, idx] = r.split(":");
    const q = byId.get(id)?.content?.questions?.[Number(idx)];
    if (!q) return null;
    out.push(q);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* What the lecturer sees: their own class, ideas and common mistakes   */
/* ------------------------------------------------------------------ */

export async function classMemory(spaceId: string) {
  await ensureMemorySchema();
  const sql = db();
  const rows = await sql<{ conceptKey: string; label: string; students: number; struggling: number; avgMastery: number; repeatWrong: number; due: number }[]>`
    select c.concept_key, max(c.label) as label, count(*)::int as students,
      count(*) filter (where c.last_outcome < ${WRONG} or c.mastery < 0.45)::int as struggling,
      avg(c.mastery)::real as avg_mastery, sum(c.repeat_wrong)::int as repeat_wrong,
      count(*) filter (where c.next_review_at <= now() and c.attempts > 0)::int as due
    from learner_concepts c join space_members m on m.space_id = c.space_id and m.user_id = c.user_id and m.role = 'student'
    where c.space_id = ${spaceId} and c.attempts > 0
    group by c.concept_key order by count(*) filter (where c.last_outcome < ${WRONG} or c.mastery < 0.45) desc, avg(c.mastery) asc limit 40`;
  const mistakes = await sql<{ conceptKey: string; text: string; n: number }[]>`
    select c.concept_key, c.misconception as text, count(*)::int as n
    from learner_concepts c join space_members m on m.space_id = c.space_id and m.user_id = c.user_id and m.role = 'student'
    where c.space_id = ${spaceId} and c.misconception is not null and c.last_outcome < ${WRONG}
    group by c.concept_key, c.misconception order by count(*) desc limit 200`;
  const byKey = new Map<string, { text: string; students: number }[]>();
  for (const m of mistakes) {
    const list = byKey.get(m.conceptKey) ?? [];
    if (list.length < 3) list.push({ text: m.text, students: m.n });
    byKey.set(m.conceptKey, list);
  }
  return {
    concepts: rows.map((r) => ({ ...r, avgMastery: Math.round(r.avgMastery * 100) / 100, mistakes: byKey.get(r.conceptKey) ?? [] })),
    impact: await impact(spaceId),
  };
}

export interface ImpactGroup {
  /** Mistakes followed by another try on the same idea. */
  mistakes: number;
  /** Of those, the next try was wrong again. */
  repeated: number;
  repeatRate: number | null;
  /** Average change in mark from the mistake to the next try (0..1 scale). */
  gain: number | null;
}

/**
 * Does memory help? For every mistake that was followed by another try on the same idea, compare what happened
 * when a personal reteach or practice came in between against when none did (and against the comparison group,
 * when one is on).
 */
export async function impact(spaceId: string, userId?: string): Promise<{ personal: ImpactGroup; holdout: ImpactGroup; none: ImpactGroup; holdoutPercent: number }> {
  await ensureMemorySchema();
  const rows = await db()<{ grp: string; mistakes: number; repeated: number; gain: number | null }[]>`
    with outcomes as (
      select id, user_id, concept_key, outcome, created_at,
        lead(outcome) over w as next_outcome, lead(created_at) over w as next_at
      from learner_events
      where space_id = ${spaceId} and outcome is not null and (${userId ?? null}::uuid is null or user_id = ${userId ?? null}::uuid)
      window w as (partition by user_id, concept_key order by created_at, id)
    ), pairs as (
      select o.*,
        (select case when bool_or(x.variant = 'personal') then 'personal' when bool_or(x.variant = 'holdout') then 'holdout' else 'none' end
         from learner_events x where x.space_id = ${spaceId} and x.user_id = o.user_id and x.concept_key = o.concept_key
           and x.kind in ('reteach','practice') and x.created_at > o.created_at and x.created_at <= o.next_at) as grp
      from outcomes o where o.outcome < ${WRONG} and o.next_outcome is not null
    )
    select coalesce(grp, 'none') as grp, count(*)::int as mistakes, count(*) filter (where next_outcome < ${WRONG})::int as repeated,
      avg(next_outcome - outcome)::real as gain
    from pairs group by 1`;
  const empty = (): ImpactGroup => ({ mistakes: 0, repeated: 0, repeatRate: null, gain: null });
  const out = { personal: empty(), holdout: empty(), none: empty(), holdoutPercent: HOLDOUT() };
  for (const r of rows) {
    const g = (out as Record<string, unknown>)[r.grp] as ImpactGroup | undefined;
    if (!g) continue;
    g.mistakes = r.mistakes;
    g.repeated = r.repeated;
    g.repeatRate = r.mistakes ? Math.round((r.repeated / r.mistakes) * 100) / 100 : null;
    g.gain = r.gain === null ? null : Math.round(r.gain * 100) / 100;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Retention                                                           */
/* ------------------------------------------------------------------ */

let lastPurge = 0;

/**
 * Detailed answer records go after 12 months (6 for school students); a remembered mistake is cleared after
 * 6 months. Runs at most once an hour per server, in the background of a write.
 */
export async function purgeOld(force = false): Promise<void> {
  if (!force && Date.now() - lastPurge < 3_600_000) return;
  lastPurge = Date.now();
  try {
    const sql = db();
    await sql`delete from learner_events e where e.created_at < now() - interval '365 days'
      or (e.created_at < now() - interval '180 days' and exists (
        select 1 from memberships m join institutions i on i.id = m.institution_id where m.user_id = e.user_id and i.kind = 'school'))`;
    await sql`update learner_concepts set misconception = null, misconception_event_id = null, misconception_at = null
      where misconception_at < now() - interval '180 days'`;
    await sql`update learner_concepts c set misconception_event_id = null where misconception_event_id is not null
      and not exists (select 1 from learner_events e where e.id = c.misconception_event_id)`;
  } catch (err) {
    console.error("memory purge failed", err);
  }
}
