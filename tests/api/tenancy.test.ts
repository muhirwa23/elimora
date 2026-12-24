import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

afterAll(() => sql.end());

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst, B: Inst;
let courseA: string, docA: string, codeA: { id: string; code: string }, studentA: Awaited<ReturnType<typeof addPerson>>;
let memberA: string, invitationA: string;

beforeAll(async () => {
  A = await newInstitution("university", "Alpha University");
  B = await newInstitution("university", "Beta University");
  courseA = (await A.owner.post("/api/spaces", { name: "Alpha Chemistry" })).body.id;
  docA = (await A.owner.post(`/api/spaces/${courseA}/documents`, { kind: "text", title: "Alpha notes", text: "Atoms are made of protons, neutrons and electrons. ".repeat(5) })).body.id;
  codeA = (await A.owner.post("/api/institution/codes", { label: "Alpha intake" })).body;
  studentA = await addPerson(A.owner, "student");
  await sql`insert into space_members (space_id, user_id, role) select ${courseA}, u.id, 'student' from users u where lower(u.email) = ${studentA.email}`;
  [{ id: memberA }] = await sql<{ id: string }[]>`select m.id from memberships m join users u on u.id = m.user_id where lower(u.email) = ${studentA.email}`;
  invitationA = (await A.owner.post("/api/institution/members", { emails: ["pending-alpha@test.elimora.rw"], role: "teacher" })) && (await sql<{ id: string }[]>`select id from invitations where institution_id = ${A.institutionId} order by created_at desc limit 1`)[0].id;
});

describe("two institutions cannot reach each other", () => {
  it("B's owner cannot open A's course, document, dashboard or chats", async () => {
    for (const p of [`/api/spaces/${courseA}`, `/api/documents/${docA}`, `/api/documents/${docA}/pages`, `/api/documents/${docA}/file`, `/api/spaces/${courseA}/dashboard`]) {
      const r = await B.owner.get(p);
      expect([403, 404], p).toContain(r.status);
    }
    expect((await B.owner.post("/api/chats", { spaceId: courseA })).status).toBe(404);
    expect((await B.owner.post(`/api/spaces/${courseA}/documents`, { kind: "text", title: "x", text: "y".repeat(30) })).status).toBe(404);
    expect((await B.owner.post(`/api/spaces/${courseA}/code`)).status).toBe(404);
    expect((await B.owner.patch(`/api/spaces/${courseA}`, { name: "hijack" })).status).toBe(404);
    expect((await B.owner.del(`/api/spaces/${courseA}`)).status).toBe(404);
  });

  it("B's lists never include A's people, codes, invitations or courses", async () => {
    const people = await B.owner.get("/api/institution/members");
    expect(people.body.members.some((m: { email: string }) => m.email === studentA.email)).toBe(false);
    const codes = await B.owner.get("/api/institution/codes");
    expect(codes.body.codes.some((c: { id: string }) => c.id === codeA.id)).toBe(false);
    const inv = await B.owner.get("/api/institution/invitations");
    expect(inv.body.invitations.some((i: { id: string }) => i.id === invitationA)).toBe(false);
    const spaces = await B.owner.get("/api/spaces");
    expect(spaces.body.spaces.some((s: { id: string }) => s.id === courseA)).toBe(false);
  });

  it("B's owner cannot change A's members, codes or invitations by id", async () => {
    expect((await B.owner.patch(`/api/institution/members/${memberA}`, { status: "suspended" })).status).toBe(404);
    expect((await B.owner.del(`/api/institution/codes/${codeA.id}`)).status).toBe(404);
    expect((await B.owner.get(`/api/institution/codes/${codeA.id}`)).body.redemptions).toEqual([]);
    expect((await B.owner.del(`/api/institution/invitations/${invitationA}`)).status).toBe(404);
    const [m] = await sql<{ status: string }[]>`select status from memberships where id = ${memberA}`;
    expect(m.status).toBe("active");
  });

  it("B's owner cannot switch the portal to A, or record consent for A's student", async () => {
    expect((await B.owner.post("/api/institution/switch", { institutionId: A.institutionId })).status).toBe(404);
    const [u] = await sql<{ id: string }[]>`select id from users where lower(email) = ${studentA.email}`;
    expect((await B.owner.post("/api/admin/consent", { userId: u.id, guardianName: "X Y", guardianContact: "+250700000001", method: "Paper form" })).status).toBe(404);
  });

  it("A's student cannot see B's courses and cannot read A's management data", async () => {
    const courseB = (await B.owner.post("/api/spaces", { name: "Beta Physics" })).body.id;
    expect((await studentA.client.get(`/api/spaces/${courseB}`)).status).toBe(404);
    expect((await studentA.client.get(`/api/spaces/${courseA}/dashboard`)).status).toBe(403);
    expect((await studentA.client.get("/api/institution/members")).status).toBe(403);
  });

  it("a person can belong to both institutions and sees each one's courses only through its own membership", async () => {
    const both = new Client();
    await registerVerified(both, { mode: "personal" });
    expect((await both.post("/api/enroll", { code: codeA.code })).status).toBe(200);
    const codeB = (await B.owner.post("/api/institution/codes", { label: "Beta intake" })).body;
    expect((await both.post("/api/enroll", { code: codeB.code })).status).toBe(200);
    const me = await both.get("/api/me");
    expect(me.body.memberships.map((m: { institutionName: string }) => m.institutionName).sort()).toEqual(["Alpha University", "Beta University"]);
    // Enrolled in neither course yet: institution membership alone does not open a course.
    expect((await both.get(`/api/spaces/${courseA}`)).status).toBe(403);
  });

  it("the database refuses a cross-institution course enrolment even if an API forgot to check", async () => {
    const [u] = await sql<{ id: string }[]>`select m.user_id as id from memberships m where m.institution_id = ${B.institutionId} and m.role = 'owner'`;
    await expect(sql`insert into space_members (space_id, user_id, role) values (${courseA}, ${u.id}, 'student')`).rejects.toThrow(/not a member/);
    await expect(sql`insert into enrollment_codes (institution_id, code, label, course_id) values (${B.institutionId}, 'XTEST' || floor(random()*1e6)::text, 'x', ${courseA})`).rejects.toThrow(/another institution/);
  });
});

describe("platform admin area", () => {
  it("is invisible to institution owners and open to platform admins", async () => {
    expect((await A.owner.get("/api/platform/institutions")).status).toBe(404);
    await sql`update users set platform_role = 'platform_admin' where lower(email) = ${B.ownerEmail}`;
    const r = await B.owner.get("/api/platform/institutions");
    expect(r.status).toBe(200);
    expect(r.body.institutions.length).toBeGreaterThanOrEqual(2);
    await sql`update users set platform_role = 'user' where lower(email) = ${B.ownerEmail}`;
  });

  it("a banned account loses its session and cannot sign in", async () => {
    const victim = new Client();
    const e = await registerVerified(victim, { mode: "personal" });
    const admin = new Client();
    const ae = await registerVerified(admin, { mode: "personal" });
    await sql`update users set platform_role = 'platform_admin' where lower(email) = ${ae}`;
    const [v] = await sql<{ id: string }[]>`select id from users where lower(email) = ${e}`;
    const ban = await admin.post("/api/auth/admin/ban-user", { userId: v.id, banReason: "test" });
    expect(ban.status).toBe(200);
    expect((await victim.get("/api/me")).status).toBe(401);
    const again = await new Client().post("/api/auth/sign-in/email", { email: e, password: "correct horse 1" });
    expect(again.status).toBe(403);
    // Institution owners cannot ban anyone.
    expect((await A.owner.post("/api/auth/admin/ban-user", { userId: v.id })).status).toBe(403);
  });
});
