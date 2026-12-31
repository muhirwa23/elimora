// A study set a student made in a class course, or any set the lecturer hasn't checked, stays with its maker (and
// the course's managers): a classmate's click on "Quiz" or "Flashcards" never hands it over, and the review queue
// never serves its cards to anyone else.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, newInstitution, sql } from "./helpers";

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, maker: Person, other: Person;
let course = "", doc = "";
let teacherId = "", makerId = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;
const CARDS = { cards: [{ front: "What do mitochondria make?", back: "ATP", concept: "Respiration" }, { front: "Where is ATP made?", back: "Mitochondria", concept: "Respiration" }] };

afterAll(async () => {
  await sql.end();
});

beforeAll(async () => {
  const A = await newInstitution("university", "Unchecked Sets College");
  const saved = await A.owner.req("PUT", "/api/admin/provider", {
    name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "demo" }], defaultModel: "demo", embeddingModel: "demo-embed",
  });
  expect(saved.status).toBe(200);
  teacher = await addPerson(A.owner, "teacher");
  maker = await addPerson(A.owner, "student");
  other = await addPerson(A.owner, "student");
  teacherId = await uid(teacher);
  makerId = await uid(maker);
  const r = await A.owner.post("/api/institution/courses", { name: "Biology", courseCode: "BIO2", teacherIds: [teacherId] });
  course = r.body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [makerId, await uid(other)] });
  const d = await teacher.client.req("POST", `/api/spaces/${course}/documents`, { kind: "text", title: "Cells", text: "Mitochondria release energy as ATP. ".repeat(20), prepare: false });
  doc = d.body.id;
  for (let i = 0; i < 60 && (await teacher.client.get(`/api/documents/${doc}`)).body?.document?.status !== "ready"; i++) await new Promise((x) => setTimeout(x, 300));
  // Visible to students.
  await sql`update documents set visibility = 'published' where id = ${doc}`;
});

describe("a student's click on a study tool", () => {
  it("never gets a classmate's unchecked set, and gets their own instead", async () => {
    const [{ id: theirs }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by)
      values (${course}, ${doc}, 'quiz', 'Quiz', 'ready', ${sql.json({ questions: [] })}, ${makerId}) returning id`;
    // The maker gets their own set back.
    const mine = await maker.client.post(`/api/documents/${doc}/study-sets`, { kind: "quiz" });
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ id: theirs, existing: true });
    // A classmate does not: a new set of their own is made.
    const r = await other.client.post(`/api/documents/${doc}/study-sets`, { kind: "quiz" });
    expect(r.status).toBe(200);
    expect(r.body.id).not.toBe(theirs);
    expect(r.body.existing).toBe(false);
    const [made] = await sql<{ createdBy: string; approved: boolean }[]>`select created_by, approved_at is not null as approved from study_sets where id = ${r.body.id}`;
    expect(made).toEqual({ createdBy: await uid(other), approved: false });
    // Asking again returns that same set (the early return keeps to the student's own and checked sets too).
    const again = await other.client.post(`/api/documents/${doc}/study-sets`, { kind: "quiz" });
    expect(again.body).toEqual({ id: r.body.id, existing: true });
    expect((await other.client.get(`/api/study-sets/${theirs}`)).status).toBe(404);
  });

  it("gets the lecturer's checked set even when a classmate made a newer unchecked one", async () => {
    const [{ id: checked }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by, created_at)
      values (${course}, ${doc}, 'summary', 'Summary', 'ready', ${sql.json({ summary: "Cells." })}, ${teacherId}, now(), ${teacherId}, now() - interval '1 hour') returning id`;
    const [{ id: newer }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by)
      values (${course}, ${doc}, 'summary', 'Summary', 'ready', ${sql.json({ summary: "Mine." })}, ${makerId}) returning id`;
    const r = await other.client.post(`/api/documents/${doc}/study-sets`, { kind: "summary" });
    expect(r.body).toEqual({ id: checked, existing: true });
    const m = await maker.client.post(`/api/documents/${doc}/study-sets`, { kind: "summary" });
    expect(m.body).toEqual({ id: newer, existing: true });
    // The lecturer may still see every set.
    const t = await teacher.client.post(`/api/documents/${doc}/study-sets`, { kind: "summary" });
    expect(t.body).toEqual({ id: newer, existing: true });
  });
});

describe("the flashcard review queue", () => {
  it("serves checked cards and a student's own, never a classmate's unchecked cards", async () => {
    const [{ id: unchecked }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by)
      values (${course}, ${doc}, 'flashcards', 'My cards', 'ready', ${sql.json(CARDS)}, ${makerId}) returning id`;
    const [{ id: checked }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
      values (${course}, ${doc}, 'flashcards', 'Flashcards', 'ready', ${sql.json(CARDS)}, ${teacherId}, now(), ${teacherId}) returning id`;
    // A due review left over on the classmate's set (made before it was hidden) isn't served either.
    await sql`insert into card_reviews (user_id, set_id, card_no, state, due_at) values (${await uid(other)}, ${unchecked}, 0, '{}'::jsonb, now() - interval '1 day')`;

    const r = await other.client.get("/api/review");
    expect(r.status).toBe(200);
    const sets = (rows: { setId: string }[]) => new Set(rows.map((x) => x.setId));
    expect(sets(r.body.fresh).has(checked)).toBe(true);
    expect(sets(r.body.fresh).has(unchecked)).toBe(false);
    expect(sets(r.body.due).has(unchecked)).toBe(false);

    const own = await maker.client.get("/api/review");
    expect(sets(own.body.fresh).has(unchecked)).toBe(true);
  });
});
