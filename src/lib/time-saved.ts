// Lecturer time saved: what the app made and marked for a school's lecturers, and an estimate of the hours that saved.
//
// The counts are measured from the database: lessons, quiz questions and flashcards made from a lecturer's material,
// exam questions drafted, and students' exam answers the app marked. The hours are an estimate: each count times the
// minutes the school says that task takes by hand. Algojua starts from the modest figures below and every report says
// they are assumptions the school can change, so a buyer sees measured work and its own judgement of the time.
import { db } from "./db";
import { STAFF_ROLES } from "./identity/permissions";

export const TIME_SAVED_TASKS = ["lesson", "quizQuestion", "flashcard", "examQuestion", "objectiveMarked", "writtenMarked"] as const;
export type TimeSavedTask = (typeof TIME_SAVED_TASKS)[number];
export type MinutesPerTask = Record<TimeSavedTask, number>;

/** Starting minutes per task, by hand. Deliberately modest; a school sets its own in Settings. */
export const DEFAULT_MINUTES: MinutesPerTask = {
  lesson: 30, // planning one lesson on a topic from notes already written
  quizQuestion: 3, // writing one quiz question with its answer
  flashcard: 1, // writing one flashcard
  examQuestion: 6, // writing one exam question with its answer or mark scheme
  objectiveMarked: 0.5, // marking one multiple-choice, true/false or fill-in answer
  writtenMarked: 3, // marking one written answer against a mark scheme
};

export const TASK_LABEL: Record<TimeSavedTask, string> = {
  lesson: "Lessons made",
  quizQuestion: "Quiz questions made",
  flashcard: "Flashcards made",
  examQuestion: "Exam questions drafted",
  objectiveMarked: "Objective answers marked",
  writtenMarked: "Written answers marked",
};

/** The school's minutes, each kept between 0 and 240 and falling back to the default. */
export function minutesFrom(settings: unknown): MinutesPerTask {
  const raw = (settings && typeof settings === "object" ? (settings as Record<string, unknown>).timeSavedMinutes : null) as Record<string, unknown> | null;
  const out = { ...DEFAULT_MINUTES };
  if (raw && typeof raw === "object") {
    for (const k of TIME_SAVED_TASKS) {
      const given = raw[k];
      if (typeof given !== "number" && !(typeof given === "string" && given.trim() !== "")) continue;
      const v = Number(given);
      if (Number.isFinite(v) && v >= 0 && v <= 240) out[k] = Math.round(v * 100) / 100;
    }
  }
  return out;
}

export type TaskCounts = Record<TimeSavedTask, number>;
const zero = (): TaskCounts => ({ lesson: 0, quizQuestion: 0, flashcard: 0, examQuestion: 0, objectiveMarked: 0, writtenMarked: 0 });

export function estimatedMinutes(counts: TaskCounts, minutes: MinutesPerTask): number {
  return TIME_SAVED_TASKS.reduce((a, k) => a + counts[k] * minutes[k], 0);
}

export interface LecturerTimeSaved { userId: string; name: string; counts: TaskCounts; minutes: number }
export interface TimeSavedReport {
  days: number;
  minutesPerTask: MinutesPerTask;
  usingDefaults: boolean;
  totals: TaskCounts;
  minutes: number;
  lecturers: LecturerTimeSaved[];
}

/**
 * Counts for the courses in `courseIds` over the last `days` days, credited to the staff member who made or approved
 * each item. Students' own study sets don't count, and neither do practice quizzes (no lecturer would mark those).
 */
export async function timeSavedReport(institutionId: string, courseIds: string[], days = 90): Promise<TimeSavedReport> {
  const sql = db();
  const [inst] = await sql<{ settings: unknown }[]>`select settings from institutions where id = ${institutionId}`;
  const minutesPerTask = minutesFrom(inst?.settings);
  const usingDefaults = TIME_SAVED_TASKS.every((k) => minutesPerTask[k] === DEFAULT_MINUTES[k]);
  const rows = await sql<{ userId: string; name: string; task: TimeSavedTask; n: number }[]>`
    with staff as (
      select user_id from memberships where institution_id = ${institutionId} and role = any(${STAFF_ROLES}::text[])
    ), sets as (
      select coalesce(s.approved_by, s.created_by) as user_id, s.kind, s.content
      from study_sets s join spaces sp on sp.id = s.space_id
      where s.space_id = any(${courseIds}::uuid[]) and sp.kind = 'class' and s.status = 'ready'
        and coalesce(s.ready_at, s.created_at) > now() - make_interval(days => ${days})
        and coalesce(s.approved_by, s.created_by) in (select user_id from staff)
    ), exams_made as (
      select coalesce(e.approved_by, e.created_by) as user_id, e.id, e.questions, e.created_at
      from exams e join spaces sp on sp.id = e.space_id
      where e.space_id = any(${courseIds}::uuid[]) and sp.kind = 'class' and e.status = 'ready'
        and coalesce(e.approved_by, e.created_by) in (select user_id from staff)
    ), marked as (
      select em.user_id, q.value->>'type' as type
      from attempts t join exams_made em on em.id = t.exam_id
      cross join lateral jsonb_array_elements(coalesce(t.results->'results', '[]'::jsonb)) with ordinality as r(value, i)
      join lateral jsonb_array_elements(coalesce(em.questions, '[]'::jsonb)) with ordinality as q(value, j) on q.j = r.i
      where t.submitted_at > now() - make_interval(days => ${days})
    )
    select x.user_id, u.name, x.task, sum(x.n)::int as n from (
      select user_id, 'lesson' as task, count(*) as n from sets where kind = 'whiteboard' group by user_id
      union all select user_id, 'quizQuestion', sum(jsonb_array_length(coalesce(content->'questions', '[]'::jsonb))) from sets where kind = 'quiz' group by user_id
      union all select user_id, 'flashcard', sum(jsonb_array_length(coalesce(content->'cards', '[]'::jsonb))) from sets where kind = 'flashcards' group by user_id
      union all select user_id, 'examQuestion', sum(jsonb_array_length(coalesce(questions, '[]'::jsonb))) from exams_made
        where created_at > now() - make_interval(days => ${days}) group by user_id
      union all select user_id, 'objectiveMarked', count(*) from marked where coalesce(type, '') <> 'free' group by user_id
      union all select user_id, 'writtenMarked', count(*) from marked where type = 'free' group by user_id
    ) x join users u on u.id = x.user_id
    group by x.user_id, u.name, x.task`;
  const byUser = new Map<string, LecturerTimeSaved>();
  const totals = zero();
  for (const r of rows) {
    const n = Number(r.n) || 0;
    if (!n) continue;
    const row = byUser.get(r.userId) ?? { userId: r.userId, name: r.name, counts: zero(), minutes: 0 };
    row.counts[r.task] += n;
    totals[r.task] += n;
    byUser.set(r.userId, row);
  }
  const lecturers = [...byUser.values()].map((l) => ({ ...l, minutes: estimatedMinutes(l.counts, minutesPerTask) })).sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));
  return { days, minutesPerTask, usingDefaults, totals, minutes: estimatedMinutes(totals, minutesPerTask), lecturers };
}
