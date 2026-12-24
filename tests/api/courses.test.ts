import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

afterAll(() => sql.end());

type Inst = Awaited<ReturnType<typeof newInstitution>>;
type Person = Awaited<ReturnType<typeof addPerson>>;
let A: Inst;
let ca: Person, teacher: Person, otherTeacher: Person, contributor: Person, s1: Person, s2: Person;
let course: string;
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

async function waitReady(c: Client, doc: string) {
  for (let i = 0; i < 40; i++) {
    const r = await c.get(`/api/documents/${doc}`);
    if (r.body?.document?.status === "ready") return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("document not ready");
}
const text = (topic: string) => `${topic} `.repeat(3) + `This lesson explains ${topic} in detail for the course. `.repeat(6);

beforeAll(async () => {
  A = await newInstitution("university", "Course University");
  ca = await addPerson(A.owner, "course_admin");
  teacher = await addPerson(A.owner, "teacher");
  otherTeacher = await addPerson(A.owner, "teacher");
  contributor = await addPerson(A.owner, "contributor");
  s1 = await addPerson(A.owner, "student");
  s2 = await addPerson(A.owner, "student");
  const r = await ca.client.post("/api/institution/courses", {
    name: "Human Anatomy", courseCode: "ANA101", department: "Health Sciences", programme: "Nursing", teacherIds: [await uid(teacher)],
  });
  expect(r.status).toBe(200);
  course = r.body.id;
  expect((await ca.client.post(`/api/institution/courses/${course}/staff`, { userId: await uid(contributor), role: "contributor" })).status).toBe(200);
  expect((await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(s1), await uid(s2)] })).status).toBe(200);
});

describe("courses", () => {
  it("lists courses for their teachers, not for other teachers", async () => {
    const mine = (await teacher.client.get("/api/institution/courses")).body.courses;
    expect(mine.map((c: { courseCode: string }) => c.courseCode)).toContain("ANA101");
    const theirs = (await otherTeacher.client.get("/api/institution/courses")).body.courses;
    expect(theirs).toHaveLength(0);
    expect((await otherTeacher.client.get(`/api/institution/courses/${course}`)).status).toBe(403);
    const detail = await teacher.client.get(`/api/institution/courses/${course}`);
    expect(detail.body.students).toHaveLength(2);
    expect(detail.body.staff.map((s: { role: string }) => s.role).sort()).toEqual(["contributor", "lecturer"]);
  });

  it("keeps drafts from students until they are published, and counts who opened them", async () => {
    const d = await teacher.client.req("POST", `/api/spaces/${course}/documents?visibility=draft`, { kind: "text", title: "Skeleton draft", text: text("skeleton bones femur") });
    expect(d.status).toBe(200);
    await waitReady(teacher.client, d.body.id);
    const listed = (await s1.client.get(`/api/spaces/${course}`)).body.documents.map((x: { id: string }) => x.id);
    expect(listed).not.toContain(d.body.id);
    expect((await s1.client.get(`/api/documents/${d.body.id}`)).status).toBe(404);
    expect((await s1.client.get(`/api/documents/${d.body.id}/pages`)).status).toBe(404);
    expect((await s1.client.get(`/api/documents/${d.body.id}/file`)).status).toBe(404);
    expect((await s1.client.post(`/api/documents/${d.body.id}/study-sets`, { kind: "summary" })).status).toBe(404);
    expect((await s1.client.post(`/api/spaces/${course}/exams`, { title: "x", sourceDocumentIds: [d.body.id], settings: { count: 3, types: ["mcq"] } })).status).toBe(400);

    // Chat over the whole course does not cite the draft.
    const chat = await s1.client.post("/api/chats", { spaceId: course });
    const [u1] = await sql<{ id: string }[]>`select id from users where lower(email) = ${s1.email}`;
    await sql`update users set needs_guardian_consent = false where id = ${u1.id}`;
    const ans = await s1.client.post(`/api/chats/${chat.body.chat.id}/messages`, { content: "Tell me about the femur bone", scope: "space" });
    expect(JSON.stringify(ans.body)).not.toContain(d.body.id);

    expect((await teacher.client.patch(`/api/documents/${d.body.id}`, { visibility: "published" })).status).toBe(200);
    expect((await s1.client.get(`/api/documents/${d.body.id}`)).status).toBe(200);
    expect((await s1.client.get(`/api/documents/${d.body.id}`)).status).toBe(200);
    const detail = await teacher.client.get(`/api/institution/courses/${course}`);
    expect(detail.body.materials.find((m: { id: string }) => m.id === d.body.id).viewers).toBe(1);

    expect((await teacher.client.patch(`/api/documents/${d.body.id}`, { visibility: "draft" })).status).toBe(200);
    expect((await s1.client.get(`/api/documents/${d.body.id}`)).status).toBe(404);
  });

  it("publishes to chosen groups only", async () => {
    const g1 = (await teacher.client.post(`/api/institution/courses/${course}/groups`, { name: "Group 1" })).body.id;
    const g2 = (await teacher.client.post(`/api/institution/courses/${course}/groups`, { name: "Group 2" })).body.id;
    expect((await teacher.client.patch(`/api/institution/courses/${course}/groups/${g1}`, { memberIds: [await uid(s1)] })).status).toBe(200);
    expect((await teacher.client.patch(`/api/institution/courses/${course}/groups/${g2}`, { memberIds: [await uid(s2)] })).status).toBe(200);
    // Someone outside the course cannot be put in a group.
    expect((await teacher.client.patch(`/api/institution/courses/${course}/groups/${g2}`, { memberIds: [await uid(otherTeacher)] })).status).toBe(400);
    const d = await teacher.client.post(`/api/spaces/${course}/documents`, { kind: "text", title: "Group 1 notes", text: text("kidney nephron") });
    expect((await teacher.client.patch(`/api/documents/${d.body.id}`, { audienceGroupIds: [g1] })).status).toBe(200);
    expect((await s1.client.get(`/api/documents/${d.body.id}`)).status).toBe(200);
    expect((await s2.client.get(`/api/documents/${d.body.id}`)).status).toBe(404);
    expect((await s2.client.get(`/api/spaces/${course}`)).body.documents.map((x: { id: string }) => x.id)).not.toContain(d.body.id);
    // Deleting the only target group puts the material back in draft instead of showing it to everyone.
    const del = await teacher.client.del(`/api/institution/courses/${course}/groups/${g1}`);
    expect(del.body.movedToDraft).toBe(1);
    expect((await s2.client.get(`/api/documents/${d.body.id}`)).status).toBe(404);
    expect((await s1.client.get(`/api/documents/${d.body.id}`)).status).toBe(404);
    const B = await newInstitution();
    const bGroup = await B.owner.post(`/api/institution/courses/${course}/groups`, { name: "x" });
    expect(bGroup.status).toBe(404);
  });

  it("makes contributors' uploads drafts and lets only teachers publish", async () => {
    const d = await contributor.client.post(`/api/spaces/${course}/documents`, { kind: "text", title: "Contributor notes", text: text("muscle tissue") });
    expect(d.status).toBe(200);
    const [row] = await sql<{ visibility: string }[]>`select visibility from documents where id = ${d.body.id}`;
    expect(row.visibility).toBe("draft");
    expect((await contributor.client.patch(`/api/documents/${d.body.id}`, { visibility: "published" })).status).toBe(403);
    expect((await contributor.client.get(`/api/spaces/${course}/dashboard`)).status).toBe(403);
    expect((await teacher.client.patch(`/api/documents/${d.body.id}`, { visibility: "published" })).status).toBe(200);
    expect((await s2.client.get(`/api/documents/${d.body.id}`)).status).toBe(200);
  });

  it("enrols only the institution's active students, and un-enrolling removes access", async () => {
    const outsider = new Client();
    await registerVerified(outsider, { mode: "personal" });
    const outsiderId = (await outsider.get("/api/me")).body.user.id;
    expect((await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [outsiderId] })).status).toBe(400);
    expect((await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(otherTeacher)] })).status).toBe(400);
    const s3 = await addPerson(A.owner, "student");
    expect((await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(s3)] })).status).toBe(200);
    expect((await s3.client.get(`/api/spaces/${course}`)).status).toBe(200);
    expect((await teacher.client.del(`/api/institution/courses/${course}/students/${await uid(s3)}`)).status).toBe(200);
    expect((await s3.client.get(`/api/spaces/${course}`)).status).toBe(403);
  });

  it("lets course administrators archive a course, which hides it from students", async () => {
    expect((await teacher.client.patch(`/api/institution/courses/${course}`, { status: "archived" })).status).toBe(403);
    expect((await teacher.client.patch(`/api/institution/courses/${course}`, { description: "Bones, muscles and organs." })).status).toBe(200);
    expect((await ca.client.patch(`/api/institution/courses/${course}`, { status: "archived" })).status).toBe(200);
    expect((await s1.client.get(`/api/spaces/${course}`)).status).toBe(404);
    expect((await s1.client.get("/api/spaces")).body.spaces.some((s: { id: string }) => s.id === course)).toBe(false);
    expect((await teacher.client.get(`/api/spaces/${course}`)).status).toBe(200);
    expect((await ca.client.patch(`/api/institution/courses/${course}`, { status: "active" })).status).toBe(200);
    expect((await s1.client.get(`/api/spaces/${course}`)).status).toBe(200);
  });

  it("keeps courses and documents out of other institutions' reach", async () => {
    const B = await newInstitution();
    expect((await B.owner.get(`/api/institution/courses/${course}`)).status).toBe(404);
    expect((await B.owner.patch(`/api/institution/courses/${course}`, { name: "x" })).status).toBe(404);
    const [doc] = await sql<{ id: string }[]>`select id from documents where space_id = ${course} limit 1`;
    expect((await B.owner.patch(`/api/documents/${doc.id}`, { visibility: "draft" })).status).toBe(404);
    expect((await B.owner.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(s1)] })).status).toBe(404);
  });
});
