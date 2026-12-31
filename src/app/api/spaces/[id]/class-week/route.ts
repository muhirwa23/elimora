import { can, membershipIn, requireUser } from "@/lib/auth";
import { audit, requireManage } from "@/lib/access";
import { route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { classWeekCsv, courseWeek } from "@/lib/classview";
import { logStudentView } from "@/lib/privacy/access-log";

/**
 * "This week" for one course: the 5 most misunderstood ideas, the students who need help (with reasons) and AI use.
 * Only the course's lecturers and staff who manage every course. ?format=csv downloads it as one spreadsheet in
 * three sections; email addresses are in it only for staff allowed to export student details.
 */
export const GET = route(async (req, ctx: RouteContext<"/api/spaces/[id]/class-week">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  const csv = new URL(req.url).searchParams.get("format") === "csv";
  if (csv) await rateLimit(`class-week-csv:${user.id}`, 10, 10 * 60_000);
  // Students' names and why they need help are shown, so the look is recorded first.
  await logStudentView(user, { spaceId: id, institutionId: space.institutionId, what: "class this week" });
  const withEmail = can(membershipIn(user, space.institutionId), { report: ["export"] });
  const week = await courseWeek({ id: space.id, name: space.name }, { withEmail: csv && withEmail });
  if (!csv) return Response.json(week, { headers: { "cache-control": "no-store" } });
  await audit(user, "report.export_class_week", { spaceId: id, students: week.help.students.length, emails: withEmail }, space.institutionId);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(classWeekCsv(week, { withEmail }), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="this-week-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
});
