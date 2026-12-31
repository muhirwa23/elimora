import { db } from "./db";
import { csvCell, csvNumber as n } from "./csv";
import { APP_TIME_ZONE } from "./timezone";
import { cleanLabel, conceptKey, MOCK_HIDDEN_MISTAKE, MOCK_REVEALED_FALLBACK, WRONG } from "./memory/core";
import { safeMistakeText } from "./memory/safe-text";

export { safeMistakeText };

/**
 * "This week" for a course: the ideas students got wrong most, the students who need help (one rule, with the
 * reasons), and how the AI tutor was used. For the course's lecturers and the institution's coordinators only.
 *
 * Every number has one definition, written in DEFINITIONS below and shown on screen and in the CSV. Counts are
 * about the students enrolled in the course now (staff trying things out don't count), over the last 7 days,
 * compared with the 7 days before. Students are never ranked against each other: the help list is sorted by how
 * many reasons apply, then by name, so a lecturer can work down it.
 */

export const WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;

/** The rule for "needs help", in one place. Changing a number here changes the screen text and the CSV too. */
export const HELP_RULE = {
  /** No activity in this course for this many days or more... */
  inactiveDays: 7,
  /** ...counted only for students who joined the course longer ago than this. */
  joinedMoreThanDays: 7,
  /** Average mastery of the course's ideas below this... */
  masteryBelow: 0.45,
  /** ...once the student has at least this many marked answers in the course. */
  minMarkedAnswers: 5,
  /** Average mark of the most recent tests and quizzes below this... */
  testsBelow: 0.5,
  /** ...over this many of the latest ones (or fewer, if they have taken fewer). */
  lastTests: 3,
} as const;

export const HELP_RULE_TEXT =
  `A student is listed when at least one of these is true: no activity in this course for ${HELP_RULE.inactiveDays} days or more ` +
  `(only for students who joined more than ${HELP_RULE.joinedMoreThanDays} days ago); mastery of the course's ideas below ` +
  `${Math.round(HELP_RULE.masteryBelow * 100)}% after at least ${HELP_RULE.minMarkedAnswers} marked answers; or an average below ` +
  `${Math.round(HELP_RULE.testsBelow * 100)}% on their last ${HELP_RULE.lastTests} tests or quizzes.`;

export const HELP_LIST_NOTE = "This list is for helping students, not ranking them. Only staff can see it.";

/** One plain definition per number. Keys match the fields of ClassWeek. */
export const DEFINITIONS = {
  window: `The last ${WINDOW_DAYS} days up to now, compared with the ${WINDOW_DAYS} days before.`,
  wrong: "Wrong answers: marked answers under 50% in quizzes, tests, practice, flashcards, lesson questions and labs.",
  students: "Students: how many different students gave at least one of those wrong answers.",
  repeat: "Repeat mistakes: wrong answers from a student who had already got this idea wrong in an earlier quiz, test, lesson or practice.",
  change: "Change: wrong answers this week minus wrong answers the week before.",
  misconception: "Common mistake: the most frequent mistake students made on this idea this week, as the tutor recorded it.",
  activity: "Activity in this course: a tutor question, a marked answer, a test or quiz, or opening a material.",
  tutorQuestions: "Tutor questions: questions students typed to the AI tutor in this course's chats.",
  studentsUsingTutor: "Students using the tutor: students who asked the tutor at least one question, out of all enrolled students.",
  markedAnswers: "Marked answers: answers the app marked in quizzes, tests, practice, flashcards, lesson questions and labs.",
  lessonsUsed: "Whiteboard lessons used: lessons in which a student answered a quick question, used a lab or asked a question. Opening a lesson alone isn't recorded.",
  quizAttempts: "Quiz attempts: quizzes students handed in.",
  practiceRounds: "Practice rounds: rounds of 'Practise what's due' that were marked.",
  examAttempts: "Test attempts: tests (exams) students handed in.",
  busiestDay: "Busiest day: the day with the most tutor questions and marked answers together.",
  topics: "Topics asked about: ideas the tutor's answers touched, counted once per question. Only ideas a student has already met in a quiz or lesson are recognised.",
} as const;

/* ------------------------------------------------------------------ */
/* Pure parts (unit tested)                                            */
/* ------------------------------------------------------------------ */

export interface WeekWindow {
  /** Start of this week (inclusive), ISO time. */
  start: string;
  /** Now (exclusive end), ISO time. */
  end: string;
  /** Start of the week before (inclusive); it ends where this week starts. */
  previousStart: string;
  days: number;
  timeZone: string;
}

export function weekWindow(now: Date = new Date()): WeekWindow {
  const end = now.getTime();
  return {
    start: new Date(end - WINDOW_DAYS * DAY_MS).toISOString(),
    end: new Date(end).toISOString(),
    previousStart: new Date(end - 2 * WINDOW_DAYS * DAY_MS).toISOString(),
    days: WINDOW_DAYS,
    timeZone: APP_TIME_ZONE,
  };
}

/** Which week a moment falls in: "this", "last", or null when outside both. */
export function weekOf(at: Date | string, w: WeekWindow): "this" | "last" | null {
  const t = new Date(at).getTime();
  if (t >= Date.parse(w.start) && t < Date.parse(w.end)) return "this";
  if (t >= Date.parse(w.previousStart) && t < Date.parse(w.start)) return "last";
  return null;
}

/** "24 Dec – 31 Dec 2026", in the app's time zone. */
export function windowLabel(w: WeekWindow): string {
  const f = (iso: string, year: boolean) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: w.timeZone }).format(new Date(iso));
  return `${f(w.start, false)} – ${f(w.end, true)}`;
}

/** Whole days between two moments, rounded down. */
export const daysBetween = (from: Date | string, to: Date | string) => Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / DAY_MS));

export interface StudentSignals {
  id: string;
  name: string;
  email?: string | null;
  joinedAt: Date | string;
  /** Latest activity in this course, of any kind; null when there has been none. */
  lastActiveAt: Date | string | null;
  /** Average stored mastery of the ideas they have been marked on in this course (0..1), or null. */
  mastery: number | null;
  /** Marked answers in this course, all time. */
  markedAnswers: number;
  /** Marks (0..1) of their latest submitted tests and quizzes in this course, newest first. */
  recentMarks: number[];
}

export type HelpReasonCode = "inactive" | "mastery" | "tests";
export interface HelpReason {
  code: HelpReasonCode;
  text: string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The reasons the rule lists this student for, in a fixed order; empty when the student isn't listed. */
export function helpReasons(s: StudentSignals, now: Date = new Date()): HelpReason[] {
  const out: HelpReason[] = [];
  const joinedDays = daysBetween(s.joinedAt, now);
  if (joinedDays > HELP_RULE.joinedMoreThanDays) {
    if (!s.lastActiveAt) out.push({ code: "inactive", text: `No activity since joining ${joinedDays} days ago` });
    else {
      const idle = daysBetween(s.lastActiveAt, now);
      if (idle >= HELP_RULE.inactiveDays) out.push({ code: "inactive", text: `No activity in ${idle} days` });
    }
  }
  if (s.mastery !== null && Number.isFinite(s.mastery) && s.markedAnswers >= HELP_RULE.minMarkedAnswers && s.mastery < HELP_RULE.masteryBelow) {
    out.push({ code: "mastery", text: `Mastery ${pct(s.mastery)}` });
  }
  const marks = s.recentMarks.filter((m) => Number.isFinite(m)).slice(0, HELP_RULE.lastTests);
  if (marks.length) {
    const avg = marks.reduce((a, b) => a + b, 0) / marks.length;
    if (avg < HELP_RULE.testsBelow) {
      out.push({ code: "tests", text: marks.length === 1 ? `Last test ${pct(avg)}` : `Last ${marks.length} tests average ${pct(avg)}` });
    }
  }
  return out;
}

export interface StudentNeedingHelp {
  id: string;
  name: string;
  /** Only filled for viewers allowed to export student details. */
  email?: string;
  reasons: HelpReason[];
}

const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

/** Students the rule lists, most reasons first, then by name. Never a ranking by marks. */
export function studentsNeedingHelp(list: StudentSignals[], now: Date = new Date(), withEmail = false): StudentNeedingHelp[] {
  return list
    .map((s) => ({ s, reasons: helpReasons(s, now) }))
    .filter((x) => x.reasons.length > 0)
    .sort((a, b) => b.reasons.length - a.reasons.length || byName(a.s.name, b.s.name) || a.s.id.localeCompare(b.s.id))
    .map(({ s, reasons }) => ({ id: s.id, name: s.name, ...(withEmail && s.email ? { email: s.email } : {}), reasons }));
}

export interface IdeaCounts {
  key: string;
  label: string;
  wrong: number;
  students: number;
  repeat: number;
  wrongLastWeek: number;
}

export interface WeekIdea extends IdeaCounts {
  change: number;
  /** No wrong answers on it the week before. */
  isNew: boolean;
  misconception: { text: string; students: number } | null;
  /** A practice page for students that can target this idea, when the class has approved quiz questions on it. */
  practiceHref: string | null;
}

/** Most wrong answers this week first; ties go to more students affected, then to the label A–Z. */
export function rankIdeas<T extends IdeaCounts>(rows: T[], n = 5): T[] {
  return rows
    .filter((r) => r.wrong > 0)
    .sort((a, b) => b.wrong - a.wrong || b.students - a.students || byName(a.label, b.label) || a.key.localeCompare(b.key))
    .slice(0, n);
}

/**
 * The most common mistake per idea: most students first, then the shorter text, then A–Z. Only safe texts count
 * (safeMistakeText), and texts that read the same once made safe are added together.
 */
export function commonMistakes(rows: { key: string; text: string; students: number }[]): Map<string, { text: string; students: number }> {
  const merged = new Map<string, { key: string; text: string; students: number }>();
  for (const r of rows) {
    const text = safeMistakeText(r.text);
    if (!text) continue;
    const id = `${r.key}\u0000${text}`;
    const m = merged.get(id);
    if (m) m.students += r.students;
    else merged.set(id, { key: r.key, text, students: r.students });
  }
  const out = new Map<string, { text: string; students: number }>();
  for (const r of merged.values()) {
    const text = r.text;
    const cur = out.get(r.key);
    if (!cur || r.students > cur.students || (r.students === cur.students && (text.length < cur.text.length || (text.length === cur.text.length && text < cur.text)))) {
      out.set(r.key, { text, students: r.students });
    }
  }
  return out;
}

export function practiceHref(spaceId: string, key: string): string {
  return `/app/spaces/${spaceId}/practice?${new URLSearchParams({ concepts: key, n: "5" })}`;
}

export function buildIdeas(
  spaceId: string,
  counts: IdeaCounts[],
  mistakes: { key: string; text: string; students: number }[],
  practiceKeys: Set<string> | null,
  n = 5,
): WeekIdea[] {
  const common = commonMistakes(mistakes);
  return rankIdeas(counts, n).map((r) => ({
    ...r,
    change: r.wrong - r.wrongLastWeek,
    isNew: r.wrongLastWeek === 0,
    misconception: common.get(r.key) ?? null,
    practiceHref: practiceKeys?.has(r.key) ? practiceHref(spaceId, r.key) : null,
  }));
}

/** The day with the most actions; a tie goes to the more recent day. Null when nothing happened. */
export function busiestDay(days: { day: string; actions: number }[]): { day: string; actions: number } | null {
  let best: { day: string; actions: number } | null = null;
  for (const d of days) {
    if (d.actions <= 0) continue;
    if (!best || d.actions > best.actions || (d.actions === best.actions && d.day > best.day)) best = { day: d.day, actions: d.actions };
  }
  return best;
}

/** Adds up per-day counts from several sources into one list, by day. */
export function mergeDays(...lists: { day: string; n: number }[][]): { day: string; actions: number }[] {
  const by = new Map<string, number>();
  for (const l of lists) for (const r of l) by.set(r.day, (by.get(r.day) ?? 0) + Number(r.n || 0));
  return [...by.entries()].map(([day, actions]) => ({ day, actions })).sort((a, b) => a.day.localeCompare(b.day));
}

export function rankTopics(rows: { key: string; label: string; students: number; times: number }[], n = 5) {
  return [...rows].sort((a, b) => b.students - a.students || b.times - a.times || byName(a.label, b.label) || a.key.localeCompare(b.key)).slice(0, n);
}

export interface WeekAiUse {
  enrolled: number;
  tutorQuestions: number;
  tutorQuestionsLastWeek: number;
  studentsUsingTutor: number;
  studentsUsingTutorLastWeek: number;
  markedAnswers: number;
  lessonsUsed: number;
  quizAttempts: number;
  practiceRounds: number;
  examAttempts: number;
  busiestDay: { day: string; actions: number } | null;
  topics: { key: string; label: string; students: number; times: number }[];
}

export interface ClassWeek {
  spaceId: string;
  spaceName: string;
  window: WeekWindow & { label: string };
  ideas: WeekIdea[];
  help: { rule: string; note: string; students: StudentNeedingHelp[] };
  aiUse: WeekAiUse;
  definitions: typeof DEFINITIONS;
}

/* ------------------------------------------------------------------ */
/* Reading the database                                                */
/* ------------------------------------------------------------------ */

interface RawWeek {
  ideas: Map<string, IdeaCounts[]>;
  mistakes: Map<string, { key: string; text: string; students: number }[]>;
  students: Map<string, StudentSignals[]>;
  ai: Map<string, Omit<WeekAiUse, "busiestDay" | "topics"> & { days: { day: string; actions: number }[] }>;
  topics: Map<string, WeekAiUse["topics"]>;
}

const push = <T,>(m: Map<string, T[]>, k: string, v: T) => {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
};

/** Everything for several courses at once, grouped by course: one round of queries, whatever the number of courses. */
async function readWeek(spaceIds: string[], w: WeekWindow): Promise<RawWeek> {
  const sql = db();
  const ids = spaceIds;
  const raw: RawWeek = { ideas: new Map(), mistakes: new Map(), students: new Map(), ai: new Map(), topics: new Map() };
  if (!ids.length) return raw;
  const start = w.start, end = w.end, prev = w.previousStart;
  // The course's students now: enrolled as students, with an active membership at the course's institution.
  const st = () => sql`
    select sm.space_id, sm.user_id, sm.joined_at from space_members sm
    join spaces sp on sp.id = sm.space_id
    join memberships mb on mb.user_id = sm.user_id and mb.institution_id = sp.institution_id and mb.status = 'active'
    where sm.role = 'student' and sm.space_id = any(${ids}::uuid[])`;

  const [ideaRows, mistakeRows, studentRows, aiRows, dayRows, topicRows] = await Promise.all([
    sql<{ spaceId: string; conceptKey: string; label: string; wrong: number; students: number; repeat: number; wrongLastWeek: number }[]>`
      with st as (${st()}),
      ev as (
        select e.id, e.space_id, e.user_id, e.concept_key, e.label, e.created_at, coalesce(e.source_type, '') || ':' || coalesce(e.source_id, e.id::text) as src
        from learner_events e join st on st.space_id = e.space_id and st.user_id = e.user_id
        where e.space_id = any(${ids}::uuid[]) and e.outcome is not null and e.outcome < ${WRONG}
          and e.created_at >= ${prev}::timestamptz and e.created_at < ${end}::timestamptz
      )
      select ev.space_id, ev.concept_key, (array_agg(ev.label order by ev.created_at desc))[1] as label,
        count(*) filter (where ev.created_at >= ${start}::timestamptz)::int as wrong,
        count(distinct ev.user_id) filter (where ev.created_at >= ${start}::timestamptz)::int as students,
        count(*) filter (where ev.created_at < ${start}::timestamptz)::int as wrong_last_week,
        count(*) filter (where ev.created_at >= ${start}::timestamptz and exists (
          select 1 from learner_events p
          where p.space_id = ev.space_id and p.concept_key = ev.concept_key and p.user_id = ev.user_id
            and p.outcome is not null and p.outcome < ${WRONG} and p.created_at < ev.created_at
            and coalesce(p.source_type, '') || ':' || coalesce(p.source_id, p.id::text) <> ev.src))::int as repeat
      from ev group by ev.space_id, ev.concept_key`,
    sql<{ spaceId: string; conceptKey: string; text: string; students: number }[]>`
      with st as (${st()})
      select c.space_id, c.concept_key, btrim(c.misconception) as text, count(*)::int as students
      from learner_concepts c join st on st.space_id = c.space_id and st.user_id = c.user_id
      where c.space_id = any(${ids}::uuid[]) and c.misconception is not null and btrim(c.misconception) <> ''
        and c.misconception_at >= ${start}::timestamptz and c.misconception_at < ${end}::timestamptz
      group by 1, 2, 3`,
    sql<{ spaceId: string; userId: string; name: string; email: string; joinedAt: Date; lastActiveAt: Date | null; mastery: number | null; markedAnswers: number; recentMarks: number[] | null }[]>`
      with st as (${st()})
      select st.space_id, st.user_id, u.name, u.email, st.joined_at,
        greatest(
          (select max(e.created_at) from learner_events e where e.user_id = st.user_id and e.space_id = st.space_id),
          (select max(m.created_at) from chats c join messages m on m.chat_id = c.id and m.role = 'user'
             where c.user_id = st.user_id and c.space_id = st.space_id),
          (select max(coalesce(t.submitted_at, t.started_at)) from attempts t where t.user_id = st.user_id and t.space_id = st.space_id),
          (select max(v.last_viewed_at) from document_views v join documents d on d.id = v.document_id
             where v.user_id = st.user_id and d.space_id = st.space_id)
        ) as last_active_at,
        (select avg(c.mastery)::float8 from learner_concepts c where c.user_id = st.user_id and c.space_id = st.space_id and c.attempts > 0) as mastery,
        (select count(*)::int from learner_events e where e.user_id = st.user_id and e.space_id = st.space_id and e.outcome is not null) as marked_answers,
        -- Answers still waiting for the lecturer's marking count neither for nor against the student: they are taken
        -- out of the attempt's total, and an attempt with nothing marked yet is left out.
        (select array_agg(x.mark order by x.at desc) from (
           select (t.score / nullif(t.max_score - coalesce(pm.pending_max, 0), 0))::float8 as mark, t.submitted_at as at
           from attempts t
           left join lateral (
             select sum((r->>'max')::float8) as pending_max
             from jsonb_array_elements(case when jsonb_typeof(t.results->'results') = 'array' then t.results->'results'
                                            when jsonb_typeof(t.results) = 'array' then t.results else '[]'::jsonb end) r
             where (r->>'pending')::boolean is true
           ) pm on true
           where t.user_id = st.user_id and t.space_id = st.space_id and t.submitted_at is not null and t.max_score > 0 and t.score is not null
             and t.max_score - coalesce(pm.pending_max, 0) > 0
           order by t.submitted_at desc limit ${HELP_RULE.lastTests}) x) as recent_marks
      from st join users u on u.id = st.user_id`,
    sql<{ spaceId: string; enrolled: number; tutorQuestions: number; tutorQuestionsLastWeek: number; studentsUsingTutor: number; studentsUsingTutorLastWeek: number; markedAnswers: number; lessonsUsed: number; quizAttempts: number; practiceRounds: number; examAttempts: number }[]>`
      with st as (${st()}),
      q as (
        select c.space_id, c.user_id, m.created_at from chats c join messages m on m.chat_id = c.id and m.role = 'user'
        join st on st.space_id = c.space_id and st.user_id = c.user_id
        where c.space_id = any(${ids}::uuid[]) and m.created_at >= ${prev}::timestamptz and m.created_at < ${end}::timestamptz
      ),
      ev as (
        select e.space_id, e.user_id, e.kind, e.outcome, e.source_type, e.source_id from learner_events e
        join st on st.space_id = e.space_id and st.user_id = e.user_id
        where e.space_id = any(${ids}::uuid[]) and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz
      ),
      tr as (
        select t.space_id, t.exam_id, t.set_id from attempts t join st on st.space_id = t.space_id and st.user_id = t.user_id
        where t.space_id = any(${ids}::uuid[]) and t.submitted_at >= ${start}::timestamptz and t.submitted_at < ${end}::timestamptz
      )
      select sp.id as space_id,
        (select count(*)::int from st where st.space_id = sp.id) as enrolled,
        (select count(*)::int from q where q.space_id = sp.id and q.created_at >= ${start}::timestamptz) as tutor_questions,
        (select count(*)::int from q where q.space_id = sp.id and q.created_at < ${start}::timestamptz) as tutor_questions_last_week,
        (select count(distinct q.user_id)::int from q where q.space_id = sp.id and q.created_at >= ${start}::timestamptz) as students_using_tutor,
        (select count(distinct q.user_id)::int from q where q.space_id = sp.id and q.created_at < ${start}::timestamptz) as students_using_tutor_last_week,
        (select count(*)::int from ev where ev.space_id = sp.id and ev.outcome is not null) as marked_answers,
        (select count(distinct (ev.user_id, ev.source_id))::int from ev join study_sets s on s.id::text = ev.source_id and s.kind = 'whiteboard'
           where ev.space_id = sp.id and ev.source_type = 'study_set') as lessons_used,
        (select count(*)::int from tr where tr.space_id = sp.id and tr.set_id is not null) as quiz_attempts,
        (select count(distinct (ev.user_id, ev.source_id))::int from ev where ev.space_id = sp.id and ev.kind = 'practice' and ev.source_type = 'practice') as practice_rounds,
        (select count(*)::int from tr where tr.space_id = sp.id and tr.exam_id is not null) as exam_attempts
      from spaces sp where sp.id = any(${ids}::uuid[])`,
    sql<{ spaceId: string; day: string; n: number }[]>`
      with st as (${st()})
      select x.space_id, x.day, count(*)::int as n from (
        select c.space_id, to_char(m.created_at at time zone ${w.timeZone}, 'YYYY-MM-DD') as day
        from chats c join messages m on m.chat_id = c.id and m.role = 'user' join st on st.space_id = c.space_id and st.user_id = c.user_id
        where c.space_id = any(${ids}::uuid[]) and m.created_at >= ${start}::timestamptz and m.created_at < ${end}::timestamptz
        union all
        select e.space_id, to_char(e.created_at at time zone ${w.timeZone}, 'YYYY-MM-DD') as day
        from learner_events e join st on st.space_id = e.space_id and st.user_id = e.user_id
        where e.space_id = any(${ids}::uuid[]) and e.outcome is not null and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz
      ) x group by 1, 2`,
    sql<{ spaceId: string; conceptKey: string; label: string; students: number; times: number }[]>`
      with st as (${st()})
      select e.space_id, e.concept_key, (array_agg(e.label order by e.created_at desc))[1] as label,
        count(distinct e.user_id)::int as students, count(*)::int as times
      from learner_events e join st on st.space_id = e.space_id and st.user_id = e.user_id
      where e.space_id = any(${ids}::uuid[]) and e.kind in ('chat', 'reteach')
        and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz
      group by 1, 2`,
  ]);

  for (const r of ideaRows) push(raw.ideas, r.spaceId, { key: r.conceptKey, label: r.label, wrong: r.wrong, students: r.students, repeat: r.repeat, wrongLastWeek: r.wrongLastWeek });
  for (const r of mistakeRows) push(raw.mistakes, r.spaceId, { key: r.conceptKey, text: r.text, students: r.students });
  for (const r of studentRows) {
    push(raw.students, r.spaceId, {
      id: r.userId,
      name: r.name,
      email: r.email,
      joinedAt: r.joinedAt,
      lastActiveAt: r.lastActiveAt,
      mastery: r.mastery === null ? null : Number(r.mastery),
      markedAnswers: r.markedAnswers,
      recentMarks: (r.recentMarks ?? []).map(Number),
    });
  }
  const days = new Map<string, { day: string; n: number }[]>();
  for (const r of dayRows) push(days, r.spaceId, { day: r.day, n: r.n });
  for (const r of aiRows) {
    const { spaceId, ...counts } = r;
    raw.ai.set(spaceId, { ...counts, days: mergeDays(days.get(spaceId) ?? []) });
  }
  for (const r of topicRows) push(raw.topics, r.spaceId, { key: r.conceptKey, label: r.label, students: r.students, times: r.times });
  return raw;
}

/** Concept keys that "Practise what's due" can serve to students: from approved, ready quizzes they can see. */
async function practiceKeys(spaceId: string): Promise<Set<string>> {
  const rows = await db()<{ concepts: (string | null)[] | null }[]>`
    select (select array_agg(q->>'concept') from jsonb_array_elements(case when jsonb_typeof(s.content->'questions') = 'array' then s.content->'questions' else '[]'::jsonb end) q) as concepts
    from study_sets s left join documents d on d.id = s.document_id
    where s.space_id = ${spaceId} and s.kind = 'quiz' and s.status = 'ready' and s.content is not null and s.approved_at is not null
      and (s.document_id is null or d.visibility = 'published')
    order by s.created_at desc limit 30`;
  const keys = new Set<string>();
  for (const r of rows) for (const c of r.concepts ?? []) keys.add(conceptKey(cleanLabel(c ?? "")));
  return keys;
}

const EMPTY_AI: Omit<WeekAiUse, "busiestDay" | "topics"> = {
  enrolled: 0, tutorQuestions: 0, tutorQuestionsLastWeek: 0, studentsUsingTutor: 0, studentsUsingTutorLastWeek: 0, markedAnswers: 0,
  lessonsUsed: 0, quizAttempts: 0, practiceRounds: 0, examAttempts: 0,
};

function assemble(space: { id: string; name: string }, raw: RawWeek, w: WeekWindow, now: Date, opts: { withEmail: boolean; ideas: number; practice: Set<string> | null }): ClassWeek {
  const ai = raw.ai.get(space.id);
  const { days, ...counts } = ai ?? { ...EMPTY_AI, days: [] };
  return {
    spaceId: space.id,
    spaceName: space.name,
    window: { ...w, label: windowLabel(w) },
    ideas: buildIdeas(space.id, raw.ideas.get(space.id) ?? [], raw.mistakes.get(space.id) ?? [], opts.practice, opts.ideas),
    help: { rule: HELP_RULE_TEXT, note: HELP_LIST_NOTE, students: studentsNeedingHelp(raw.students.get(space.id) ?? [], now, opts.withEmail) },
    aiUse: { ...counts, busiestDay: busiestDay(days), topics: rankTopics(raw.topics.get(space.id) ?? []) },
    definitions: DEFINITIONS,
  };
}

/** This week for one course, with the five ideas, the help list and AI use. */
export async function courseWeek(space: { id: string; name: string }, opts: { withEmail?: boolean; now?: Date } = {}): Promise<ClassWeek> {
  const now = opts.now ?? new Date();
  const w = weekWindow(now);
  const [raw, practice] = await Promise.all([readWeek([space.id], w), practiceKeys(space.id)]);
  return assemble(space, raw, w, now, { withEmail: Boolean(opts.withEmail), ideas: 5, practice });
}

export interface CourseWeekRow {
  id: string;
  name: string;
  courseCode: string | null;
  department: string | null;
  ideas: { key: string; label: string; wrong: number; students: number; change: number }[];
  needingHelp: number;
  aiUse: Omit<WeekAiUse, "topics">;
}

/** One row per course for coordinators and deans: top 3 ideas, how many students need help, AI use. No names. */
export async function institutionWeek(
  courses: { id: string; name: string; courseCode: string | null; department: string | null }[],
  opts: { now?: Date } = {},
): Promise<{ window: ClassWeek["window"]; rule: string; courses: CourseWeekRow[] }> {
  const now = opts.now ?? new Date();
  const w = weekWindow(now);
  const raw = await readWeek(courses.map((c) => c.id), w);
  return {
    window: { ...w, label: windowLabel(w) },
    rule: HELP_RULE_TEXT,
    courses: courses.map((c) => {
      const week = assemble(c, raw, w, now, { withEmail: false, ideas: 3, practice: null });
      const { topics: _topics, ...ai } = week.aiUse;
      void _topics;
      return {
        id: c.id,
        name: c.name,
        courseCode: c.courseCode,
        department: c.department,
        ideas: week.ideas.map((i) => ({ key: i.key, label: i.label, wrong: i.wrong, students: i.students, change: i.change })),
        needingHelp: week.help.students.length,
        aiUse: ai,
      };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Spreadsheets                                                        */
/* ------------------------------------------------------------------ */

const line = (cells: unknown[]) => cells.map(csvCell).join(",");

/** One file with three sections (ideas, students who need help, AI use), each with its own header row. */
export function classWeekCsv(week: ClassWeek, opts: { withEmail: boolean }): string {
  const w = week.window;
  const d = week.definitions;
  const out: string[] = [];
  out.push(line(["Algojua: this week in a course"]));
  out.push(line(["Course", week.spaceName]));
  out.push(line(["From", w.start, "To", w.end, "Time zone", w.timeZone]));
  out.push(line(["Window", d.window]));
  out.push("");
  out.push(line(["Section 1: Most misunderstood ideas"]));
  out.push(line(["idea", "wrong_answers", "students", "repeat_mistakes", "wrong_answers_week_before", "change", "common_mistake", "common_mistake_students"]));
  for (const i of week.ideas) out.push(line([i.label, n(i.wrong), n(i.students), n(i.repeat), n(i.wrongLastWeek), n(i.change), i.misconception?.text ?? "", n(i.misconception?.students ?? "")]));
  if (!week.ideas.length) out.push(line(["No wrong answers this week"]));
  for (const k of ["wrong", "students", "repeat", "change", "misconception"] as const) out.push(line(["Definition", d[k]]));
  out.push("");
  out.push(line(["Section 2: Students who need help"]));
  out.push(line(["Note", week.help.note]));
  out.push(line(["Rule", week.help.rule]));
  out.push(line(opts.withEmail ? ["name", "email", "reasons"] : ["name", "reasons"]));
  for (const s of week.help.students) {
    const reasons = s.reasons.map((r) => r.text).join("; ");
    out.push(line(opts.withEmail ? [s.name, s.email ?? "", reasons] : [s.name, reasons]));
  }
  if (!week.help.students.length) out.push(line(["Nobody needs help under this rule right now"]));
  out.push("");
  const a = week.aiUse;
  out.push(line(["Section 3: AI use"]));
  out.push(line(["measure", "this_week", "week_before", "definition"]));
  out.push(line(["tutor_questions", n(a.tutorQuestions), n(a.tutorQuestionsLastWeek), d.tutorQuestions]));
  out.push(line(["students_using_tutor", n(a.studentsUsingTutor), n(a.studentsUsingTutorLastWeek), d.studentsUsingTutor]));
  out.push(line(["enrolled_students", n(a.enrolled), "", "Students enrolled in the course now."]));
  out.push(line(["marked_answers", n(a.markedAnswers), "", d.markedAnswers]));
  out.push(line(["whiteboard_lessons_used", n(a.lessonsUsed), "", d.lessonsUsed]));
  out.push(line(["quiz_attempts", n(a.quizAttempts), "", d.quizAttempts]));
  out.push(line(["practice_rounds", n(a.practiceRounds), "", d.practiceRounds]));
  out.push(line(["test_attempts", n(a.examAttempts), "", d.examAttempts]));
  out.push(line(["busiest_day", a.busiestDay ? `${a.busiestDay.day} (${a.busiestDay.actions})` : "", "", d.busiestDay]));
  out.push("");
  out.push(line(["topic_asked_about", "students", "times", d.topics]));
  for (const t of a.topics) out.push(line([t.label, n(t.students), n(t.times)]));
  return out.join("\n") + "\n";
}

export function institutionWeekCsv(data: { window: ClassWeek["window"]; rule?: string; courses: CourseWeekRow[] }): string {
  const head = [
    "course", "code", "department", "from", "to", "idea_1", "idea_1_wrong", "idea_2", "idea_2_wrong", "idea_3", "idea_3_wrong",
    "students_needing_help", "enrolled_students", "tutor_questions", "students_using_tutor", "marked_answers", "whiteboard_lessons_used",
    "quiz_attempts", "practice_rounds", "test_attempts", "busiest_day",
  ];
  const rows = data.courses.map((c) => {
    const ideas = [0, 1, 2].flatMap((i) => [c.ideas[i]?.label ?? "", n(c.ideas[i]?.wrong ?? "")]);
    const a = c.aiUse;
    return line([
      c.name, c.courseCode ?? "", c.department ?? "", data.window.start, data.window.end, ...ideas,
      ...[c.needingHelp, a.enrolled, a.tutorQuestions, a.studentsUsingTutor, a.markedAnswers, a.lessonsUsed, a.quizAttempts, a.practiceRounds, a.examAttempts].map(n),
      a.busiestDay?.day ?? "",
    ]);
  });
  return [line(head), ...rows].join("\n") + "\n";
}
