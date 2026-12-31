// Learner memory: what the tutor remembers about each student, per class and per idea, with the answer
// that each memory came from. See docs/LEARNER_MEMORY.md for the design and the privacy rules.
import { db } from "../db";
import type { Question } from "../study/schemas";
import { ensureMemorySchema } from "./schema";
import {
  applyOutcome,
  attemptMistakes,
  cleanLabel,
  conceptKey,
  describeMistake,
  learnerBlock,
  MOCK_HIDDEN_MISTAKE,
  MOCK_REVEALED_FALLBACK,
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
import { predictFor, type PoolItem } from "../adaptive";
import type { AttemptTimes, ExamSettings } from "../study/exam";
import { safeMistakeText } from "./safe-text";

/** The exam helpers, loaded only when a mock exam is involved (the exam module pulls in the AI and prompt code). */
const examHelpers = () => import("../study/exam");
import { scheduleFsrsReview, scoreToFsrsRating, type FsrsRating } from "../adaptive/fsrs";
import {
  abilityNow,
  pickByTarget,
  type Candidate,
  guessFor,
  MODEL_VERSION,
  observe,
  PRIOR_B,
  roundFree,
  sigmoid,
  updateDifficulty,
  WEIGHT,
  type Difficulty,
  type ItemType,
} from "../adaptive/model";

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

/** One question (or lab, quick question, flashcard) inside an outcome, for the adaptive model. */
export interface ItemObservation {
  /** Stable id of the question, e.g. "<setId>:3" for a quiz question; omitted for a lab or flashcard rating. */
  ref?: string;
  outcome: number;
  type: ItemType;
  options?: number;
  answers?: number;
  difficulty?: Difficulty;
  weight?: number;
}

export interface OutcomeItem {
  label: string;
  outcome: number; // 0..1, the mark for this idea in this attempt
  kind: MemoryKind;
  weight?: number;
  mistake?: string | null;
  detail?: Record<string, unknown>;
  variant?: "personal" | "default" | "holdout" | null;
  source?: { type: string; id: string };
  /** The questions behind the mark. Without them the outcome counts as one medium question of the event's kind. */
  items?: ItemObservation[];
  /** A one-off id from the browser, so a retried request isn't counted twice. */
  clientId?: string;
  /** Optional signals for FSRS review grading. */
  hintsUsed?: number;
  elapsedMs?: number;
  fsrsRating?: FsrsRating;
  /** When a student passes a Fix the Tutor's Mistake exercise, clear only this exact misconception if still current. */
  clearMisconception?: string;
}

const EXPOSURE_TEXT: Record<string, string> = {
  reteach: "the tutor went over the exact mistake again",
  practice: "practising it with questions picked for them",
  mistake_fix: "spotting and explaining the tutor's mistake",
};

const KIND_ITEM: Record<MemoryKind, { type: ItemType; weight: number }> = {
  quiz: { type: "fill", weight: WEIGHT.quiz },
  exam: { type: "fill", weight: WEIGHT.exam },
  practice: { type: "fill", weight: WEIGHT.practice },
  flashcard: { type: "flashcard", weight: WEIGHT.flashcard },
  lesson_check: { type: "check", weight: WEIGHT.check },
  lab: { type: "lab", weight: WEIGHT.labFirst },
  mistake_fix: { type: "free", weight: 0.9 },
  chat: { type: "fill", weight: 0 },
  reteach: { type: "fill", weight: 0 },
};

type Tx = import("postgres").TransactionSql<Record<string, unknown>>;

/**
 * The student's model row for this class, created on first use. A student with history from before the model
 * existed has it rebuilt by replaying their past answers in order, so nobody starts again from zero.
 */
async function abilityRow(tx: Tx, userId: string, spaceId: string): Promise<{ theta: number; thetaN: number; graded: number; rightSum: number }> {
  const [row] = await tx<{ theta: number; thetaN: number; graded: number; rightSum: number; modelVersion: string | null }[]>`
    select theta, theta_n, graded, right_sum, model_version from learner_abilities where user_id = ${userId} and space_id = ${spaceId} for update`;
  if (row?.modelVersion === MODEL_VERSION) return row;
  // Replay: past outcomes, oldest first, as medium questions with no guessing.
  const past = await tx<{ conceptKey: string; outcome: number; kind: MemoryKind }[]>`
    select concept_key, outcome, kind from learner_events
    where user_id = ${userId} and space_id = ${spaceId} and outcome is not null order by created_at, id`;
  let theta = 0;
  let thetaN = 0;
  let graded = 0;
  let rightSum = 0;
  const deltas = new Map<string, { delta: number; deltaN: number }>();
  for (const e of past) {
    const d = deltas.get(e.conceptKey) ?? { delta: 0, deltaN: 0 };
    const w = KIND_ITEM[e.kind]?.weight ?? 1;
    if (!w) continue;
    const { next } = observe({ theta, thetaN, delta: d.delta, deltaN: d.deltaN }, { b: 0, g: 0, outcome: e.outcome, weight: w });
    theta = next.theta;
    thetaN = next.thetaN;
    deltas.set(e.conceptKey, { delta: next.delta, deltaN: next.deltaN });
    graded++;
    rightSum += e.outcome;
  }
  for (const [key, d] of deltas) {
    await tx`update learner_concepts set delta = ${d.delta}, delta_n = ${d.deltaN} where user_id = ${userId} and space_id = ${spaceId} and concept_key = ${key}`;
  }
  await tx`insert into learner_abilities (user_id, space_id, theta, theta_n, graded, right_sum, model_version, updated_at)
    values (${userId}, ${spaceId}, ${theta}, ${thetaN}, ${graded}, ${rightSum}, ${MODEL_VERSION}, now())
    on conflict (user_id, space_id) do update set theta = excluded.theta, theta_n = excluded.theta_n, graded = excluded.graded,
      right_sum = excluded.right_sum, model_version = excluded.model_version, updated_at = now()`;
  return { theta, thetaN, graded, rightSum };
}

/** Cold start for an idea the student hasn't met: the class's average offset on it, shrunk towards 0 when few have tried. */
async function classOffset(tx: Tx, spaceId: string, key: string, userId: string): Promise<number> {
  const [r] = await tx<{ n: number; mean: number | null }[]>`
    select count(*)::int as n, avg(delta)::real as mean from learner_concepts
    where space_id = ${spaceId} and concept_key = ${key} and user_id <> ${userId} and delta_n > 0`;
  if (!r?.n || r.mean === null) return 0;
  return (r.n / (r.n + 5)) * r.mean;
}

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
    // A request sent twice (a retry on a poor connection) is counted once.
    if (it.clientId) {
      const [dup] = await sql`select 1 from learner_events where user_id = ${userId} and client_id = ${it.clientId} limit 1`;
      if (dup) continue;
    }
    await sql.begin(async (tx) => {
      // One student's answers in one class are written one at a time (two tabs, a resend), so counts can't be lost.
      await tx`select pg_advisory_xact_lock(hashtext(${`learner:${userId}:${spaceId}`}))`;
      // Question rows are created first and locked together in a fixed order, so two students can't deadlock.
      const refs = [...new Set((it.items ?? []).flatMap((o) => (o.ref ? [o.ref] : [])))].sort();
      if (refs.length) {
        for (const o of it.items ?? []) {
          if (!o.ref) continue;
          await tx`insert into learner_item_stats (space_id, item_ref, b, n, first_tries, first_right, updated_at)
            values (${spaceId}, ${o.ref}, ${PRIOR_B[o.difficulty ?? "medium"] ?? 0}, 0, 0, 0, now()) on conflict (space_id, item_ref) do nothing`;
        }
        await tx`select item_ref from learner_item_stats where space_id = ${spaceId} and item_ref = any(${refs}) order by item_ref for update`;
      }
      const ability = await abilityRow(tx, userId, spaceId);
      const [prev] = await tx<(ConceptState & {
        lastSeenAt: Date | null; delta: number; deltaN: number; wrongStreak: number;
        fsrsStability: number | null; fsrsDifficulty: number | null; fsrsReps: number; fsrsLapses: number; fsrsState: number;
        fsrsDueAt: Date | null; fsrsLastReviewAt: Date | null;
      })[]>`
        select mastery, attempts, correct, wrong, repeat_wrong, streak, last_outcome, interval_days, last_seen_at, delta, delta_n, wrong_streak,
          fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, fsrs_state, fsrs_due_at, fsrs_last_review_at
        from learner_concepts where user_id = ${userId} and space_id = ${spaceId} and concept_key = ${key} for update`;
      let model = { theta: ability.theta, thetaN: ability.thetaN, delta: prev ? prev.delta : await classOffset(tx, spaceId, key, userId), deltaN: prev?.deltaN ?? 0 };
      const daysSinceLast = prev?.lastSeenAt ? (Date.now() - new Date(prev.lastSeenAt).getTime()) / 86_400_000 : 0;
      const def = KIND_ITEM[it.kind];
      const obs: ItemObservation[] = it.items?.length ? it.items : [{ outcome, type: def.type, weight: (it.weight ?? 1) * def.weight }];
      let graded = ability.graded;
      let rightSum = ability.rightSum;
      let firstEventId: string | null = null;
      let mistakeEventId: string | null = null;
      for (const [i, o] of obs.entries()) {
        const out = o.type === "free" ? roundFree(o.outcome) : Math.max(0, Math.min(1, o.outcome));
        let weight = o.weight ?? (o.type === "free" ? WEIGHT.free : def.weight);
        const g = guessFor(o.type, o.options ?? 0, o.answers ?? 1);
        let b = PRIOR_B[o.difficulty ?? "medium"] ?? 0;
        let stats: { b: number; n: number; firstTries: number; firstRight: number } | undefined;
        let repeat = false;
        if (o.ref) {
          [stats] = await tx<{ b: number; n: number; firstTries: number; firstRight: number }[]>`
            select b, n, first_tries, first_right from learner_item_stats where space_id = ${spaceId} and item_ref = ${o.ref}`;
          if (stats) b = stats.b;
          const [seen] = await tx`select 1 from learner_events where user_id = ${userId} and item_ref = ${o.ref} limit 1`;
          repeat = Boolean(seen);
          if (repeat) weight = Math.min(weight, WEIGHT.repeatItem);
        }
        const priorN = model.deltaN;
        const ab = abilityNow(model.theta + model.delta, prev?.lastSeenAt ? new Date(prev.lastSeenAt) : null, prev?.intervalDays ?? 0);
        const decayed = { ...model, delta: ab - model.theta };
        const { predicted, next } = observe(decayed, { b, g, outcome: out, weight, daysSinceLast });
        // Keep the decay out of the stored offset: apply the change to the undecayed value.
        model = { theta: next.theta, thetaN: next.thetaN, delta: model.delta + (next.delta - decayed.delta), deltaN: next.deltaN };
        const baseStudent = graded ? rightSum / graded : null;
        const baseItem = stats?.firstTries ? stats.firstRight / stats.firstTries : null;
        if (weight >= 0.5) {
          graded++;
          rightSum += out;
        }
        // Question difficulty learns only from first tries of students with 3+ answers on the idea.
        if (o.ref) {
          const learn = !repeat && (prev?.deltaN ?? 0) >= 3;
          const nb = learn ? updateDifficulty(b, stats?.n ?? 0, out, predicted, g) : b;
          await tx`insert into learner_item_stats (space_id, item_ref, b, n, first_tries, first_right, updated_at)
            values (${spaceId}, ${o.ref}, ${nb}, ${learn ? 1 : 0}, ${repeat ? 0 : 1}, ${repeat ? 0 : out}, now())
            on conflict (space_id, item_ref) do update set b = ${nb}, n = learner_item_stats.n + ${learn ? 1 : 0},
              first_tries = learner_item_stats.first_tries + ${repeat ? 0 : 1}, first_right = learner_item_stats.first_right + ${repeat ? 0 : out}, updated_at = now()`;
        }
        const wrongHere: boolean = Boolean(mistake) && !mistakeEventId && (it.items?.length ? out < RIGHT : true);
        const rows: { id: string }[] = await tx<{ id: string }[]>`
          insert into learner_events (user_id, space_id, concept_key, label, kind, outcome, variant, detail, source_type, source_id,
            item_ref, predicted, base_student, base_item, client_id)
          values (${userId}, ${spaceId}, ${key}, ${label}, ${it.kind}, ${out}, ${it.variant ?? null},
                  ${tx.json({ ...(i === 0 ? (it.detail ?? {}) : {}), ...(wrongHere ? { mistake } : {}), ...(o.difficulty ? { difficulty: o.difficulty } : {}), ...(weight < 1 ? { weight } : {}), prior: priorN } as never)},
                  ${it.source?.type ?? null}, ${it.source?.id ?? null}, ${o.ref ?? null}, ${predicted}, ${baseStudent}, ${baseItem},
                  ${i === 0 ? (it.clientId ?? null) : null})
          returning id`;
        const evRowId: string = rows[0].id;
        firstEventId ??= evRowId;
        if (wrongHere) mistakeEventId = evRowId;
      }
      const evId = mistakeEventId ?? firstEventId!;
      const next = applyOutcome(
        prev ?? { mastery: 0.5, attempts: 0, correct: 0, wrong: 0, repeatWrong: 0, streak: 0, lastOutcome: null, intervalDays: 0 },
        outcome,
        it.weight ?? 1,
      );
      const wrongStreak = outcome < WRONG ? (prev?.wrongStreak ?? 0) + 1 : outcome >= RIGHT ? 0 : (prev?.wrongStreak ?? 0);
      // A right answer after a mistake: was there a reteach or a personal practice in between? That is what helped.
      let helped: { text: string; id: string } | null = null;
      const nowTs = new Date();
      const fsrsRating = it.fsrsRating ?? scoreToFsrsRating(outcome, it.hintsUsed ?? 0, it.elapsedMs);
      const fsrsNext = scheduleFsrsReview(
        prev?.fsrsStability
          ? {
              stability: prev.fsrsStability,
              difficulty: prev.fsrsDifficulty ?? 5,
              reps: prev.fsrsReps ?? 0,
              lapses: prev.fsrsLapses ?? 0,
              state: prev.fsrsState ?? 0,
              dueAt: prev.fsrsDueAt ? new Date(prev.fsrsDueAt) : nowTs,
              lastReviewAt: prev.fsrsLastReviewAt ? new Date(prev.fsrsLastReviewAt) : null,
            }
          : null,
        fsrsRating,
        nowTs,
      );
      const clearMistakeText =
        typeof it.clearMisconception === "string" && it.clearMisconception.trim() && outcome >= RIGHT
          ? it.clearMisconception.trim()
          : null;
      if (outcome >= RIGHT && it.kind === "mistake_fix") {
        helped = { text: EXPOSURE_TEXT.mistake_fix, id: evId };
      } else if (outcome >= RIGHT && next.wasWrongBefore && it.kind === "practice" && it.variant === "personal") {
        helped = { text: EXPOSURE_TEXT.practice, id: evId };
      } else if (outcome >= RIGHT && next.wasWrongBefore) {
        const [ex] = await tx<{ id: string; kind: string }[]>`
          select e.id, e.kind from learner_events e
          where e.user_id = ${userId} and e.space_id = ${spaceId} and e.concept_key = ${key} and e.id < ${firstEventId}
            and e.variant = 'personal' and e.kind in ('reteach','practice')
            and e.created_at > coalesce((select max(w.created_at) from learner_events w where w.user_id = ${userId} and w.space_id = ${spaceId}
                  and w.concept_key = ${key} and w.id < ${firstEventId} and w.outcome < ${WRONG}), '-infinity')
          order by e.id desc limit 1`;
        if (ex) helped = { text: EXPOSURE_TEXT[ex.kind] ?? ex.kind, id: ex.id };
      }
      await tx`
        insert into learner_concepts (user_id, space_id, concept_key, label, mastery, attempts, correct, wrong, repeat_wrong, streak,
          last_outcome, last_seen_at, interval_days, next_review_at, misconception, misconception_event_id, misconception_at, helped, helped_event_id,
          delta, delta_n, wrong_streak, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, fsrs_state, fsrs_due_at, fsrs_last_review_at, updated_at)
        values (${userId}, ${spaceId}, ${key}, ${label}, ${next.mastery}, ${next.attempts}, ${next.correct}, ${next.wrong}, ${next.repeatWrong}, ${next.streak},
          ${outcome}, now(), ${next.intervalDays}, now() + make_interval(secs => ${Math.round(next.dueInDays * 86400)}),
          ${mistake}, ${mistake ? evId : null}, ${mistake ? new Date() : null}, ${helped?.text ?? null}, ${helped?.id ?? null},
          ${model.delta}, ${model.deltaN}, ${wrongStreak},
          ${fsrsNext.stability}, ${fsrsNext.difficulty}, ${fsrsNext.reps}, ${fsrsNext.lapses}, ${fsrsNext.state}, ${fsrsNext.dueAt}, ${fsrsNext.lastReviewAt}, now())
        on conflict (user_id, space_id, concept_key) do update set
          label = excluded.label, mastery = excluded.mastery, attempts = excluded.attempts, correct = excluded.correct, wrong = excluded.wrong,
          repeat_wrong = excluded.repeat_wrong, streak = excluded.streak, last_outcome = excluded.last_outcome, last_seen_at = now(),
          interval_days = excluded.interval_days, next_review_at = excluded.next_review_at,
          misconception = case when ${clearMistakeText}::text is not null and btrim(learner_concepts.misconception) = ${clearMistakeText}::text then null else coalesce(excluded.misconception, learner_concepts.misconception) end,
          misconception_event_id = case when ${clearMistakeText}::text is not null and btrim(learner_concepts.misconception) = ${clearMistakeText}::text then null else coalesce(excluded.misconception_event_id, learner_concepts.misconception_event_id) end,
          misconception_at = case when ${clearMistakeText}::text is not null and btrim(learner_concepts.misconception) = ${clearMistakeText}::text then null else coalesce(excluded.misconception_at, learner_concepts.misconception_at) end,
          helped = coalesce(excluded.helped, learner_concepts.helped),
          helped_event_id = coalesce(excluded.helped_event_id, learner_concepts.helped_event_id),
          delta = excluded.delta, delta_n = excluded.delta_n, wrong_streak = excluded.wrong_streak,
          fsrs_stability = excluded.fsrs_stability, fsrs_difficulty = excluded.fsrs_difficulty,
          fsrs_reps = excluded.fsrs_reps, fsrs_lapses = excluded.fsrs_lapses, fsrs_state = excluded.fsrs_state,
          fsrs_due_at = excluded.fsrs_due_at, fsrs_last_review_at = excluded.fsrs_last_review_at,
          updated_at = now()`;
      await tx`update learner_abilities set theta = ${model.theta}, theta_n = ${model.thetaN}, graded = ${graded}, right_sum = ${rightSum}, updated_at = now()
        where user_id = ${userId} and space_id = ${spaceId}`;
      // Close the loop on the most recent open taken recommendation (main choice or alternative) matching this concept.
      await tx`update recommendations set completed_at = now(), outcome = ${outcome}
        where id in (
          select id from recommendations
          where user_id = ${userId} and space_id = ${spaceId}
            and taken_at is not null and completed_at is null
            and taken_at > now() - interval '24 hours'
            and (
              (coalesce(taken_choice, 0) = 0 and (${key} = any(concept_keys) or array_length(concept_keys, 1) is null))
              or (
                coalesce(taken_choice, 0) > 0 and (
                  coalesce(jsonb_array_length(chosen->'alternatives'->(taken_choice - 1)->'concepts'), 0) = 0
                  or exists (
                    select 1 from jsonb_array_elements_text(coalesce(chosen->'alternatives'->(taken_choice - 1)->'concepts', '[]'::jsonb)) v
                    where v = ${key}
                  )
                )
              )
            )
          order by taken_at desc limit 1
        )`;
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
 * One quiz, exam or practice attempt becomes one memory per idea it tested (the average mark on that idea and the
 * first mistake made on it), and each question feeds the adaptive model on its own, with its difficulty.
 */
export async function recordAttempt(
  userId: string,
  spaceId: string,
  kind: "quiz" | "exam" | "practice",
  questions: Question[],
  answers: Record<string, unknown>,
  results: GradedQuestion[],
  source: { type: string; id: string },
  /** hideMistakes: a mock handed in before its time is up keeps only MOCK_HIDDEN_MISTAKE (see revealMockMistakes). */
  opts: { refs?: string[]; clientId?: string; hideMistakes?: boolean } = {},
): Promise<boolean> {
  const by = new Map<string, { label: string; score: number; max: number; n: number; mistake: string | null; question: string | null; items: ItemObservation[] }>();
  results.forEach((r, i) => {
    const q = questions[i];
    if (!q) return;
    const label = cleanLabel(r.concept || q.concept);
    const key = conceptKey(label);
    const c = by.get(key) ?? { label, score: 0, max: 0, n: 0, mistake: null, question: null, items: [] };
    c.score += r.score;
    c.max += r.max || 1;
    c.n++;
    const mark = r.max ? r.score / r.max : 0;
    c.items.push({
      // Exam questions have no id that is shared between attempts, so they update the student, not a question's difficulty.
      ref: opts.refs?.[i],
      outcome: mark,
      type: q.type,
      options: "options" in q ? q.options.length : 0,
      answers: q.type === "multi" ? q.answers.length : 1,
      difficulty: q.difficulty,
    });
    if (!c.mistake && r.max && mark < RIGHT) {
      c.mistake = opts.hideMistakes ? MOCK_HIDDEN_MISTAKE : describeMistake(q, answers[String(i)] as AnswerValue, r.feedback);
      c.question = scrub(q.prompt, 160);
    }
    by.set(key, c);
  });
  return recordOutcomes(
    userId,
    spaceId,
    [...by.values()].map((c, i) => ({
      label: c.label,
      outcome: c.max ? c.score / c.max : 0,
      kind,
      mistake: c.mistake,
      detail: { questions: c.n, ...(c.question ? { question: c.question } : {}) },
      variant: kind === "practice" ? "personal" : null,
      source,
      items: c.items,
      clientId: opts.clientId ? `${opts.clientId}:${i}` : undefined,
    })),
  );
}

interface ConceptRow {
  conceptKey: string;
  /** Where the remembered mistake came from (its event's source), for mock exams whose answers are still closed. */
  mistakeSourceType?: string | null;
  mistakeSourceId?: string | null;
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
    select c.concept_key, c.label, c.mastery, c.attempts, c.correct, c.wrong, c.repeat_wrong, c.last_outcome, c.last_seen_at, c.interval_days,
      c.next_review_at, c.misconception, c.misconception_event_id, c.misconception_at, c.helped, c.asked,
      e.source_type as mistake_source_type, e.source_id as mistake_source_id
    from learner_concepts c left join learner_events e on e.id = c.misconception_event_id
    where c.user_id = ${userId} and c.space_id = ${spaceId}
    order by c.updated_at desc limit ${limit}`;
}

/* ------------------------------------------------------------------ */
/* Mock exams: mistakes stay vague until the attempt's answers open      */
/* ------------------------------------------------------------------ */

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Fills in the real mistakes of one handed-in mock attempt, once its answers are open: each memory kept as
 * MOCK_HIDDEN_MISTAKE at hand-in gets the same text a normal exam would have kept. Safe to call again (it only touches
 * rows still holding the hidden text). Returns idea key -> the text now kept.
 */
export async function revealMockMistakes(userId: string, attemptId: string): Promise<Map<string, string>> {
  const done = new Map<string, string>();
  if (!UUID.test(attemptId)) return done;
  const sql = db();
  const [a] = await sql<{ answers: Record<string, unknown> | null; results: { results?: unknown } | null; questions: Question[] | null }[]>`
    select a.answers, a.results, e.questions from attempts a join exams e on e.id = a.exam_id
    where a.id = ${attemptId} and a.user_id = ${userId} and a.submitted_at is not null`;
  const list = a?.results?.results;
  if (!a || !a.questions || !Array.isArray(list)) return done;
  const hidden = await sql<{ id: string; conceptKey: string }[]>`
    select id, concept_key from learner_events
    where user_id = ${userId} and source_type = 'attempt' and source_id = ${attemptId} and detail->>'mistake' = ${MOCK_HIDDEN_MISTAKE}`;
  if (!hidden.length) return done;
  const { withoutHeld } = await examHelpers();
  const kept = withoutHeld(a.questions, a.answers ?? {}, list as { score: number; max: number; feedback: string; concept: string; pending?: boolean }[]);
  const texts = attemptMistakes(kept.questions, kept.answers, kept.results);
  for (const ev of hidden) {
    const text = texts.get(ev.conceptKey) ?? MOCK_REVEALED_FALLBACK;
    await sql`update learner_events set detail = jsonb_set(detail, '{mistake}', to_jsonb(${text}::text))
      where id = ${ev.id} and detail->>'mistake' = ${MOCK_HIDDEN_MISTAKE}`;
    await sql`update learner_concepts set misconception = ${text}
      where user_id = ${userId} and misconception_event_id = ${ev.id} and misconception = ${MOCK_HIDDEN_MISTAKE}`;
    done.set(ev.conceptKey, text);
  }
  return done;
}

/**
 * Before remembered mistakes are shown (memory page, recap, tutor): a mistake from a mock attempt whose answers are
 * still closed (its time isn't up, or another attempt on that mock is being taken) shows only MOCK_HIDDEN_MISTAKE, and
 * one whose answers have opened is filled in (revealMockMistakes).
 */
async function settleMockMistakes<T extends { conceptKey: string; misconception: string | null }>(
  userId: string,
  rows: T[],
  sourceOf: (r: T) => { type: string | null | undefined; id: string | null | undefined },
): Promise<T[]> {
  const ids = [...new Set(rows.flatMap((r) => {
    const src = sourceOf(r);
    return r.misconception && src.type === "attempt" && src.id && UUID.test(src.id) ? [src.id] : [];
  }))];
  if (!ids.length) return rows;
  const sql = db();
  const mocks = await sql<(AttemptTimes & { examId: string; settings: ExamSettings; dbNow: string })[]>`
    select a.id, a.exam_id, a.started_at, a.submitted_at, e.settings, now() as db_now
    from attempts a join exams e on e.id = a.exam_id
    where a.user_id = ${userId} and e.settings->>'mock' = 'true'
      and a.exam_id in (select exam_id from attempts where user_id = ${userId} and id = any(${ids}::uuid[]) and exam_id is not null)`;
  if (!mocks.length) return rows;
  const { mockFeedbackState } = await examHelpers();
  const closed = new Set<string>();
  const open = new Set<string>();
  for (const m of mocks) {
    if (!m.submittedAt) continue;
    const same = mocks.filter((x) => x.examId === m.examId);
    if (mockFeedbackState(m.settings, m, same, new Date(m.dbNow).getTime()).hidden) closed.add(m.id);
    else open.add(m.id);
  }
  const revealed = new Map<string, Map<string, string>>();
  for (const id of ids) {
    if (!open.has(id)) continue;
    if (!rows.some((r) => r.misconception === MOCK_HIDDEN_MISTAKE && sourceOf(r).id === id)) continue;
    revealed.set(id, await revealMockMistakes(userId, id));
  }
  return rows.map((r) => {
    const id = sourceOf(r).type === "attempt" ? sourceOf(r).id : null;
    if (!id || !r.misconception) return r;
    if (closed.has(id)) return { ...r, misconception: MOCK_HIDDEN_MISTAKE };
    const text = r.misconception === MOCK_HIDDEN_MISTAKE ? revealed.get(id)?.get(r.conceptKey) : undefined;
    return text ? { ...r, misconception: text } : r;
  });
}

const conceptSource = (c: ConceptRow) => ({ type: c.mistakeSourceType, id: c.mistakeSourceId });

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
  // A mock's answers stay out of the tutor's note until they open for the student.
  const settled = await settleMockMistakes(userId, scored.map((x) => x.c), conceptSource);
  scored.forEach((x, i) => (x.c = settled[i]));
  const holdout = HOLDOUT();
  const touched: TurnMemory["touched"] = [];
  const shown: TurnConcept[] = [];
  for (const { c } of scored) {
    const variant = variantFor(userId, c.conceptKey, holdout);
    // A mistake still stands while the last answer on the idea wasn't fully right (a partly right quiz included) and it
    // was made in the last week; an older one is history.
    const fresh = Boolean(c.misconceptionAt) && now.getTime() - new Date(c.misconceptionAt!).getTime() < 7 * 86_400_000;
    const reteach = c.lastOutcome !== null && c.lastOutcome < RIGHT && Boolean(c.misconception) && fresh;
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
      recentMistake: reteach,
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
  const all = await settleMockMistakes(userId, await concepts(userId, spaceId), conceptSource);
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
  const raw = await sql<(ConceptRow & { spaceId: string; spaceName: string; evKind: string | null; evSourceType: string | null; evSourceId: string | null; evAt: Date | null })[]>`
    select c.*, s.name as space_name, e.kind as ev_kind, e.source_type as ev_source_type, e.source_id as ev_source_id, e.created_at as ev_at
    from learner_concepts c join spaces s on s.id = c.space_id
    left join lateral (
      select kind, source_type, source_id, created_at from learner_events e
      where e.id = c.misconception_event_id
         or (c.misconception_event_id is null and e.user_id = c.user_id and e.space_id = c.space_id and e.concept_key = c.concept_key and e.outcome is not null)
      order by (e.id = c.misconception_event_id) desc, e.created_at desc limit 1) e on true
    where c.user_id = ${userId}
    order by s.name, c.mastery asc, c.label`;
  const rows = await settleMockMistakes(
    userId,
    raw,
    // The lateral join picks the mistake's own event when there is one; only then is the source the mistake's.
    (r) => (r.misconceptionEventId ? { type: r.evSourceType, id: r.evSourceId } : { type: null, id: null }),
  );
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
  // Suggested steps quote mistakes, so they go too. The overall rating is dropped with the whole memory, or rebuilt
  // from what is left when one idea is forgotten.
  await sql`delete from recommendations where user_id = ${userId} and (${space}::uuid is null or space_id = ${space}::uuid)
    and (${key}::text is null or ${key}::text = any(concept_keys))`;
  if (key) await sql`update learner_abilities set model_version = null where user_id = ${userId} and (${space}::uuid is null or space_id = ${space}::uuid)`;
  else await sql`delete from learner_abilities where user_id = ${userId} and (${space}::uuid is null or space_id = ${space}::uuid)`;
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
  /** The model's predicted chance of a right answer (not shown to students). */
  chance?: number;
}

/**
 * Picks practice questions from the class's ready quizzes, with no AI call. The adaptive model predicts this student's
 * chance on each question, and questions are chosen near the target chance (0.75 by default; easier for a review,
 * harder for a stretch), interleaved across ideas. Without a list of ideas, the ideas got wrong last time come first,
 * then those due, then weak ones, then others to fill. After two wrong answers in a row on an idea, it aims easier.
 */
export async function practiceItems(
  userId: string,
  spaceId: string,
  visibleDocs: string[] | undefined,
  limit = 8,
  opts: { concepts?: string[]; target?: number } = {},
): Promise<PracticeItem[]> {
  const { allowed } = await memoryState(userId);
  const sql = db();
  const sets = await sql<{ id: string; documentId: string | null; content: { questions?: Question[] } }[]>`
    select id, document_id, content from study_sets
    where space_id = ${spaceId} and kind = 'quiz' and status = 'ready' and content is not null
      and (approved_at is not null or created_by = ${userId})
    order by created_at desc limit 30`;
  let pool: PoolItem[] = [];
  for (const s of sets) {
    if (visibleDocs && s.documentId && !visibleDocs.includes(s.documentId)) continue;
    (s.content?.questions ?? []).forEach((q, i) => pool.push({ ref: `${s.id}:${i}`, question: q, key: conceptKey(cleanLabel(q.concept)) }));
  }
  if (opts.concepts?.length) {
    const wanted = new Set(opts.concepts);
    pool = pool.filter((p) => wanted.has(p.key));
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
  const streaks = allowed
    ? await sql<{ conceptKey: string }[]>`select concept_key from learner_concepts where user_id = ${userId} and space_id = ${spaceId} and wrong_streak >= 2`.catch(() => [])
    : [];
  const frustrated = new Set(streaks.map((r) => r.conceptKey));
  // Questions answered right in the last day are left out so practice doesn't repeat itself.
  const recent = new Set(
    (!allowed ? [] :
      await sql<{ itemRef: string }[]>`select distinct item_ref from learner_events
        where user_id = ${userId} and space_id = ${spaceId} and item_ref is not null and outcome >= ${RIGHT} and created_at > now() - interval '1 day'`.catch(() => [])
    ).map((r) => r.itemRef),
  );
  const fresh = pool.filter((p) => !recent.has(p.ref));
  const usable = fresh.length >= Math.min(limit, 3) ? fresh : pool;
  const p = allowed ? await predictFor(userId, spaceId, usable) : new Map<string, number>();
  const target = opts.target ?? 0.75;
  const cand = (list: PoolItem[]): Candidate[] => list.map((x) => ({ ref: x.ref, concept: x.key, p: p.get(x.ref) ?? 0.6 }));
  const byRef = new Map(usable.map((x) => [x.ref, x]));
  const toItem = (c: Candidate, w: PracticeItem["why"]): PracticeItem => {
    const x = byRef.get(c.ref)!;
    return { ref: x.ref, question: x.question, concept: cleanLabel(x.question.concept), why: w, chance: Math.round(c.p * 100) / 100 };
  };
  if (opts.concepts?.length) return pickByTarget(cand(usable), target, limit, { frustrated }).map((c) => toItem(c, why.get(c.concept) ?? "more"));
  const targets = [...rank.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k).slice(0, 4);
  const first = pickByTarget(cand(usable.filter((x) => targets.includes(x.key))), target, Math.min(limit, targets.length * 2), { frustrated, perConcept: 2 });
  const order = new Map(targets.map((k, i) => [k, i]));
  first.sort((a, b) => (order.get(a.concept) ?? 9) - (order.get(b.concept) ?? 9));
  const taken = new Set(first.map((c) => c.ref));
  const fill = pickByTarget(cand(usable.filter((x) => !taken.has(x.ref))), target, Math.max(0, Math.min(limit, Math.max(5, first.length)) - first.length), { frustrated });
  return [...first.map((c) => toItem(c, why.get(c.concept)!)), ...fill.map((c) => toItem(c, "more"))];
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
  // Only mistake texts the app wrote itself reach the lecturer; texts holding a student's own words are made safe or
  // left out (safeMistakeText), and texts that read the same once made safe are added together.
  const byKey = new Map<string, { text: string; students: number }[]>();
  for (const m of mistakes) {
    const text = safeMistakeText(m.text);
    if (!text) continue;
    const list = byKey.get(m.conceptKey) ?? [];
    const same = list.find((x) => x.text === text);
    if (same) same.students += m.n;
    else if (list.length < 3) list.push({ text, students: m.n });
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
    await sql`delete from recommendations where created_at < now() - interval '180 days'`;
    await sql`update learner_concepts c set misconception_event_id = null where misconception_event_id is not null
      and not exists (select 1 from learner_events e where e.id = c.misconception_event_id)`;
  } catch (err) {
    console.error("memory purge failed", err);
  }
}
