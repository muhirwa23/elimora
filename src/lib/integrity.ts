// Test integrity: how much the tutor may help while a student is taking a test, and when a test's time is up.
//
// A lecturer sets a help level per exam (settings.helpLevel), with a course default (spaces.settings.helpLevel):
//   open  - the tutor helps as usual;
//   hints - the tutor only gives hints, never a final answer or worked solution;
//   off   - the tutor is switched off until the test is handed in.
// The level applies while the student has an open attempt on a published exam, in every space (their personal library and
// other courses too, so the same question can't be asked somewhere else); with several open tests the strictest one wins.
// Study tools (study sets, practice, mistake fixing, practice exams) wait for the hand-in at both "hints" and "off".
import { db } from "./db";
import { HttpError } from "./http";
import type { Viewer } from "./auth";

export const HELP_LEVELS = ["open", "hints", "off"] as const;
export type HelpLevel = (typeof HELP_LEVELS)[number];
export type TutorMode = "normal" | "hints";

/** Default for a new exam a lecturer makes when they pick nothing and the course has no default. Stored on the exam. */
export const LECTURER_DEFAULT_HELP: HelpLevel = "hints";
/** Answers saved or handed in this long after the clock ends still count (slow phones, slow networks). */
export const GRACE_MS = 30_000;
/** An untimed attempt left open counts as "in a test" for at most this long, so a forgotten attempt can't switch the tutor off for ever. */
export const UNTIMED_ACTIVE_MS = 300 * 60_000;

export const TUTOR_OFF_MESSAGE = "The tutor is switched off while your test is open. You can ask again after you hand it in.";
export const STUDY_TOOLS_WAIT_MESSAGE = "Study tools wait until you hand in your test.";
export const TIME_UP_MESSAGE = "Time is up, so this answer wasn't saved. Your answers saved before the end are kept. Hand in the test to see your result.";

export const HELP_LABEL: Record<HelpLevel, string> = {
  open: "Tutor: open",
  hints: "Tutor: hints only",
  off: "Tutor: off during this test",
};

export function isHelpLevel(v: unknown): v is HelpLevel {
  return typeof v === "string" && (HELP_LEVELS as readonly string[]).includes(v);
}

/**
 * The help level in force for an exam. The exam's own level wins. A learner's own practice exam (or anything in a
 * personal space) is open. Otherwise the course default, and with no default "open": exams made before help levels
 * existed have no level and must keep working as they did. New lecturer exams store their level (newExamHelpLevel).
 */
export function resolveHelpLevel(o: { exam?: unknown; course?: unknown; personalSpace?: boolean; learnerOwn?: boolean }): HelpLevel {
  if (isHelpLevel(o.exam)) return o.exam;
  if (o.personalSpace || o.learnerOwn) return "open";
  if (isHelpLevel(o.course)) return o.course;
  return "open";
}

/** The level to store on a new lecturer exam: the one they picked, else the course default, else "hints". */
export function newExamHelpLevel(picked: unknown, course: unknown): HelpLevel {
  if (isHelpLevel(picked)) return picked;
  if (isHelpLevel(course)) return course;
  return LECTURER_DEFAULT_HELP;
}

const STRICTNESS: Record<HelpLevel, number> = { open: 0, hints: 1, off: 2 };
export const stricter = (a: HelpLevel, b: HelpLevel): HelpLevel => (STRICTNESS[a] >= STRICTNESS[b] ? a : b);

/** When an attempt's time ends (ms since epoch), or null for an untimed exam. */
export function deadlineOf(startedAt: string | Date, timeLimitMinutes: number | null | undefined): number | null {
  if (!timeLimitMinutes || timeLimitMinutes <= 0) return null;
  return new Date(startedAt).getTime() + timeLimitMinutes * 60_000;
}

/** on_time: before the deadline; grace: in the 30 seconds after it (still accepted); late: after that. */
export type TimePhase = "on_time" | "grace" | "late";
export function timePhase(deadline: number | null, now: number): TimePhase {
  if (deadline === null || now <= deadline) return "on_time";
  return now <= deadline + GRACE_MS ? "grace" : "late";
}

/** Whether an unsubmitted attempt still counts as a test in progress for the tutor rules. */
export function attemptIsLive(startedAt: string | Date, timeLimitMinutes: number | null | undefined, now: number): boolean {
  const deadline = deadlineOf(startedAt, timeLimitMinutes);
  if (deadline !== null) return now <= deadline + GRACE_MS;
  return now - new Date(startedAt).getTime() <= UNTIMED_ACTIVE_MS;
}

export interface ActiveTest {
  attemptId: string;
  examId: string;
  title: string;
  helpLevel: HelpLevel;
  deadline: string | null;
}

interface OpenAttemptRow {
  attemptId: string;
  examId: string;
  title: string;
  startedAt: string;
  examSettings: { helpLevel?: unknown; timeLimitMinutes?: number | null } | null;
  createdBy: string | null;
  spaceKind: "class" | "personal";
  spaceSettings: { helpLevel?: unknown } | null;
  dbNow: string;
}

/** Picks the test in progress with the strictest help level from a student's open attempts (pure, for tests). */
export function pickActiveTest(rows: OpenAttemptRow[], userId: string): ActiveTest | null {
  let best: ActiveTest | null = null;
  for (const r of rows) {
    const now = new Date(r.dbNow).getTime();
    const limit = r.examSettings?.timeLimitMinutes ?? null;
    if (!attemptIsLive(r.startedAt, limit, now)) continue;
    const helpLevel = resolveHelpLevel({
      exam: r.examSettings?.helpLevel,
      course: r.spaceSettings?.helpLevel,
      personalSpace: r.spaceKind === "personal",
      learnerOwn: r.createdBy === userId,
    });
    const deadline = deadlineOf(r.startedAt, limit);
    const test = { attemptId: r.attemptId, examId: r.examId, title: r.title, helpLevel, deadline: deadline === null ? null : new Date(deadline).toISOString() };
    if (!best || stricter(helpLevel, best.helpLevel) !== best.helpLevel) best = test;
  }
  return best;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The test this student is taking right now: an open attempt on a published exam, not past its time, with the
 * strictest help level. Every space counts, so a test in one course also limits the tutor in the personal library and
 * in other courses. `spaceId` is kept for callers; pass `{ onlySpace: true }` to look in that one space only.
 */
export async function activeTestFor(userId: string, spaceId?: string | null, o: { onlySpace?: boolean } = {}): Promise<ActiveTest | null> {
  const oneSpace = o.onlySpace && spaceId ? spaceId : null;
  if (oneSpace && !UUID.test(oneSpace)) return null;
  const rows = await db()<OpenAttemptRow[]>`
    select a.id as attempt_id, a.exam_id, e.title, a.started_at, e.settings as exam_settings, e.created_by,
           s.kind as space_kind, s.settings as space_settings, now() as db_now
    from attempts a join exams e on e.id = a.exam_id join spaces s on s.id = a.space_id
    where a.user_id = ${userId} and a.submitted_at is null and e.published
      and (${oneSpace}::uuid is null or a.space_id = ${oneSpace}::uuid)
      and a.started_at > now() - interval '7 days'
    order by a.started_at desc limit 50`;
  return pickActiveTest(rows, userId);
}

/** What the tutor may do for this student now: "normal", or "hints" during a hints-only (or off) test anywhere. Never throws. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- spaceId kept for callers; the rule looks at every space
export async function tutorMode(user: Pick<Viewer, "id">, _spaceId?: string | null): Promise<TutorMode> {
  const test = await activeTestFor(user.id);
  return test && test.helpLevel !== "open" ? "hints" : "normal";
}

/**
 * For the chat and whiteboard tutor. Refuses (403) while the student has a test open, in any space, whose help level
 * is off; otherwise returns the mode to use, so a route needs one call: `const mode = await assertTutorAllowed(user, spaceId)`.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- spaceId kept for callers; the rule looks at every space
export async function assertTutorAllowed(user: Pick<Viewer, "id">, _spaceId?: string | null): Promise<TutorMode> {
  const test = await activeTestFor(user.id);
  if (test?.helpLevel === "off") throw new HttpError(403, TUTOR_OFF_MESSAGE, "tutor_off_during_test");
  return test?.helpLevel === "hints" ? "hints" : "normal";
}

/**
 * For study tools that write whole explanations or answers (study sets, regenerate, practice, mistake fixing,
 * practice exams): refused (403) while any test is open whose level is hints or off. Chat and the whiteboard keep
 * hints mode through assertTutorAllowed instead.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- spaceId kept for callers; the rule looks at every space
export async function assertStudyToolsAllowed(user: Pick<Viewer, "id">, _spaceId?: string | null): Promise<void> {
  const test = await activeTestFor(user.id);
  if (test && test.helpLevel !== "open") throw new HttpError(403, STUDY_TOOLS_WAIT_MESSAGE, "study_tools_during_test");
}

/** Whether this person may have their work sent to an AI model (a school student under 16 needs a guardian's consent first). */
export async function aiConsentFor(userId: string): Promise<boolean> {
  const [u] = await db()<{ needsGuardianConsent: boolean; guardianConsentAt: string | null }[]>`
    select needs_guardian_consent, guardian_consent_at from users where id = ${userId}`;
  if (!u) return false;
  return !u.needsGuardianConsent || !!u.guardianConsentAt;
}

/** Feedback on a written answer that is held for the teacher (no AI marking without consent). */
export const HELD_FOR_TEACHER = "Waiting for your teacher to mark this answer.";
