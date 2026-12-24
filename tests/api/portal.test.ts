import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

afterAll(() => sql.end());

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst;
let course: string, otherCourse: string;
let s1: Client, s2: Client, s3: Client;
let teacher: Awaited<ReturnType<typeof addPerson>>;
let s1Id: string, s3Id: string;

async function joinWith(code: string, name: string) {
  const c = new Client();
  await registerVerified(c, { mode: "personal", name });
  const r = await c.post("/api/spaces/join", { code });
  expect(r.status).toBe(200);
  return c;
}
const uidOf = async (c: Client) => (await c.get("/api/me")).body.user.id as string;

beforeAll(async () => {
  A = await newInstitution("university", "Portal University");
  course = (await A.owner.post("/api/spaces", { name: "Biology 101" })).body.id;
  otherCourse = (await A.owner.post("/api/spaces", { name: "History 101" })).body.id;
  const code = (await A.owner.get(`/api/spaces/${course}`)).body.space.joinCode;
  const code2 = (await A.owner.get(`/api/spaces/${otherCourse}`)).body.space.joinCode;
  s1 = await joinWith(code, "Alice Active");
  s2 = await joinWith(code, "Bob Suspended");
  s3 = await joinWith(code2, "=SUM(A1) Carol");
  s1Id = await uidOf(s1);
  s3Id = await uidOf(s3);
  // Alice does some work in the course (opening a chat counts as activity when she asks; document open also counts).
  const doc = (await A.owner.post(`/api/spaces/${course}/documents`, { kind: "text", title: "Cells", text: "Cells are the basic unit of life. ".repeat(4) })).body.id;
  expect((await s1.get(`/api/documents/${doc}`)).status).toBe(200);
  const [m2] = await sql<{ id: string }[]>`select mb.id from memberships mb join users u on u.id = mb.user_id where u.name = 'Bob Suspended' and mb.institution_id = ${A.institutionId}`;
  expect((await A.owner.patch(`/api/institution/members/${m2.id}`, { status: "suspended" })).status).toBe(200);
  teacher = await addPerson(A.owner, "teacher");
  const [t] = await sql<{ id: string }[]>`select id from users where lower(email) = ${teacher.email}`;
  await sql`insert into space_members (space_id, user_id, role) values (${course}, ${t.id}, 'lecturer')`;
});

describe("institution dashboard and monitoring", () => {
  it("counts students, activity and seats for the whole institution", async () => {
    const d = await A.owner.get("/api/institution/dashboard");
    expect(d.status).toBe(200);
    expect(d.body.scope).toBe("institution");
    expect(d.body.students).toMatchObject({ total: 3, active: 2, suspended: 1, active7: 1 });
    expect(d.body.seats).toMatchObject({ used: 2, seats: 50 });
    expect(d.body.weekly).toHaveLength(8);
    expect(d.body.recentStudents).toHaveLength(3);
    expect(d.body.staff.byRole).toMatchObject({ owner: 1, teacher: 1 });
    expect(d.body.recentActivity.length).toBeGreaterThan(0);
  });

  it("limits a teacher's dashboard to the courses they teach", async () => {
    const d = await teacher.client.get("/api/institution/dashboard");
    expect(d.status).toBe(200);
    expect(d.body.scope).toBe("my_courses");
    expect(d.body.students.total).toBe(2); // Alice and Bob are in Biology; the History student is not
    expect(d.body.seats).toBeNull();
    expect(d.body.recentActivity).toBeNull();
    expect(d.body.courseRows.map((c: { name: string }) => c.name)).toEqual(["Biology 101"]);
  });

  it("shows a student's record to staff who may see it, and to nobody else", async () => {
    const own = await A.owner.get(`/api/institution/students/${s1Id}`);
    expect(own.status).toBe(200);
    expect(own.body.profile.name).toBe("Alice Active");
    expect(own.body.courses[0].name).toBe("Biology 101");
    expect((await teacher.client.get(`/api/institution/students/${s1Id}`)).status).toBe(200);
    expect((await teacher.client.get(`/api/institution/students/${s3Id}`)).status).toBe(404);
    const B = await newInstitution();
    expect((await B.owner.get(`/api/institution/students/${s1Id}`)).status).toBe(404);
    expect((await s1.get(`/api/institution/students/${s1Id}`)).status).toBe(403);
  });

  it("exports a CSV that spreadsheets can't turn into formulas", async () => {
    const r = await A.owner.get("/api/institution/export");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    const text = r.body as string;
    expect(text.split("\n")[0]).toBe("name,email,status,joined_via,code,joined_at,last_active,active_days_30,courses,avg_score_pct");
    expect(text).toContain("Alice Active");
    expect(text).toContain("'=SUM(A1) Carol");
    expect((await teacher.client.get("/api/institution/export")).status).toBe(403);
  });
});

describe("institution settings, activity log and switching", () => {
  it("lets owners rename the institution; coordinators cannot", async () => {
    const co = await addPerson(A.owner, "coordinator");
    expect((await co.client.patch("/api/institution/settings", { name: "Hacked" })).status).toBe(403);
    expect((await A.owner.patch("/api/institution/settings", { name: "Portal University Kigali" })).status).toBe(200);
    expect((await A.owner.get("/api/institution/overview")).body.institution.name).toBe("Portal University Kigali");
    expect((await co.client.get("/api/institution/audit")).status).toBe(403);
    const log = await A.owner.get("/api/institution/audit");
    expect(log.body.entries.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["institution.update", "member.suspended", "invitation.create"]));
  });

  it("switches the portal between institutions where the person is staff", async () => {
    const B = await newInstitution("school", "Second Portal School");
    const both = await addPerson(A.owner, "admin");
    const inv = await B.owner.post("/api/institution/members", { emails: [both.email], role: "teacher" });
    expect(inv.body.results[0].ok).toBe(true);
    const [row] = await sql<{ id: string }[]>`select id from invitations where lower(email) = ${both.email} and institution_id = ${B.institutionId}`;
    expect((await both.client.post(`/api/invitations/${row.id}`)).status).toBe(200);
    const before = await both.client.get("/api/institution/overview");
    expect(before.body.institutions).toHaveLength(2);
    expect((await both.client.post("/api/institution/switch", { institutionId: B.institutionId })).status).toBe(200);
    const after = await both.client.get("/api/institution/overview");
    expect(after.body.institution.name).toBe("Second Portal School");
    expect(after.body.role).toBe("teacher");
    expect(after.body.permissions.manageStaff).toBe(false);
  });
});
