import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, HttpError, readJson, route } from "@/lib/http";
import { MailSendError } from "@/lib/mail";
import { rateLimit } from "@/lib/ratelimit";
import { courseScope } from "@/lib/reports";
import { isDepartmentLimited, wideCourseIds } from "@/lib/department-scope";
import { checkRoster, countStatuses, ROSTER_MAX_ROWS, type CheckedRow, type CourseRef } from "@/lib/roster";
import { ensureInvitationBirthYearSchema } from "@/lib/schema-0022";
import { COURSE_OUT_OF_REACH, guardianConsentNeeded, heldSeats, invite, seatStatus } from "@/lib/tenancy";

// Up to 500 invitation emails in one request; a few go out at a time.
export const maxDuration = 300;
const PARALLEL = 3;

const text = (max: number) => z.string().max(max).default("");
const body = z.object({
  mode: z.enum(["preview", "send"]),
  rows: z.array(z.object({
    line: z.number().int().min(1).max(10_000_000),
    name: text(200),
    email: text(320),
    birthYear: text(40),
    course: text(200),
  })).min(1, "Add at least one student."),
  /** Send a fresh invitation to people who already have one waiting (the old link stops working). */
  resendInvited: z.boolean().default(false),
  /** Every row goes to this course (the course page's import); the course column is ignored. */
  courseId: z.string().uuid().nullable().optional(),
});

type SendStatus = "sent" | "mail_failed" | "failed" | "not_sent";
interface RowResult extends Pick<CheckedRow, "line" | "status" | "minor"> {
  note?: string;
  courseName?: string | null;
  result?: SendStatus;
  error?: string;
}

/**
 * Adds a class from a spreadsheet. "preview" checks every row and says what would happen; "send" invites the ready
 * rows through the same invite() as one-by-one invitations, so seat limits, role checks, audit entries and emails
 * are the same. Each row succeeds or fails on its own. Emails are never logged.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { student: ["invite"] });
  const raw = (await readJson(req)) as { rows?: unknown };
  if (Array.isArray(raw?.rows) && raw.rows.length > ROSTER_MAX_ROWS) {
    throw badRequest(`Add up to ${ROSTER_MAX_ROWS} students at a time. Split the list into smaller files.`);
  }
  const input = body.parse(raw);
  if (input.mode === "send") await rateLimit(`roster-send:${user.id}`, 10, 60 * 60_000);
  else await rateLimit(`roster-preview:${user.id}`, 60, 10 * 60_000);
  await ensureInvitationBirthYearSchema();

  const sql = db();
  const inst = m.institutionId;
  const [{ kind }] = await sql<{ kind: string }[]>`select kind from institutions where id = ${inst}`;

  // Courses this person may put students in. A head of department: only their department's (not courses they teach
  // elsewhere, which invite() refuses), and every row needs one, as with their codes.
  const limited = await isDepartmentLimited(m);
  const scope = limited ? (await wideCourseIds(m, "course")) ?? [] : await courseScope(user, m);
  const courseRows = await sql<{ id: string; name: string; courseCode: string | null; status: string }[]>`
    select id, name, course_code, status from spaces where id = any(${scope}::uuid[]) and institution_id = ${inst}`;
  const courses: CourseRef[] = courseRows.map((c) => ({ id: c.id, name: c.name, code: c.courseCode, archived: c.status === "archived" }));
  if (input.courseId) {
    const fixed = courses.find((c) => c.id === input.courseId);
    if (!fixed) throw badRequest("You can't add students to that course.");
    if (fixed.archived) throw badRequest("This course is archived. Restore it before adding students.");
  }

  const emails = [...new Set(input.rows.map((r) => r.email.trim().toLowerCase()).filter(Boolean))];
  const memberRows = await sql<{ email: string }[]>`
    select lower(u.email) as email from memberships mb join users u on u.id = mb.user_id
    where mb.institution_id = ${inst} and mb.status in ('active', 'suspended') and lower(u.email) = any(${emails}::text[])`;
  const invitedRows = await sql<{ email: string }[]>`
    select distinct lower(email) as email from invitations
    where institution_id = ${inst} and status = 'pending' and expires_at > now() and lower(email) = any(${emails}::text[])`;

  const checked = checkRoster(input.rows, {
    members: new Set(memberRows.map((r) => r.email)),
    invited: new Set(invitedRows.map((r) => r.email)),
    courses,
    fixedCourseId: input.courseId ?? null,
    courseRequired: limited,
    minor: (y) => guardianConsentNeeded(kind, y),
  });
  const courseName = new Map(courses.map((c) => [c.id, c.name]));
  const toSend = checked.filter((r) => r.status === "ready" || (input.resendInvited && r.status === "invited"));
  const newStudents = checked.filter((r) => r.status === "ready").length;

  const seats = await seatStatus(sql, inst);
  // Invitations still waiting hold their places too (a resent one keeps its own).
  const pending = await heldSeats(sql, inst);
  const free = Math.max(0, seats.available - pending);
  const seatInfo = { total: seats.seats, used: seats.used, available: seats.available, pendingInvitations: pending, free, needed: newStudents, enough: newStudents <= free };

  const results: RowResult[] = checked.map((r) => ({
    line: r.line, status: r.status, minor: r.minor, note: r.note, courseName: r.courseId ? courseName.get(r.courseId) ?? null : null,
  }));
  const counts = countStatuses(checked);

  if (input.mode === "preview") {
    return Response.json({ rows: results, counts, seats: seatInfo, toSend: toSend.length, institutionKind: kind });
  }

  if (!toSend.length) throw badRequest("No rows are ready to send. Fix the rows marked in the list, then check again.");
  if (!seatInfo.enough) {
    throw new HttpError(409, seats.seats === 0
      ? "Your licence has no student places right now, so no invitations were sent. Renew it on the Licence page."
      : `You have ${free} free student place${free === 1 ? "" : "s"} but ${newStudents} new students in this list, so no invitations were sent.${pending ? ` ${pending} place${pending === 1 ? " is" : "s are"} held by invitations still waiting.` : ""} Add places on the Licence page, or send a shorter list.`,
    "no_seats");
  }

  // One row's failure never stops the others. A refusal that holds for every row (role, licence, the day's invitation
  // limit) does stop the rest; a refusal about one row's course doesn't.
  const byLine = new Map(results.map((r) => [r.line, r]));
  let stopped: string | null = null;
  const queue = [...toSend];
  const work = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      const out = byLine.get(row.line)!;
      if (stopped) {
        out.result = "not_sent";
        out.error = stopped;
        continue;
      }
      try {
        // The stated birth year goes in with the invitation itself, so nothing can separate the two.
        await invite(user, inst, { email: row.email, role: "student", courseId: row.courseId, statedBirthYear: row.birthYear });
        out.result = "sent";
      } catch (err) {
        if (err instanceof MailSendError) {
          // invite() saved the invitation (and its birth year) before the email failed: it shows on the Invitations page.
          out.result = "mail_failed";
          out.error = "Saved, but the email didn't go. Send it again from Invitations.";
          continue;
        }
        out.result = "failed";
        if (err instanceof HttpError && err.status < 500) {
          out.error = err.message;
          if ((err.status === 403 && err.code !== COURSE_OUT_OF_REACH) || err.code === "no_seats" || err.status === 429) stopped = err.message;
        } else {
          out.error = "Something went wrong with this row. Try it again.";
          console.error("[roster-import] row failed:", (err as Error)?.name ?? "error", (err as { code?: string })?.code ?? "");
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, toSend.length) }, work));

  const sent = results.filter((r) => r.result === "sent").length;
  const mailFailed = results.filter((r) => r.result === "mail_failed").length;
  const failed = results.filter((r) => r.result === "failed" || r.result === "not_sent").length;
  await audit(user, "roster.import", {
    rows: checked.length, sent, mailFailed, failed, skipped: checked.length - toSend.length,
    minors: toSend.filter((r) => r.minor).length, courseId: input.courseId ?? null,
  }, inst);
  return Response.json({ rows: results, counts, seats: seatInfo, summary: { sent, mailFailed, failed, skipped: checked.length - toSend.length } });
});
