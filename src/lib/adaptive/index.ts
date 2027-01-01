// Adaptive learning, the database side: the class's material in course order, each student's model state, the next
// step (logged, so we can measure whether recommendations help), and the lecturer's view. See docs/ADAPTIVE.md.
import { db } from "../db";
import { ensureMemorySchema } from "../memory/schema";
import { cleanLabel, conceptKey } from "../memory/core";
import type { Question } from "../study/schemas";
import { normaliseLab } from "../study/lab";
import { abilityNow, calibration, guessFor, PRIOR_B, predict, sigmoid, type Difficulty } from "./model";
import { decide, POLICY_VERSION, readSettings, type AdaptiveSettings, type CatalogConcept, type CatalogLab, type ConceptState, type Decision, type Step, type StepKind, type TakenStep, type Today } from "./policy";

export { readSettings, DEFAULT_SETTINGS } from "./policy";

interface SetRow {
  id: string;
  documentId: string | null;
  kind: string;
  content: { sections?: { title?: string; steps?: { lab?: unknown }[] }[]; questions?: Question[]; cards?: { concept?: string }[] } | null;
  approvedAt: Date | null;
  createdBy: string | null;
}

/** A set the catalog may use for this user: checked by the lecturer, or made by the user. */
export function usableSet(s: { approvedAt: Date | string | null; createdBy: string | null }, userId: string): boolean {
  return Boolean(s.approvedAt) || (Boolean(userId) && s.createdBy === userId);
}

/**
 * The class's ideas in course order: documents in the lecturer's order (else the order they were added), and inside
 * each, the lesson's parts, then quiz ideas, then flashcard ideas. Only material the student may see.
 */
export async function buildCatalog(spaceId: string, userId: string, visibleDocs: string[] | undefined, settings: AdaptiveSettings): Promise<CatalogConcept[]> {
  const sql = db();
  const docs = await sql<{ id: string; title: string; createdAt: Date }[]>`
    select id, title, created_at from documents where space_id = ${spaceId} and status = 'ready' and purpose = 'material' order by created_at, id`;
  const visible = docs.filter((d) => !visibleDocs || visibleDocs.includes(d.id));
  const pos = (id: string) => {
    const i = settings.order.indexOf(id);
    return i < 0 ? settings.order.length + visible.findIndex((d) => d.id === id) : i;
  };
  visible.sort((a, b) => pos(a.id) - pos(b.id));
  if (!visible.length) return [];
  const sets = await sql<SetRow[]>`
    select id, document_id, kind, content, approved_at, created_by from study_sets
    where space_id = ${spaceId} and status = 'ready' and content is not null and kind in ('whiteboard','quiz','flashcards')
      and document_id = any(${visible.map((d) => d.id)})
    order by created_at desc`;
  const out: CatalogConcept[] = [];
  const index = new Map<string, CatalogConcept>();
  let order = 0;
  const add = (label: string, doc: { id: string; title: string }) => {
    const key = conceptKey(cleanLabel(label));
    let c = index.get(key);
    if (!c) {
      c = { key, label: cleanLabel(label), order: order++, docId: doc.id, docTitle: doc.title, questions: 0 };
      index.set(key, c);
      out.push(c);
    }
    return c;
  };
  for (const doc of visible) {
    // Only sets the lecturer has checked, or this student's own: a classmate's unchecked lesson or cards never
    // become anyone else's recommended step.
    const mine = sets.filter((s) => s.documentId === doc.id && usableSet(s, userId));
    // The newest ready lesson for the document (lessons are shared by the class).
    const lesson = mine.find((s) => s.kind === "whiteboard");
    (lesson?.content?.sections ?? []).forEach((sec, i, all) => {
      if (!sec.title) return;
      const c = add(sec.title, doc);
      if (!c.lesson) {
        let lab: CatalogLab | undefined;
        for (const [j, st] of (sec.steps ?? []).entries()) {
          if (!st.lab) continue;
          const norm = normaliseLab(st.lab);
          if (norm) {
            lab = { step: `s${i}-${j}`, kind: norm.kind, title: norm.title };
            break;
          }
        }
        // The lesson link and the document it opens must match, even when a quiz in an earlier document named the idea first.
        c.lesson = { setId: lesson!.id, section: i, parts: all.length, hasLab: Boolean(lab), ...(lab ? { lab } : {}) };
        c.docId = doc.id;
        c.docTitle = doc.title;
      }
    });
    for (const q of mine.filter((s) => s.kind === "quiz")) {
      for (const question of q.content?.questions ?? []) add(question.concept || "General", doc).questions++;
    }
    for (const f of mine.filter((s) => s.kind === "flashcards")) for (const card of f.content?.cards ?? []) if (card.concept) add(card.concept, doc);
  }
  return out;
}

type StateRow = {
  userId: string; conceptKey: string; label: string; delta: number; attempts: number; asked: number; lastOutcome: number | null; lastSeenAt: Date | null;
  intervalDays: number; nextReviewAt: Date | null; misconception: string | null; misconceptionAt: Date | null; repeatWrong: number; wrongStreak: number;
  correct: number; wrong: number; graded: number; hardOrMedium: number; last3: number[] | null; firstAt: Date | null;
  labAttempts: number; labPassed: number; lastLabOutcome: number | null;
  fsrsStability: number | null; fsrsDifficulty: number | null; fsrsReps: number; fsrsLapses: number; fsrsState: number;
  fsrsDueAt: Date | null; fsrsLastReviewAt: Date | null;
};

/** What the model knows about each idea, with the evidence "mastered" needs, for several students in one go. */
export async function loadStatesFor(userIds: string[], spaceId: string): Promise<Map<string, ConceptState[]>> {
  const out = new Map<string, ConceptState[]>(userIds.map((id) => [id, []]));
  if (!userIds.length) return out;
  const sql = db();
  const abilities = await sql<{ userId: string; theta: number }[]>`select user_id, theta from learner_abilities where space_id = ${spaceId} and user_id = any(${userIds})`;
  const theta = new Map(abilities.map((a) => [a.userId, a.theta]));
  const rows = await sql<StateRow[]>`
    with ev as (
      select x.user_id, x.concept_key,
        count(*) filter (where coalesce((x.detail->>'weight')::real, 1) >= 0.5)::int as graded,
        count(*) filter (where x.detail->>'difficulty' in ('medium','hard'))::int as hard_or_medium,
        (array_agg(x.outcome order by x.created_at desc, x.id desc))[1:3] as last3,
        min(x.created_at) as first_at,
        count(*) filter (where x.kind = 'lab')::int as lab_attempts,
        count(*) filter (where x.kind = 'lab' and x.outcome >= 0.7)::int as lab_passed,
        (array_agg(x.outcome order by x.created_at desc, x.id desc) filter (where x.kind = 'lab'))[1] as last_lab_outcome
      from learner_events x where x.space_id = ${spaceId} and x.user_id = any(${userIds}) and x.outcome is not null
      group by x.user_id, x.concept_key
    )
    select c.user_id, c.concept_key, c.label, c.delta, c.attempts, c.asked, c.last_outcome, c.last_seen_at, c.interval_days, c.next_review_at,
      c.misconception, c.misconception_at, c.repeat_wrong, c.wrong_streak, c.correct, c.wrong,
      coalesce(ev.graded, 0) as graded, coalesce(ev.hard_or_medium, 0) as hard_or_medium, ev.last3, ev.first_at,
      coalesce(ev.lab_attempts, 0) as lab_attempts, coalesce(ev.lab_passed, 0) as lab_passed, ev.last_lab_outcome,
      c.fsrs_stability, c.fsrs_difficulty, c.fsrs_reps, c.fsrs_lapses, c.fsrs_state, c.fsrs_due_at, c.fsrs_last_review_at
    from learner_concepts c left join ev on ev.user_id = c.user_id and ev.concept_key = c.concept_key
    where c.space_id = ${spaceId} and c.user_id = any(${userIds})`;
  for (const r of rows) {
    out.get(r.userId)?.push({
      key: r.conceptKey,
      label: r.label,
      theta: theta.get(r.userId) ?? 0,
      delta: r.delta,
      attempts: r.attempts,
      asked: r.asked,
      lastOutcome: r.lastOutcome,
      lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt) : null,
      intervalDays: r.intervalDays,
      nextReviewAt: r.nextReviewAt ? new Date(r.nextReviewAt) : null,
      misconception: r.misconception,
      misconceptionAt: r.misconceptionAt ? new Date(r.misconceptionAt) : null,
      repeatWrong: r.repeatWrong,
      wrongStreak: r.wrongStreak,
      correct: r.correct,
      wrong: r.wrong,
      graded: r.graded,
      hardOrMedium: r.hardOrMedium,
      last3: r.last3 ?? [],
      firstAt: r.firstAt ? new Date(r.firstAt) : null,
      labAttempts: r.labAttempts ?? 0,
      labPassed: r.labPassed ?? 0,
      lastLabOutcome: r.lastLabOutcome ?? null,
      fsrs: r.fsrsStability && r.fsrsLastReviewAt
        ? {
            stability: r.fsrsStability,
            difficulty: r.fsrsDifficulty ?? 5,
            reps: r.fsrsReps ?? 0,
            lapses: r.fsrsLapses ?? 0,
            state: r.fsrsState ?? 0,
            dueAt: r.fsrsDueAt ? new Date(r.fsrsDueAt) : new Date(),
            lastReviewAt: new Date(r.fsrsLastReviewAt),
          }
        : null,
    });
  }
  return out;
}

export async function loadStates(userId: string, spaceId: string): Promise<ConceptState[]> {
  return (await loadStatesFor([userId], spaceId)).get(userId) ?? [];
}

async function loadToday(userId: string, spaceId: string): Promise<Today> {
  const sql = db();
  const recs = await sql<{ kind: string; conceptKeys: string[]; takenAt: Date | null; takenChoice: number | null; chosen: { chosen?: { kind?: string; concepts?: string[] }; alternatives?: { kind?: string; concepts?: string[] }[] } | null }[]>`
    select kind, concept_keys, taken_at, taken_choice, chosen from recommendations
    where user_id = ${userId} and space_id = ${spaceId} and created_at > now() - interval '20 hours'
    order by coalesce(taken_at, created_at) desc`;
  const reteachEvents = await sql<{ conceptKey: string; n: number }[]>`
    select concept_key, count(*)::int as n from learner_events
    where user_id = ${userId} and space_id = ${spaceId} and kind = 'reteach' and created_at > now() - interval '20 hours' group by 1`;
  const reteaches: Record<string, number> = {};
  for (const e of reteachEvents) reteaches[e.conceptKey] = e.n;
  const taken: Record<string, number> = {};
  const recentTaken: TakenStep[] = [];
  const nowMs = Date.now();
  for (const r of recs) {
    if (!r.takenAt) continue;
    const alt = r.takenChoice && r.takenChoice > 0 ? r.chosen?.alternatives?.[r.takenChoice - 1] : null;
    const actualKind = (alt?.kind ?? r.kind) as StepKind;
    const actualConcepts = Array.isArray(alt?.concepts) ? alt.concepts : r.conceptKeys;
    taken[actualKind] = (taken[actualKind] ?? 0) + 1;
    recentTaken.push({
      kind: actualKind,
      concepts: actualConcepts,
      minutesAgo: Math.max(0, Math.round((nowMs - new Date(r.takenAt).getTime()) / 60_000)),
    });
  }
  return { reteaches, taken, recentTaken };
}

export async function spaceSettings(spaceId: string): Promise<AdaptiveSettings> {
  return (await spaceSettingsAndKind(spaceId)).settings;
}

async function spaceSettingsAndKind(spaceId: string): Promise<{ settings: AdaptiveSettings; personal: boolean }> {
  const [s] = await db()<{ settings: Record<string, unknown>; kind: string }[]>`select settings, kind from spaces where id = ${spaceId}`;
  return { settings: readSettings(s?.settings?.adaptive), personal: s?.kind === "personal" };
}

export interface NextStep {
  id: string | null;
  chosen: Step;
  alternatives: Step[];
}

/**
 * The student's next step. Each new recommendation is logged with every candidate and its score (so the policy can
 * be checked later); asking again within 20 minutes for the same step reuses the logged one.
 */
export async function nextStep(
  userId: string,
  spaceId: string,
  visibleDocs: string[] | undefined,
  opts: { useMemory: boolean; labs?: boolean },
): Promise<NextStep & { decision: Decision }> {
  await ensureMemorySchema();
  const { settings, personal } = await spaceSettingsAndKind(spaceId);
  // Without memory (paused, or waiting for a guardian's consent) the step follows the course order alone, and
  // nothing about the student is read or logged.
  const [catalog, states, today] = await Promise.all([
    buildCatalog(spaceId, userId, visibleDocs, settings),
    opts.useMemory ? loadStates(userId, spaceId) : Promise.resolve([]),
    opts.useMemory ? loadToday(userId, spaceId) : Promise.resolve({ reteaches: {}, taken: {} }),
  ]);
  const decision = decide({ catalog, states, settings, today, labs: opts.labs, personal });
  if (!opts.useMemory) return { id: null, chosen: decision.chosen, alternatives: decision.alternatives, decision };
  const sql = db();
  const keys = decision.chosen.concepts;
  // A phone's steps never include a lab, so a step logged on a laptop isn't reused on a phone (or the other way):
  // "Or instead" choices are recorded by their place in the logged list, which differs between the two.
  const labsOn = opts.labs !== false;
  return sql.begin(async (tx) => {
  // Two requests at once (two tabs, a refetch) log one step, not two.
  await tx`select pg_advisory_xact_lock(hashtext(${`rec:${userId}:${spaceId}`}))`;
  const [recent] = await tx<{ id: string }[]>`
    select id from recommendations where user_id = ${userId} and space_id = ${spaceId} and kind = ${decision.chosen.kind}
      and concept_keys = ${keys}::text[] and taken_at is null and created_at > now() - interval '20 minutes'
      and coalesce((chosen->>'labs')::boolean, true) = ${labsOn} order by created_at desc limit 1`;
  if (recent) return { id: recent.id, chosen: decision.chosen, alternatives: decision.alternatives, decision };
  const [row] = await tx<{ id: string }[]>`
    insert into recommendations (user_id, space_id, policy_version, kind, concept_keys, reason, chosen, candidates)
    values (${userId}, ${spaceId}, ${POLICY_VERSION}, ${decision.chosen.kind}, ${keys}::text[], ${decision.chosen.reason},
            ${tx.json({ chosen: decision.chosen, alternatives: decision.alternatives, labs: labsOn } as never)},
            ${tx.json(decision.candidates.map((c) => ({ kind: c.kind, concepts: c.concepts, score: Math.round(c.score * 10) / 10 })) as never)})
    returning id`;
  return { id: row.id, chosen: decision.chosen, alternatives: decision.alternatives, decision };
  });
}

/** A step as students see it: the internal score stays in the log. */
export function publicStep(st: Step): Omit<Step, "score"> {
  const { score: _score, ...rest } = st;
  void _score;
  return rest;
}

/** The student started a recommended step (0 = the main one, 1 or 2 = an alternative). */
export async function markTaken(userId: string, recId: string, choice: number): Promise<boolean> {
  const rows = await db()`update recommendations set taken_at = coalesce(taken_at, now()), taken_choice = coalesce(taken_choice, ${choice})
    where id = ${recId} and user_id = ${userId} returning id`;
  return rows.length > 0;
}

/* ------------------------------------------------------------------ */
/* Practice picked by the model                                        */
/* ------------------------------------------------------------------ */

export interface PoolItem {
  ref: string;
  question: Question;
  key: string;
}

/**
 * The predicted chance this student answers each question right now, from their ability on its idea (with
 * forgetting) and the question's learned difficulty, allowing for guessing.
 */
export async function predictFor(userId: string, spaceId: string, pool: PoolItem[]): Promise<Map<string, number>> {
  const sql = db();
  const [ability] = await sql<{ theta: number }[]>`select theta from learner_abilities where user_id = ${userId} and space_id = ${spaceId}`;
  const concepts = await sql<{ conceptKey: string; delta: number; lastSeenAt: Date | null; intervalDays: number }[]>`
    select concept_key, delta, last_seen_at, interval_days from learner_concepts where user_id = ${userId} and space_id = ${spaceId}`;
  const byKey = new Map(concepts.map((c) => [c.conceptKey, c]));
  const refs = pool.map((p) => p.ref);
  const stats = refs.length ? await sql<{ itemRef: string; b: number }[]>`select item_ref, b from learner_item_stats where space_id = ${spaceId} and item_ref = any(${refs})` : [];
  const bOf = new Map(stats.map((s) => [s.itemRef, s.b]));
  const theta = ability?.theta ?? 0;
  const out = new Map<string, number>();
  for (const p of pool) {
    const c = byKey.get(p.key);
    const ab = abilityNow(theta + (c?.delta ?? 0), c?.lastSeenAt ? new Date(c.lastSeenAt) : null, c?.intervalDays ?? 0);
    const q = p.question;
    const g = guessFor(q.type, "options" in q ? q.options.length : 0, q.type === "multi" ? q.answers.length : 1);
    out.set(p.ref, predict(ab, bOf.get(p.ref) ?? PRIOR_B[(q.difficulty as Difficulty) ?? "medium"], g));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* The lecturer's view                                                 */
/* ------------------------------------------------------------------ */

export async function classAdaptive(spaceId: string) {
  await ensureMemorySchema();
  const sql = db();
  const settings = await spaceSettings(spaceId);
  // Students whose memory is paused or waiting for a guardian's consent are listed without anything about them.
  const students = await sql<{ id: string; name: string; memory: boolean }[]>`
    select u.id, u.name, ((not u.needs_guardian_consent or u.guardian_consent_at is not null) and not coalesce(p.paused, false)) as memory
    from space_members m join users u on u.id = m.user_id left join learner_profiles p on p.user_id = u.id
    where m.space_id = ${spaceId} and m.role = 'student' order by u.name limit 300`;
  const [owner] = await sql<{ ownerId: string }[]>`select owner_id from spaces where id = ${spaceId}`;
  const catalog = await buildCatalog(spaceId, owner?.ownerId ?? "", undefined, { ...settings, hidden: [] });
  const visible = catalog.filter((c) => !settings.hidden.includes(c.key));
  const states = await loadStatesFor(students.filter((st) => st.memory).map((st) => st.id), spaceId);
  const perStudent = students.map((st) => {
    if (!st.memory) return { id: st.id, name: st.name, graded: 0, enoughData: false, memory: false, next: null, flagged: [] as string[] };
    const mine = states.get(st.id) ?? [];
    const graded = mine.reduce((n, c) => n + c.graded, 0);
    const d = decide({ catalog: visible, states: mine, settings, today: { reteaches: {}, taken: {} } });
    return {
      id: st.id,
      name: st.name,
      graded,
      // Nobody is labelled on a handful of answers.
      enoughData: graded >= 5,
      memory: true,
      next: { kind: d.chosen.kind, title: d.chosen.title, forTeacher: d.chosen.forTeacher },
      flagged: d.flagged,
    };
  });
  const conceptCounts = await sql<{ conceptKey: string; students: number; known: number }[]>`
    select c.concept_key, count(*)::int as students,
      count(*) filter (where c.attempts >= 3 and c.last_outcome >= 0.7)::int as known
    from learner_concepts c join space_members m on m.space_id = c.space_id and m.user_id = c.user_id and m.role = 'student'
    where c.space_id = ${spaceId} group by 1`;
  const counts = new Map(conceptCounts.map((c) => [c.conceptKey, c]));
  return {
    settings,
    concepts: catalog.map((c) => ({ key: c.key, label: c.label, docId: c.docId, docTitle: c.docTitle, hasLesson: Boolean(c.lesson), hasLab: Boolean(c.lesson?.hasLab), labKind: c.lesson?.lab?.kind ?? null, questions: c.questions, hidden: settings.hidden.includes(c.key), students: counts.get(c.key)?.students ?? 0, known: counts.get(c.key)?.known ?? 0 })),
    documents: [...new Map(catalog.map((c) => [c.docId, { id: c.docId, title: c.docTitle }])).values()],
    students: perStudent,
    metrics: await adaptiveMetrics(spaceId),
  };
}

/**
 * Is it working? Prediction accuracy (scored on predictions made before each answer) against two simple baselines,
 * how often students take the suggested step and finish it, and how often the same mistake comes back within 14 days.
 * Without a comparison group, "followed vs ignored" isn't a fair test, so it is not reported as one.
 */
export async function adaptiveMetrics(spaceId: string) {
  const sql = db();
  const rows = await sql<{ predicted: number; outcome: number; baseStudent: number | null; baseItem: number | null; prior: number }[]>`
    select predicted, outcome, base_student, base_item, coalesce((detail->>'prior')::int, 0) as prior
    from learner_events e join space_members m on m.space_id = e.space_id and m.user_id = e.user_id and m.role = 'student'
      join users u on u.id = e.user_id left join learner_profiles lp on lp.user_id = e.user_id
    where e.space_id = ${spaceId} and e.predicted is not null and e.outcome is not null and coalesce((e.detail->>'weight')::real, 1) >= 0.5
      and e.created_at > now() - interval '90 days'
      and (not u.needs_guardian_consent or u.guardian_consent_at is not null) and not coalesce(lp.paused, false)
    order by e.created_at desc limit 20000`;
  const model = calibration(rows.map((r) => ({ p: r.predicted, outcome: r.outcome })));
  const cold = calibration(rows.filter((r) => r.prior < 3).map((r) => ({ p: r.predicted, outcome: r.outcome })));
  const warm = calibration(rows.filter((r) => r.prior >= 3).map((r) => ({ p: r.predicted, outcome: r.outcome })));
  const withStudent = rows.filter((r) => r.baseStudent !== null);
  const withItem = rows.filter((r) => r.baseItem !== null);
  const recs = await sql<{ shown: number; taken: number; completed: number; avgOutcome: number | null }[]>`
    select count(*)::int as shown, count(r.taken_at)::int as taken,
      count(*) filter (where r.taken_at is not null and exists (
        select 1 from learner_events e where e.user_id = r.user_id and e.space_id = r.space_id and e.concept_key = any(r.concept_keys)
          and e.outcome is not null and e.created_at between r.taken_at and r.taken_at + interval '24 hours'))::int as completed,
      avg((select avg(e.outcome) from learner_events e where e.user_id = r.user_id and e.space_id = r.space_id and e.concept_key = any(r.concept_keys)
          and e.outcome is not null and e.created_at between r.taken_at and r.taken_at + interval '24 hours'))::real as avg_outcome
    from recommendations r where r.space_id = ${spaceId} and r.created_at > now() - interval '90 days'`;
  const [rep] = await sql<{ mistakes: number; repeats: number }[]>`
    select count(*)::int as mistakes,
      count(*) filter (where exists (select 1 from learner_events p where p.user_id = e.user_id and p.space_id = e.space_id and p.concept_key = e.concept_key
        and p.detail ? 'mistake' and p.created_at < e.created_at and p.created_at > e.created_at - interval '14 days'))::int as repeats
    from learner_events e where e.space_id = ${spaceId} and e.detail ? 'mistake' and e.created_at > now() - interval '90 days'`;
  const r = recs[0];
  return {
    predictions: {
      model,
      cold,
      warm,
      // The model should beat both: the student's running accuracy, and how often the class got that question right first time.
      baselineStudent: { n: withStudent.length, model: calibration(withStudent.map((x) => ({ p: x.predicted, outcome: x.outcome }))).brier, baseline: calibration(withStudent.map((x) => ({ p: x.baseStudent!, outcome: x.outcome }))).brier },
      baselineItem: { n: withItem.length, model: calibration(withItem.map((x) => ({ p: x.predicted, outcome: x.outcome }))).brier, baseline: calibration(withItem.map((x) => ({ p: x.baseItem!, outcome: x.outcome }))).brier },
    },
    recommendations: { shown: r?.shown ?? 0, taken: r?.taken ?? 0, completed: r?.completed ?? 0, acceptance: r?.shown ? round2(r.taken / r.shown) : null, completion: r?.taken ? round2(r.completed / r.taken) : null, outcomeAfter: r?.avgOutcome === null || r?.avgOutcome === undefined ? null : round2(r.avgOutcome) },
    repeatMistakes: { mistakes: rep?.mistakes ?? 0, repeats: rep?.repeats ?? 0, rate: rep?.mistakes ? round2(rep.repeats / rep.mistakes) : null },
    note: "There is no comparison group, so these show how the tutor is doing over time, not a controlled test.",
  };
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export { sigmoid };
