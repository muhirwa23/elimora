import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, email, lastMail, linkIn, newInstitution, registerVerified, sql } from "./helpers";

afterAll(() => sql.end());

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst;
let platform: Client;
let platformEmail: string;

async function learner() {
  const c = new Client();
  await registerVerified(c, { mode: "personal" });
  return c;
}
const setLicence = (inst: string, seats: number, endsOffsetDays = 30) =>
  sql`update licences set seats = ${seats}, starts_on = current_date - 60, ends_on = current_date + ${endsOffsetDays}::int where institution_id = ${inst}`;

beforeAll(async () => {
  A = await newInstitution("school", "Licence High School");
  platform = new Client();
  platformEmail = await registerVerified(platform, { mode: "personal" });
  await sql`update users set platform_role = 'platform_admin' where lower(email) = ${platformEmail}`;
});

describe("licence places", () => {
  it("stops joins at the limit on every path, and closing an account frees a place", async () => {
    await setLicence(A.institutionId, 2);
    const code = (await A.owner.post("/api/institution/codes", { label: "Intake" })).body.code;
    const s1 = await learner(), s2 = await learner(), s3 = await learner();
    expect((await s1.post("/api/enroll", { code, birthYear: 2000 })).status).toBe(200);
    // An invitation sent while a place was free can't be accepted once places run out.
    const e = email("inv");
    await A.owner.post("/api/institution/members", { emails: [e], role: "student" });
    const invId = linkIn(await lastMail(e, "invitation")).split("/invite/")[1];
    expect((await s2.post("/api/enroll", { code, birthYear: 2000 })).status).toBe(200);
    const full = await s3.post("/api/enroll", { code, birthYear: 2000 });
    expect(full.status).toBe(409);
    expect(full.body.code).toBe("no_seats");
    const invited = new Client();
    await registerVerified(invited, { mode: "personal", email: e });
    expect((await invited.post(`/api/invitations/${invId}`, { birthYear: 2000 })).status).toBe(409);
    // And no new student invitations go out while full.
    const refused = await A.owner.post("/api/institution/members", { emails: [email("inv2")], role: "student" });
    expect(refused.body.results?.[0]?.ok ?? false).toBe(false);
    // Staff don't use places.
    await addPerson(A.owner, "teacher");
    // Closing a student frees a place; reactivating them while full is refused.
    const members = (await A.owner.get("/api/institution/members?group=students")).body.members;
    const first = members[0];
    expect((await A.owner.patch(`/api/institution/members/${first.id}`, { status: "deactivated" })).status).toBe(200);
    expect((await s3.post("/api/enroll", { code, birthYear: 2000 })).status).toBe(200);
    expect((await A.owner.patch(`/api/institution/members/${first.id}`, { status: "active" })).status).toBe(409);
    const lic = (await A.owner.get("/api/institution/licence")).body;
    expect(lic.seats).toMatchObject({ seats: 2, used: 2, available: 0 });
    expect(lic.state).toBe("active");
  });

  it("keeps students in during the grace period, then closes courses to them but not to staff", async () => {
    await setLicence(A.institutionId, 100);
    const teacher = await addPerson(A.owner, "teacher");
    const teacherId = (await teacher.client.get("/api/me")).body.user.id;
    const course = (await A.owner.post("/api/institution/courses", { name: "Physics S5", teacherIds: [teacherId] })).body.id;
    const code = (await A.owner.get(`/api/institution/courses/${course}`)).body.joinCode;
    const s = await learner();
    expect((await s.post("/api/spaces/join", { code, birthYear: 2000 })).status).toBe(200);

    await setLicence(A.institutionId, 100, -3); // ended three days ago: grace
    expect((await s.get(`/api/spaces/${course}`)).status).toBe(200);
    expect((await (await learner()).post("/api/spaces/join", { code, birthYear: 2000 })).status).toBe(409);
    expect((await A.owner.get("/api/institution/licence")).body.state).toBe("grace");

    await setLicence(A.institutionId, 100, -20); // past the grace period
    expect((await s.get(`/api/spaces/${course}`)).status).toBe(404);
    expect((await s.get("/api/spaces")).body.spaces.some((x: { id: string }) => x.id === course)).toBe(false);
    const me = (await s.get("/api/me")).body;
    expect(me.memberships.find((m: { institutionId: string }) => m.institutionId === A.institutionId).status).toBe("licence_ended");
    expect((await A.owner.get("/api/institution/overview")).status).toBe(200);
    expect((await teacher.client.get(`/api/spaces/${course}`)).status).toBe(200);
    expect((await A.owner.get("/api/institution/licence")).body.state).toBe("ended");
    await setLicence(A.institutionId, 100);
    expect((await s.get(`/api/spaces/${course}`)).status).toBe(200);
  });

  it("shows the licence only to owners and admins", async () => {
    const teacher = await addPerson(A.owner, "teacher");
    const ca = await addPerson(A.owner, "course_admin");
    expect((await teacher.client.get("/api/institution/licence")).status).toBe(403);
    expect((await ca.client.get("/api/institution/licence")).status).toBe(403);
    expect((await ca.client.post("/api/institution/licence/requests", { seats: 10 })).status).toBe(403);
    const B = await newInstitution();
    expect((await B.owner.get("/api/institution/licence")).body.seats.used).toBe(0);
  });
});

describe("licence requests and the platform console", () => {
  it("lets an owner ask for places and the Algojua team answer with a licence", async () => {
    const r = await A.owner.post("/api/institution/licence/requests", { seats: 400, message: "Two more S4 streams in January" });
    expect(r.status).toBe(200);
    expect((await A.owner.post("/api/institution/licence/requests", { seats: 500 })).status).toBe(400);
    expect(await lastMail(platformEmail, "notice")).toContain("400 student places");

    const list = (await platform.get("/api/platform/institutions")).body.institutions;
    expect(list.find((i: { id: string }) => i.id === A.institutionId).openRequests).toBe(1);
    const detail = (await platform.get(`/api/platform/institutions/${A.institutionId}`)).body;
    expect(detail.requests[0]).toMatchObject({ seats: 400, status: "open" });
    const before = detail.seats.seats;
    const issued = await platform.post(`/api/platform/institutions/${A.institutionId}/licences`, {
      plan: "standard", seats: 400, startsOn: new Date().toISOString().slice(0, 10), endsOn: "2027-12-31", requestId: detail.requests[0].id,
    });
    expect(issued.status).toBe(200);
    const after = (await A.owner.get("/api/institution/licence")).body;
    expect(after.seats.seats).toBe(before + 400);
    expect(after.requests[0].status).toBe("done");
    expect((await platform.patch(`/api/platform/licences/${issued.body.id}`, { seats: 300 })).status).toBe(200);
    expect((await A.owner.get("/api/institution/licence")).body.seats.seats).toBe(before + 300);
    expect((await platform.patch(`/api/platform/licences/${issued.body.id}`, { endsOn: "2020-01-01" })).status).toBe(400);
    const bad = await platform.post(`/api/platform/institutions/${A.institutionId}/licences`, { plan: "pilot", seats: 5, startsOn: "2027-02-01", endsOn: "2027-01-01" });
    expect(bad.status).toBe(400);
    const audit = (await A.owner.get("/api/institution/audit")).body;
    expect(JSON.stringify(audit)).toContain("platform.licence_create");
  });

  it("is invisible to everyone else, including institution owners", async () => {
    for (const c of [A.owner, await learner()]) {
      expect((await c.get("/api/platform/institutions")).status).toBe(404);
      expect((await c.get(`/api/platform/institutions/${A.institutionId}`)).status).toBe(404);
      expect((await c.post(`/api/platform/institutions/${A.institutionId}/licences`, { plan: "standard", seats: 9999, startsOn: "2026-01-01", endsOn: "2030-01-01" })).status).toBe(404);
      expect((await c.patch(`/api/platform/institutions/${A.institutionId}`, { status: "suspended" })).status).toBe(404);
    }
    // Platform rights can't be granted over the web, not even by a platform admin.
    const target = await learner();
    const id = (await target.get("/api/me")).body.user.id;
    for (const c of [A.owner, platform]) {
      const r = await c.post("/api/auth/admin/set-role", { userId: id, role: "platform_admin" });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
    const [row] = await sql`select platform_role from users where id = ${id}`;
    expect(row.platformRole).toBe("user");
  });

  it("pauses a whole institution: members lose access, codes stop working, admins are told", async () => {
    const C = await newInstitution("university", "Paused University");
    const code = (await C.owner.post("/api/institution/codes", { label: "Intake" })).body.code;
    const s = await learner();
    expect((await s.post("/api/enroll", { code })).status).toBe(200);
    const course = (await C.owner.post("/api/institution/courses", { name: "Law 101" })).body.id;
    await C.owner.post(`/api/institution/courses/${course}/students`, { userIds: [(await s.get("/api/me")).body.user.id] });
    expect((await platform.patch(`/api/platform/institutions/${C.institutionId}`, { status: "suspended", reason: "Unpaid invoice" })).status).toBe(200);
    expect(await lastMail(C.ownerEmail, "notice")).toContain("Unpaid invoice");
    expect((await s.get(`/api/spaces/${course}`)).status).toBe(404);
    expect((await C.owner.get("/api/institution/overview")).status).toBe(403);
    expect((await (await learner()).post("/api/enroll", { code })).status).toBe(403);
    expect((await platform.patch(`/api/platform/institutions/${C.institutionId}`, { status: "active" })).status).toBe(200);
    expect((await s.get(`/api/spaces/${course}`)).status).toBe(200);
  });
});

describe("reports", () => {
  it("measures completion from what students opened, scoped to the viewer", async () => {
    const R = await newInstitution("university", "Reports University");
    const t1 = await addPerson(R.owner, "teacher");
    const t2 = await addPerson(R.owner, "teacher");
    const contributor = await addPerson(R.owner, "contributor");
    const tid = async (c: Client) => (await c.get("/api/me")).body.user.id;
    const course = (await R.owner.post("/api/institution/courses", { name: "Statistics", teacherIds: [await tid(t1.client)] })).body.id;
    await R.owner.post("/api/institution/courses", { name: "Economics", teacherIds: [await tid(t2.client)] });
    const s = await addPerson(R.owner, "student", { birthYear: 2000 });
    await t1.client.post(`/api/institution/courses/${course}/students`, { userIds: [await tid(s.client)] });
    const text = "Regression models the relationship between variables in a dataset. ".repeat(6);
    const d1 = (await t1.client.post(`/api/spaces/${course}/documents`, { kind: "text", title: "=HYPERLINK(1)", text })).body.id;
    await t1.client.post(`/api/spaces/${course}/documents`, { kind: "text", title: "Week 2", text });
    expect((await s.client.get(`/api/documents/${d1}`)).status).toBe(200);

    const mine = (await t1.client.get("/api/institution/reports")).body;
    expect(mine.scope).toBe("my_courses");
    expect(mine.courses.map((c: { name: string }) => c.name)).toEqual(["Statistics"]);
    expect(mine.courses[0]).toMatchObject({ students: 1, published: 2, completed: 0 });
    expect(Number(mine.courses[0].completion)).toBeCloseTo(0.5);
    expect((await t2.client.get("/api/institution/reports")).body.courses.map((c: { name: string }) => c.name)).toEqual(["Economics"]);
    expect((await contributor.client.get("/api/institution/reports")).status).toBe(403);
    const all = (await R.owner.get("/api/institution/reports")).body;
    expect(all.scope).toBe("institution");
    expect(all.courses).toHaveLength(2);
    expect(all.weekly.at(-1).joined).toBeGreaterThanOrEqual(1);
    const csv = await R.owner.req("GET", "/api/institution/reports?format=csv");
    expect(typeof csv.body === "string" ? csv.body : JSON.stringify(csv.body)).toContain("Statistics");
    const other = (await A.owner.get("/api/institution/reports")).body;
    expect(other.courses.some((c: { name: string }) => c.name === "Statistics")).toBe(false);
  });
});

