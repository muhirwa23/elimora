import { db } from "@/lib/db";
import { isStaff, membershipIn, requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";
import { DROPOUT_INACTIVE_DAYS, isDropoutInactive, type MasteryState } from "@/lib/v4/coaching";

interface MasteryRow {
  syllabusCode: string;
  state: MasteryState;
  helpUsedCount: number;
  guidedConceptOnly: boolean;
  soloVerifiedAt: Date | null;
  recheckDueAt: Date | null;
  lastActiveAt: Date;
}

/**
 * GET /api/v4/mastery
 * The caller's 3-state mastery per syllabus code, help-used counts, and due 14–21 day spaced re-checks.
 * Guided-concept-only topics (unmatched private uploads) are listed separately and are never mastery.
 *
 * GET /api/v4/mastery?institutionId=...  (institution staff)
 * Adds Week-2 dropout alerts: learners inactive for 10+ days.
 *
 * Read-only: this endpoint never changes mastery. verified_solo is granted only by /api/v4/proctored.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const sql = db();
  const params = new URL(req.url).searchParams;
  const now = new Date();

  const rows = await sql<MasteryRow[]>`
    select syllabus_code, state, help_used_count, guided_concept_only, solo_verified_at, recheck_due_at, last_active_at
    from mastery_records where user_id = ${user.id}
    order by syllabus_code`;

  const records = rows
    .filter((r) => !r.guidedConceptOnly)
    .map((r) => ({
      syllabusCode: r.syllabusCode,
      // Defensive: a verified_solo without a proctored verification timestamp is reported as practiced_with_help.
      state: r.state === "verified_solo" && !r.soloVerifiedAt ? "practiced_with_help" : r.state,
      helpUsedCount: r.helpUsedCount,
      soloVerifiedAt: r.soloVerifiedAt,
      recheckDueAt: r.recheckDueAt,
      lastActiveAt: r.lastActiveAt,
    }));
  const guidedConcepts = rows
    .filter((r) => r.guidedConceptOnly)
    .map((r) => ({ topic: r.syllabusCode.replace(/^guided:/, ""), label: "Guided Concept Mode", graded: false }));
  const dueRechecks = records
    .filter((r) => r.state === "verified_solo" && r.recheckDueAt && new Date(r.recheckDueAt).getTime() <= now.getTime())
    .map((r) => ({ syllabusCode: r.syllabusCode, recheckDueAt: r.recheckDueAt }));

  const summary = {
    notStarted: records.filter((r) => r.state === "not_started").length,
    practicedWithHelp: records.filter((r) => r.state === "practiced_with_help").length,
    verifiedSolo: records.filter((r) => r.state === "verified_solo").length,
  };

  let dropoutAlerts: unknown = undefined;
  const institutionId = params.get("institutionId");
  if (institutionId) {
    if (!isStaff(membershipIn(user, institutionId))) throw forbidden("Only institution staff can view dropout alerts.");
    const learners = await sql<{ userId: string; name: string; email: string; lastActiveAt: Date | null }[]>`
      select u.id as user_id, u.name, u.email, max(mr.last_active_at) as last_active_at
      from memberships m
      join users u on u.id = m.user_id
      left join mastery_records mr on mr.user_id = u.id
      where m.institution_id = ${institutionId} and m.status = 'active' and m.role = 'student'
      group by u.id, u.name, u.email`;
    dropoutAlerts = learners
      .filter((l) => l.lastActiveAt !== null && isDropoutInactive(new Date(l.lastActiveAt), now))
      .map((l) => ({
        userId: l.userId,
        name: l.name,
        email: l.email,
        lastActiveAt: l.lastActiveAt,
        inactiveDays: Math.floor((now.getTime() - new Date(l.lastActiveAt as Date).getTime()) / 86_400_000),
      }));
  }

  return Response.json(
    {
      records,
      summary,
      dueRechecks,
      guidedConcepts,
      ...(dropoutAlerts ? { dropoutAlerts, dropoutInactiveDays: DROPOUT_INACTIVE_DAYS } : {}),
      note: "Verified solo mastery is granted only by a passed proctored in-class quiz.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
