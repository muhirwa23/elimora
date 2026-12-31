import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

// Heads of department (role key "coordinator" with a department): they see and manage only their department's
// courses and students. A coordinator with no department, and admins, still see the whole institution.

afterAll(async () => {
  await sql.end();
});

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst;
let head: Client, wide: Client, admin: Client;
let headUserId: string, headMemberId: string;
const C = {} as Record<"sci" | "sci2" | "hum" | "none", string>;
const S = {} as Record<"sci" | "hum" | "none", { client: Client; id: string; email: string }>;

const uidOf = async (c: Client) => (await c.get("/api/me")).body.user.id as string;
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

async function student(courseId: string, name: string) {
  const code = (await A.owner.get(`/api/institution/courses/${courseId}`)).body.joinCode as string;
  const c = new Client();
  const email = await registerVerified(c, { mode: "personal", name });
  expect((await c.post("/api/spaces/join", { code })).status).toBe(200);
  return { client: c, id: await uidOf(c), email };
}

beforeAll(async () => {
  await sql`delete from rate_limits`;
  A = await newInstitution("university", "Department Scope University");
  const make = async (name: string, department: string | null) => {
    const r = await A.owner.post("/api/institution/courses", { name, department: department ?? "" });
    expect(r.status).toBe(200);
    return r.body.id as string;
  };
  C.sci = await make("Biology 101", "Sciences");
  C.sci2 = await make("Chemistry 101", "Sciences");
  C.hum = await make("History 101", "Humanities");
  C.none = await make("Study Skills", null);
  // Spelled differently on purpose: departments match ignoring case and extra spaces.
  await sql`update spaces set department = ' SCIENCES ' where id = ${C.sci2}`;

  S.sci = await student(C.sci, "Sara Science");
  S.hum = await student(C.hum, "Hugo History");
  S.none = await student(C.none, "Nina Nodept");

  const h = await addPerson(A.owner, "coordinator", { department: "Sciences" });
  head = h.client;
  headUserId = await uidOf(head);
  [{ id: headMemberId }] = await sql<{ id: string }[]>`select id from memberships where user_id = ${headUserId} and institution_id = ${A.institutionId}`;
  wide = (await addPerson(A.owner, "coordinator")).client;
  admin = (await addPerson(A.owner, "admin")).client;
});

describe("the head of department role", () => {
  it("keeps the coordinator key, shows as Head of department and records the department from the invitation", async () => {
    const [m] = await sql<{ role: string; department: string | null }[]>`select role, department from memberships where id = ${headMemberId}`;
    expect(m).toEqual({ role: "coordinator", department: "Sciences" });
    const ov = await head.get("/api/institution/overview");
    expect(ov.body.role).toBe("coordinator");
    expect(ov.body.roleLabel).toBe("Head of department (Sciences)");
    expect(ov.body.department).toBe("Sciences");
    const ow = await wide.get("/api/institution/overview");
    expect(ow.body.roleLabel).toBe("Head of department");
    expect(ow.body.department).toBeNull();
  });

  it("lists the institution's departments for the picker", async () => {
    const r = await A.owner.get("/api/institution/departments");
    expect(r.status).toBe(200);
    expect(r.body.departments).toEqual(["Humanities", "Sciences"]);
    expect((await head.get("/api/institution/departments")).body.departments).toEqual(["Sciences"]);
  });
});

describe("course lists", () => {
  it("a head sees only their department's courses", async () => {
    const r = await head.get("/api/institution/courses");
    expect(r.status).toBe(200);
    expect(ids(r.body.courses)).toEqual([C.sci, C.sci2].sort());
    expect(r.body.department).toBe("Sciences");
  });

  it("a coordinator with no department and an admin still see every course", async () => {
    const all = [C.sci, C.sci2, C.hum, C.none].sort();
    expect(ids((await wide.get("/api/institution/courses")).body.courses)).toEqual(all);
    expect(ids((await admin.get("/api/institution/courses")).body.courses)).toEqual(all);
  });

  it("a head's new course goes in their department, and they can't create one elsewhere", async () => {
    const r = await head.post("/api/institution/courses", { name: "Physics 101" });
    expect(r.status).toBe(200);
    const [row] = await sql<{ department: string }[]>`select department from spaces where id = ${r.body.id}`;
    expect(row.department).toBe("Sciences");
    expect((await head.post("/api/institution/courses", { name: "Economics", department: "Business" })).status).toBe(400);
    await sql`delete from spaces where id = ${r.body.id}`;
  });
});

describe("course management", () => {
  it("a head manages their department's courses", async () => {
    const r = await head.get(`/api/institution/courses/${C.sci}`);
    expect(r.status).toBe(200);
    expect(r.body.access).toBe("manage");
    expect(r.body.canAdminister).toBe(true);
    expect(r.body.students.map((s: { userId: string }) => s.userId)).toEqual([S.sci.id]);
    expect((await head.patch(`/api/institution/courses/${C.sci}`, { description: "Cells and life" })).status).toBe(200);
  });

  it("a head can't open or change another department's course", async () => {
    for (const id of [C.hum, C.none]) {
      expect([403, 404]).toContain((await head.get(`/api/institution/courses/${id}`)).status);
      expect([403, 404]).toContain((await head.patch(`/api/institution/courses/${id}`, { description: "x" })).status);
      expect([403, 404]).toContain((await head.post(`/api/institution/courses/${id}/staff`, { userId: headUserId, role: "lecturer" })).status);
      expect([403, 404]).toContain((await head.post(`/api/institution/courses/${id}/groups`, { name: "Group A" })).status);
      expect([403, 404]).toContain((await head.del(`/api/institution/courses/${id}/students/${S.hum.id}`)).status);
    }
    const [still] = await sql`select 1 from space_members where space_id = ${C.hum} and user_id = ${S.hum.id}`;
    expect(still).toBeTruthy();
  });

  it("a head can't move a course out of their department", async () => {
    expect((await head.patch(`/api/institution/courses/${C.sci}`, { department: "Humanities" })).status).toBe(400);
    expect((await head.patch(`/api/institution/courses/${C.sci}`, { department: "sciences" })).status).toBe(200);
  });

  it("a coordinator with no department and an admin still open every course", async () => {
    for (const c of [wide, admin]) {
      const r = await c.get(`/api/institution/courses/${C.hum}`);
      expect(r.status).toBe(200);
      expect(r.body.canAdminister).toBe(true);
    }
  });
});

describe("reports", () => {
  it("reports and the courses CSV hold only the head's department", async () => {
    const r = await head.get("/api/institution/reports");
    expect(r.status).toBe(200);
    expect(r.body.scope).toBe("department");
    expect(r.body.department).toBe("Sciences");
    expect(ids(r.body.courses)).toEqual([C.sci, C.sci2].sort());
    expect(r.body.status.active).toBe(1);
    const csv = await head.get("/api/institution/reports?format=csv");
    expect(csv.status).toBe(200);
    expect(csv.body).toContain("Biology 101");
    expect(csv.body).toContain("Chemistry 101");
    expect(csv.body).not.toContain("History 101");
    expect(csv.body).not.toContain("Study Skills");
  });

  it("the students CSV holds only the department's students and courses", async () => {
    const csv = await head.get("/api/institution/export");
    expect(csv.status).toBe(200);
    expect(csv.body).toContain(S.sci.email);
    expect(csv.body).not.toContain(S.hum.email);
    expect(csv.body).not.toContain(S.none.email);
    expect(csv.body).not.toContain("History 101");
    const all = await admin.get("/api/institution/export");
    for (const s of [S.sci, S.hum, S.none]) expect(all.body).toContain(s.email);
  });

  it("the dashboard counts only the department", async () => {
    const r = await head.get("/api/institution/dashboard");
    expect(r.status).toBe(200);
    expect(r.body.scope).toBe("department");
    expect(r.body.students.total).toBe(1);
    expect(r.body.courses.total).toBe(2);
    expect(r.body.staff).toBeNull();
    const w = await wide.get("/api/institution/dashboard");
    expect(w.body.scope).toBe("institution");
    expect(w.body.students.total).toBe(3);
    expect(w.body.courses.total).toBe(4);
  });

  it("this week, and its CSV, cover only the department", async () => {
    const r = await head.get("/api/institution/class-week");
    expect(r.status).toBe(200);
    expect(r.body.scope).toBe("department");
    expect(r.body.headDepartment).toBe("Sciences");
    expect(ids(r.body.courses)).toEqual([C.sci, C.sci2].sort());
    expect((await head.get("/api/institution/class-week?department=Humanities")).body.courses).toEqual([]);
    const csv = await head.get("/api/institution/class-week?format=csv");
    expect(csv.status).toBe(200);
    expect(csv.body).toContain("Biology 101");
    expect(csv.body).not.toContain("History 101");
    const w = await wide.get("/api/institution/class-week");
    expect(w.body.scope).toBe("institution");
    expect(ids(w.body.courses)).toEqual([C.sci, C.sci2, C.hum, C.none].sort());
  });
});

describe("students", () => {
  it("a head lists and opens only their department's students", async () => {
    const r = await head.get("/api/institution/members?group=students");
    expect(r.status).toBe(200);
    expect(r.body.members.map((m: { userId: string }) => m.userId)).toEqual([S.sci.id]);
    expect((await head.get(`/api/institution/students/${S.sci.id}`)).status).toBe(200);
    expect((await head.get(`/api/institution/students/${S.hum.id}`)).status).toBe(404);
    const w = await wide.get("/api/institution/members?group=students");
    expect(w.body.members.map((m: { userId: string }) => m.userId).sort()).toEqual([S.sci.id, S.hum.id, S.none.id].sort());
  });

  it("a head can't suspend a student outside their department", async () => {
    const [m] = await sql<{ id: string }[]>`select id from memberships where user_id = ${S.hum.id} and institution_id = ${A.institutionId}`;
    expect((await head.patch(`/api/institution/members/${m.id}`, { status: "suspended" })).status).toBe(404);
    const [row] = await sql<{ status: string }[]>`select status from memberships where id = ${m.id}`;
    expect(row.status).toBe("active");
  });
});

describe("codes and invitations", () => {
  it("a head makes codes only for their department's courses, and sees only those", async () => {
    expect((await head.post("/api/institution/codes", { label: "Everyone" })).status).toBe(400);
    expect((await head.post("/api/institution/codes", { label: "History", courseId: C.hum })).status).toBe(403);
    const ok = await head.post("/api/institution/codes", { label: "Biology", courseId: C.sci });
    expect(ok.status).toBe(200);
    const list = await head.get("/api/institution/codes");
    expect(list.status).toBe(200);
    const courses = list.body.codes.map((c: { courseId: string | null }) => c.courseId);
    expect(courses).toContain(C.sci);
    expect(courses).not.toContain(C.hum);
    expect(courses).not.toContain(C.none);
    const owners = await A.owner.get("/api/institution/codes");
    expect(owners.body.codes.map((c: { courseId: string | null }) => c.courseId)).toEqual(expect.arrayContaining([C.hum, C.none]));
    const [hum] = await sql<{ id: string }[]>`select id from enrollment_codes where course_id = ${C.hum} and revoked_at is null limit 1`;
    expect((await head.del(`/api/institution/codes/${hum.id}`)).status).toBe(404);
    expect((await head.get(`/api/institution/codes/${hum.id}`)).status).toBe(404);
  });

  it("a head can't invite students into another department's course", async () => {
    const r = await head.post("/api/institution/members", { emails: ["new-student@test.elimora.rw"], role: "student", courseId: C.hum });
    expect(r.status).toBe(200);
    expect(r.body.results[0].ok).toBe(false);
  });
});

describe("staff views are recorded", () => {
  it("a head's look at a course's results and their export are in the activity log", async () => {
    await head.get(`/api/institution/courses/${C.sci2}`);
    const [view] = await sql`select 1 from audit_log where user_id = ${headUserId} and action = 'student.view'
      and detail->>'spaceId' = ${C.sci2} and detail->>'what' = 'course results'`;
    expect(view).toBeTruthy();
    const [exp] = await sql<{ detail: { department?: string } }[]>`select detail from audit_log where user_id = ${headUserId} and action = 'report.export' order by id desc limit 1`;
    expect(exp.detail.department).toBe("Sciences");
  });
});

describe("setting the department", () => {
  it("owners change or clear a head's department; the head's view follows", async () => {
    expect((await A.owner.patch(`/api/institution/members/${headMemberId}`, { department: "humanities" })).status).toBe(200);
    expect(ids((await head.get("/api/institution/courses")).body.courses)).toEqual([C.hum]);
    expect((await A.owner.patch(`/api/institution/members/${headMemberId}`, { department: null })).status).toBe(200);
    expect(ids((await head.get("/api/institution/courses")).body.courses)).toEqual([C.sci, C.sci2, C.hum, C.none].sort());
    expect((await A.owner.patch(`/api/institution/members/${headMemberId}`, { department: "Sciences" })).status).toBe(200);
  });

  it("a head can't set departments, and only heads have one", async () => {
    const [wideM] = await sql<{ id: string }[]>`select m.id from memberships m where m.institution_id = ${A.institutionId}
      and m.role = 'coordinator' and m.department is null`;
    expect((await head.patch(`/api/institution/members/${wideM.id}`, { department: "Sciences" })).status).toBe(403);
    const t = await addPerson(A.owner, "teacher");
    const [tm] = await sql<{ id: string }[]>`select id from memberships where user_id = ${await uidOf(t.client)} and institution_id = ${A.institutionId}`;
    expect((await A.owner.patch(`/api/institution/members/${tm.id}`, { department: "Sciences" })).status).toBe(400);
  });

  it("changing a head to another role drops the department", async () => {
    const h = await addPerson(A.owner, "coordinator", { department: "Humanities" });
    const [m] = await sql<{ id: string }[]>`select id from memberships where user_id = ${await uidOf(h.client)} and institution_id = ${A.institutionId}`;
    expect((await A.owner.patch(`/api/institution/members/${m.id}`, { role: "teacher" })).status).toBe(200);
    const [row] = await sql<{ department: string | null }[]>`select department from memberships where id = ${m.id}`;
    expect(row.department).toBeNull();
  });
});

// Course pages outside the institution portal (/api/spaces/...) decide access in src/lib/access.ts spaceAccess and
// list courses in src/lib/views.ts spaceLists. Run with DEPT_SCOPE_WIRED=1 once those use department-scope.ts.
describe.runIf(process.env.DEPT_SCOPE_WIRED === "1")("course pages outside the portal", () => {
  it("a head can't open another department's course page, and their course list leaves it out", async () => {
    expect([403, 404]).toContain((await head.get(`/api/spaces/${C.hum}`)).status);
    expect((await head.get(`/api/spaces/${C.sci}`)).status).toBe(200);
    const list = (await head.get("/api/spaces")).body.spaces.map((s: { id: string }) => s.id);
    expect(list).toContain(C.sci);
    expect(list).not.toContain(C.hum);
    expect((await wide.get(`/api/spaces/${C.hum}`)).status).toBe(200);
  });
});

// Security review, Dec 31: a head of department must not pull other students into reach, move courses between
// departments, or manage the accounts of students they only teach.
describe("a head can't widen their own reach", () => {
  it("picks and enrols only students already in the department's courses", async () => {
    const r = await head.get(`/api/institution/courses/${C.sci2}`);
    expect(r.status).toBe(200);
    const pick = r.body.enrollable.map((s: { userId: string }) => s.userId);
    expect(pick).toEqual([S.sci.id]);
    expect(JSON.stringify(r.body.enrollable)).not.toContain(S.hum.email);
    const refused = await head.post(`/api/institution/courses/${C.sci2}/students`, { userIds: [S.hum.id] });
    expect(refused.status).toBe(400);
    expect((await head.post(`/api/institution/courses/${C.sci2}/students`, { userIds: [S.none.id, S.sci.id] })).status).toBe(400);
    const [none] = await sql`select 1 from space_members where space_id = ${C.sci2} and user_id in (${S.hum.id}, ${S.none.id})`;
    expect(none).toBeUndefined();
    expect((await head.post(`/api/institution/courses/${C.sci2}/students`, { userIds: [S.sci.id] })).status).toBe(200);
    // Everyone else still picks from the whole institution.
    const w = await wide.get(`/api/institution/courses/${C.sci2}`);
    expect(w.body.enrollable.map((s: { userId: string }) => s.userId).sort()).toEqual([S.hum.id, S.none.id].sort());
    await sql`delete from space_members where space_id = ${C.sci2} and user_id = ${S.sci.id}`;
  });

  it("doesn't manage the accounts of students in a course they only teach", async () => {
    expect((await A.owner.post(`/api/institution/courses/${C.hum}/staff`, { userId: headUserId, role: "lecturer" })).status).toBe(200);
    try {
      // As History's teacher the head sees its students, like any teacher...
      const taught = await head.get(`/api/institution/courses/${C.hum}`);
      expect(taught.status).toBe(200);
      expect(taught.body.canAdminister).toBe(false);
      // ...but picks from their department only, and can't suspend or record consent for a History student.
      expect(taught.body.enrollable.map((s: { userId: string }) => s.userId)).not.toContain(S.none.id);
      expect((await head.post(`/api/institution/courses/${C.hum}/students`, { userIds: [S.none.id] })).status).toBe(400);
      const [m] = await sql<{ id: string }[]>`select id from memberships where user_id = ${S.hum.id} and institution_id = ${A.institutionId}`;
      for (const status of ["suspended", "deactivated"]) {
        expect((await head.patch(`/api/institution/members/${m.id}`, { status })).status).toBe(404);
      }
      const [row] = await sql<{ status: string }[]>`select status from memberships where id = ${m.id}`;
      expect(row.status).toBe("active");
      const consent = await head.post("/api/admin/consent", { userId: S.hum.id, guardianName: "Grace Parent", guardianContact: "+250700000000", method: "Signed form" });
      expect(consent.status).toBe(404);
      const [u] = await sql<{ guardianConsentAt: string | null }[]>`select guardian_consent_at from users where id = ${S.hum.id}`;
      expect(u.guardianConsentAt).toBeNull();
      // Nor move the taught course into their own department.
      expect((await head.patch(`/api/institution/courses/${C.hum}`, { department: "Sciences" })).status).toBe(403);
      expect((await head.patch(`/api/institution/courses/${C.hum}`, { department: "Humanities", description: "Wars" })).status).toBe(200);
      const [c] = await sql<{ department: string }[]>`select department from spaces where id = ${C.hum}`;
      expect(c.department).toBe("Humanities");
    } finally {
      await sql`delete from space_members where space_id = ${C.hum} and user_id = ${headUserId}`;
    }
  });

  it("only owners and admins move a course to another department", async () => {
    const t = await addPerson(A.owner, "teacher");
    const tId = await uidOf(t.client);
    const wideId = await uidOf(wide);
    for (const id of [tId, wideId]) {
      expect((await A.owner.post(`/api/institution/courses/${C.none}/staff`, { userId: id, role: "lecturer" })).status).toBe(200);
    }
    // A teacher (and a coordinator with no department) keeps the department as it is, but can't change it.
    expect((await t.client.patch(`/api/institution/courses/${C.none}`, { department: "Sciences" })).status).toBe(403);
    expect((await wide.patch(`/api/institution/courses/${C.none}`, { department: "Sciences" })).status).toBe(403);
    expect((await t.client.patch(`/api/institution/courses/${C.none}`, { department: "", description: "How to study" })).status).toBe(200);
    expect([403, 404]).toContain((await t.client.patch(`/api/institution/courses/${C.hum}`, { department: "Sciences" })).status);
    let [c] = await sql<{ department: string | null }[]>`select department from spaces where id = ${C.none}`;
    expect(c.department).toBeNull();
    // The owner and an admin can.
    expect((await A.owner.patch(`/api/institution/courses/${C.none}`, { department: "Humanities" })).status).toBe(200);
    expect((await admin.patch(`/api/institution/courses/${C.none}`, { department: "" })).status).toBe(200);
    [c] = await sql<{ department: string | null }[]>`select department from spaces where id = ${C.none}`;
    expect(c.department).toBeNull();
    await sql`delete from space_members where space_id = ${C.none} and user_id in (${tId}, ${wideId})`;
  });

  it("a head's new course from the app home goes in their department", async () => {
    const r = await head.post("/api/spaces", { name: "Astronomy 101", kind: "class" });
    expect(r.status).toBe(200);
    const [row] = await sql<{ department: string | null }[]>`select department from spaces where id = ${r.body.id}`;
    expect(row.department).toBe("Sciences");
    const o = await A.owner.post("/api/spaces", { name: "Owner course", kind: "class" });
    const [orow] = await sql<{ department: string | null }[]>`select department from spaces where id = ${o.body.id}`;
    expect(orow.department).toBeNull();
    await sql`delete from spaces where id in (${r.body.id}, ${o.body.id})`;
  });

  it("a head invites students only into one of their department's courses", async () => {
    const none = await head.post("/api/institution/members", { emails: ["no-course-student@test.elimora.rw"], role: "student" });
    expect(none.body.results[0]).toMatchObject({ ok: false });
    expect(none.body.results[0].error).toMatch(/department's courses/);
    const ok = await head.post("/api/institution/members", { emails: [`dept-${Date.now()}@test.elimora.rw`], role: "student", courseId: C.sci });
    expect(ok.body.results[0].ok).toBe(true);
  });
});
