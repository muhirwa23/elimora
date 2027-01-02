import { db } from "../db";

/**
 * Staff looking at students' own data leaves a line in the institution's activity log, so a school can answer
 * "who looked at my child's work?". Only who, what kind of view and which student or course are kept: never the
 * content that was shown.
 */

export const STUDENT_VIEW_ACTION = "student.view";

/** The kinds of view that are logged. Each reads as "<actor> viewed <what>". */
export type StudentViewKind =
  | "course questions"
  | "student profile"
  | "student next steps"
  | "class mistakes"
  /** One student's written test answers, opened for marking. */
  | "exam answers"
  /** A test's list of the class's attempts and marks. */
  | "test results"
  /** A course's students with their average score and mastery (institution portal). */
  | "course results"
  /** "This week" for a course: the students who need help, with reasons. */
  | "class this week"
  /** One student's writing submission with its process record (writing coach). */
  | "writing submission";

/** Every kind, for tests and for the notice that lists what is logged. */
export const STUDENT_VIEW_KINDS: readonly StudentViewKind[] = [
  "course questions", "student profile", "student next steps", "class mistakes", "exam answers", "test results", "course results", "class this week", "writing submission",
];

/** Page polling within this window counts as the same look and isn't logged again. */
export const VIEW_DEDUPE_MINUTES = 30;

export interface StudentViewTarget {
  /** One student's record was opened. */
  studentId?: string;
  /** A class view that lists several students. */
  spaceId?: string;
  institutionId: string | null;
  what: StudentViewKind;
}

/** The audit detail kept for a view: ids and the kind of view only. */
export function viewDetail(t: StudentViewTarget): Record<string, string> {
  const detail: Record<string, string> = { what: t.what };
  if (t.studentId) detail.studentId = t.studentId;
  if (t.spaceId) detail.spaceId = t.spaceId;
  return detail;
}

/** One lock per viewer, view and target, so two requests at once can't both write a line. */
export function viewLockKey(viewerId: string, t: StudentViewTarget): string {
  return `student.view:${viewerId}:${t.what}:${t.studentId ?? ""}:${t.spaceId ?? ""}`;
}

/**
 * Records that `viewer` looked at students' data, unless they already did in the last 30 minutes. Views outside
 * an institution (a personal library has no students) are not logged. A failure to write the line fails the view:
 * staff access to student data is only served when it can be accounted for.
 */
export async function logStudentView(viewer: { id: string }, target: StudentViewTarget): Promise<boolean> {
  if (!target.institutionId || (!target.studentId && !target.spaceId)) return false;
  const detail = viewDetail(target);
  const lockKey = viewLockKey(viewer.id, target);
  const studentId = target.studentId ?? null;
  const spaceId = target.spaceId ?? null;
  return db().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
    const rows = await tx`
      insert into audit_log (institution_id, user_id, action, detail)
      select ${target.institutionId}, ${viewer.id}, ${STUDENT_VIEW_ACTION}, ${tx.json(detail as never)}
      where not exists (
        select 1 from audit_log l
        where l.user_id = ${viewer.id} and l.action = ${STUDENT_VIEW_ACTION}
          and l.created_at > now() - make_interval(mins => ${VIEW_DEDUPE_MINUTES})
          and l.institution_id = ${target.institutionId}
          and l.detail->>'what' = ${target.what}
          and (l.detail->>'studentId') is not distinct from ${studentId}::text
          and (l.detail->>'spaceId') is not distinct from ${spaceId}::text
      )
      returning id`;
    return rows.length > 0;
  });
}
