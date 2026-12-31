import { describe, expect, it } from "vitest";
import { addPerson, Client, email, lastMail, newInstitution, sql } from "./helpers";

const URL = "/api/institution/roster-import";
const row = (line: number, e: string, extra: Record<string, string> = {}) => ({ line, name: `Student ${line}`, email: e, birthYear: "", course: "", ...extra });
const invitationsFor = (inst: string, emails: string[]) =>
  sql<{ email: string; role: string; status: string; courseId: string | null; statedBirthYear: number | null }[]>`
    select lower(email) as email, role, status, course_id, stated_birth_year from invitations
    where institution_id = ${inst} and lower(email) = any(${emails.map((e) => e.toLowerCase())}::text[]) order by created_at`;

describe("roster import: add a class from a spreadsheet", () => {
  it("previews, then invites every ready row into its course, and audits without emails", async () => {
    const A = await newInstitution("university");
    const course = await A.owner.post("/api/institution/courses", { name: "Mathematics S4", courseCode: "MAT101" });
    expect(course.status).toBe(200);
    const e = [email("ra"), email("rb"), email("rc")];
    const rows = [row(2, e[0], { course: "mat 101", birthYear: "2001" }), row(3, e[1].toUpperCase(), { course: "Mathematics S4" }), row(4, e[2])];

    const pre = await A.owner.post(URL, { mode: "preview", rows });
    expect(pre.status).toBe(200);
    expect(pre.body.counts).toMatchObject({ ready: 3, member: 0, invited: 0, duplicate: 0, bad_email: 0, unknown_course: 0 });
    expect(pre.body.rows[0]).toMatchObject({ line: 2, status: "ready", minor: false, courseName: "Mathematics S4" });
    expect(pre.body.seats).toMatchObject({ needed: 3, enough: true });
    expect(JSON.stringify(pre.body)).not.toContain(e[0]); // results are by line; emails aren't echoed
    expect(await invitationsFor(A.institutionId, e)).toHaveLength(0); // a preview sends nothing

    const sent = await A.owner.post(URL, { mode: "send", rows });
    expect(sent.status).toBe(200);
    expect(sent.body.summary).toEqual({ sent: 3, mailFailed: 0, failed: 0, skipped: 0 });
    const inv = await invitationsFor(A.institutionId, e);
    expect(inv.map((i) => [i.role, i.status])).toEqual([["student", "pending"], ["student", "pending"], ["student", "pending"]]);
    expect(inv.find((i) => i.email === e[0])).toMatchObject({ courseId: course.body.id, statedBirthYear: 2001 });
    expect(inv.find((i) => i.email === e[2].toLowerCase())?.courseId).toBeNull();
    expect(await lastMail(e[1], "invitation")).toMatch(/\/invite\//);

    const [log] = await sql<{ detail: Record<string, unknown> }[]>`select detail from audit_log
      where institution_id = ${A.institutionId} and action = 'roster.import' order by created_at desc limit 1`;
    expect(log.detail).toMatchObject({ rows: 3, sent: 3, failed: 0 });
    expect(JSON.stringify(log.detail)).not.toMatch(/@/);
    const each = await sql`select 1 from audit_log where institution_id = ${A.institutionId} and action = 'invitation.create'`;
    expect(each.length).toBeGreaterThanOrEqual(3); // the normal invite path ran for every row
  });

  it("marks members, invited people, duplicates, bad emails, bad years and unknown courses, and sends only ready rows", async () => {
    const A = await newInstitution("university");
    const B = await newInstitution("university");
    await B.owner.post("/api/institution/courses", { name: "Only In B", courseCode: "BONLY" });
    const member = await addPerson(A.owner, "student");
    const invited = email("inv");
    expect((await A.owner.post("/api/institution/members", { emails: [invited], role: "student" })).body.results[0].ok).toBe(true);
    const fresh = email("fresh");
    const rows = [
      row(2, fresh), row(3, member.email), row(4, invited), row(5, fresh), row(6, "not-an-email"),
      row(7, email("yr"), { birthYear: "1750" }), row(8, email("crs"), { course: "BONLY" }),
    ];
    const pre = await A.owner.post(URL, { mode: "preview", rows });
    expect(pre.body.rows.map((r: { status: string }) => r.status)).toEqual(
      ["ready", "member", "invited", "duplicate", "bad_email", "bad_birth_year", "unknown_course"]);
    expect(pre.body.toSend).toBe(1);

    const sent = await A.owner.post(URL, { mode: "send", rows });
    expect(sent.body.summary).toMatchObject({ sent: 1, failed: 0, skipped: 6 });
    expect(await invitationsFor(A.institutionId, [fresh])).toHaveLength(1);
    expect(await invitationsFor(A.institutionId, [rows[6].email, rows[5].email])).toHaveLength(0);

    // Asking for it, the already-invited person gets a fresh invitation and the old one is cancelled.
    const again = await A.owner.post(URL, { mode: "send", rows: [row(2, invited)], resendInvited: true });
    expect(again.body.summary.sent).toBe(1);
    expect((await invitationsFor(A.institutionId, [invited])).map((i) => i.status)).toEqual(["canceled", "pending"]);

    const none = await A.owner.post(URL, { mode: "send", rows: [row(2, member.email)] });
    expect(none.status).toBe(400);
  });

  it("refuses the whole list, sending nothing, when the licence hasn't enough places", async () => {
    const A = await newInstitution("school");
    await sql`update licences set seats = 2 where institution_id = ${A.institutionId}`;
    const e = [email("s1"), email("s2"), email("s3")];
    const rows = e.map((x, i) => row(i + 2, x, { birthYear: "2008" }));
    const pre = await A.owner.post(URL, { mode: "preview", rows });
    expect(pre.body.seats).toMatchObject({ available: 2, needed: 3, enough: false });
    const sent = await A.owner.post(URL, { mode: "send", rows });
    expect(sent.status).toBe(409);
    expect(sent.body.code).toBe("no_seats");
    expect(sent.body.error).toMatch(/2 free student places but 3 new students/);
    expect(await invitationsFor(A.institutionId, e)).toHaveLength(0);
    expect((await A.owner.post(URL, { mode: "send", rows: rows.slice(0, 2) })).body.summary.sent).toBe(2);
  });

  it("is only for roles that may invite students", async () => {
    const A = await newInstitution("university");
    const teacher = await addPerson(A.owner, "teacher");
    const courseAdmin = await addPerson(A.owner, "course_admin");
    const student = await addPerson(A.owner, "student");
    const coordinator = await addPerson(A.owner, "coordinator");
    const rows = [row(2, email("p"))];
    for (const c of [teacher.client, courseAdmin.client, student.client]) {
      expect((await c.post(URL, { mode: "preview", rows })).status).toBe(403);
      expect((await c.post(URL, { mode: "send", rows })).status).toBe(403);
    }
    expect((await new Client().post(URL, { mode: "preview", rows })).status).toBe(401);
    expect((await coordinator.client.post(URL, { mode: "preview", rows })).status).toBe(200);
    expect(await invitationsFor(A.institutionId, [rows[0].email])).toHaveLength(0);
  });

  it("flags students under 16 and keeps the stated birth year on the invitation for the consent check", async () => {
    const A = await newInstitution("school");
    const young = email("young"), older = email("older");
    const y = new Date().getFullYear();
    const rows = [row(2, young, { birthYear: String(y - 13) }), row(3, older, { birthYear: `14/05/${y - 18}` })];
    const pre = await A.owner.post(URL, { mode: "preview", rows });
    expect(pre.body.rows.map((r: { minor: boolean }) => r.minor)).toEqual([true, false]);
    const sent = await A.owner.post(URL, { mode: "send", rows });
    expect(sent.body.summary.sent).toBe(2);
    const inv = await invitationsFor(A.institutionId, [young, older]);
    expect(inv.find((i) => i.email === young)?.statedBirthYear).toBe(y - 13);
    expect(inv.find((i) => i.email === older)?.statedBirthYear).toBe(y - 18);
    const [log] = await sql<{ detail: { minors: number } }[]>`select detail from audit_log
      where institution_id = ${A.institutionId} and action = 'roster.import' order by created_at desc limit 1`;
    expect(log.detail.minors).toBe(1);
  });

  it("checks the size, the fixed course and the input", async () => {
    const A = await newInstitution("university");
    const B = await newInstitution("university");
    const other = (await B.owner.post("/api/institution/courses", { name: "B course" })).body.id;
    const mine = (await A.owner.post("/api/institution/courses", { name: "A course" })).body.id;
    const big = Array.from({ length: 501 }, (_, i) => row(i + 2, `big${i}@test.elimora.rw`));
    const tooMany = await A.owner.post(URL, { mode: "preview", rows: big });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toMatch(/up to 500/);
    expect((await A.owner.post(URL, { mode: "preview", rows: [] })).status).toBe(400);
    expect((await A.owner.post(URL, { mode: "nope", rows: [row(2, email("x"))] })).status).toBe(400);
    expect((await A.owner.post(URL, { mode: "preview", rows: [row(2, email("x"))], courseId: other })).status).toBe(400);

    const e = email("fixed");
    const fixed = await A.owner.post(URL, { mode: "send", rows: [row(2, e, { course: "ignored" })], courseId: mine });
    expect(fixed.body.summary.sent).toBe(1);
    expect((await invitationsFor(A.institutionId, [e]))[0].courseId).toBe(mine);
  });

  it("a head of department adds students only to their department's courses, and one bad row doesn't stop the rest", async () => {
    const A = await newInstitution("university");
    const sci = (await A.owner.post("/api/institution/courses", { name: "Botany", courseCode: "BOT1", department: "Sciences" })).body.id;
    const hum = (await A.owner.post("/api/institution/courses", { name: "Poetry", courseCode: "POE1", department: "Humanities" })).body.id;
    const head = await addPerson(A.owner, "coordinator", { department: "Sciences" });
    const [{ id: headId }] = await sql<{ id: string }[]>`select id from users where lower(email) = ${head.email}`;
    // The head also teaches Poetry, outside their department: they still can't invite into it.
    expect((await A.owner.post(`/api/institution/courses/${hum}/staff`, { userId: headId, role: "lecturer" })).status).toBe(200);
    const e = [email("h1"), email("h2"), email("h3"), email("h4")];
    const rows = [row(2, e[0], { course: "BOT1" }), row(3, e[1], { course: "POE1" }), row(4, e[2]), row(5, e[3], { course: "Botany" })];
    const pre = await head.client.post(URL, { mode: "preview", rows });
    expect(pre.status).toBe(200);
    expect(pre.body.rows.map((r: { status: string }) => r.status)).toEqual(["ready", "unknown_course", "unknown_course", "ready"]);
    expect(pre.body.rows[2].note).toMatch(/department's courses/);
    expect((await head.client.post(URL, { mode: "preview", rows, courseId: hum })).status).toBe(400);

    // A row another inviter already holds is refused on its own; the rest still go.
    expect((await A.owner.post("/api/institution/members", { emails: [e[0]], role: "student", courseId: hum })).body.results[0].ok).toBe(true);
    const sent = await head.client.post(URL, { mode: "send", rows, resendInvited: true });
    expect(sent.status).toBe(200);
    expect(sent.body.summary).toMatchObject({ sent: 1, failed: 1, skipped: 2 });
    expect(sent.body.rows[0]).toMatchObject({ result: "failed" });
    expect(sent.body.rows[3]).toMatchObject({ result: "sent" });
    expect((await invitationsFor(A.institutionId, [e[3]]))[0]).toMatchObject({ courseId: sci, status: "pending" });
    expect((await invitationsFor(A.institutionId, [e[0]])).map((i) => [i.courseId, i.status])).toEqual([[hum, "pending"]]);
  });
});
