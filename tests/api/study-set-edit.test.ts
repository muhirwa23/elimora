/* eslint-disable @typescript-eslint/no-explicit-any */
// A lecturer edits a study set's content (PATCH /api/study-sets/[id]): quiz questions change, bad content is refused,
// students can't edit, and students' flashcard review history follows each card to its new place.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, newInstitution, sql } from "./helpers";

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, student: Person;
let course = "", doc = "", quiz = "", cards = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

const q = (prompt: string) => ({ type: "mcq", prompt, options: ["Right", "Wrong"], answer: 0, explanation: "Because.", concept: "Cells", pages: [1], difficulty: "medium" });
const card = (front: string) => ({ front, back: `Back of ${front}`, concept: "Cells", pages: [1] });

beforeAll(async () => {
  const A = await newInstitution("university", "Edit University");
  teacher = await addPerson(A.owner, "teacher");
  student = await addPerson(A.owner, "student");
  const t = await uid(teacher);
  course = (await A.owner.post("/api/institution/courses", { name: "Cells", courseCode: "CEL1", teacherIds: [t] })).body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(student)] });
  doc = (await teacher.client.post(`/api/spaces/${course}/documents`, { kind: "text", title: "Cells", text: "Cells are the smallest units of life. ".repeat(10) })).body.id;
  for (let i = 0; i < 40 && (await teacher.client.get(`/api/documents/${doc}`)).body?.document?.status !== "ready"; i++) await new Promise((x) => setTimeout(x, 300));
  [{ id: quiz }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by, ready_at)
    values (${course}, ${doc}, 'quiz', 'Quiz', 'ready', ${sql.json({ questions: [q("Q1"), q("Q2")] })}, ${t}, now(), ${t}, now() - interval '1 hour') returning id`;
  [{ id: cards }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, ${doc}, 'flashcards', 'Flashcards', 'ready', ${sql.json({ cards: [card("A"), card("B"), card("C")] })}, ${t}, now(), ${t}) returning id`;
});

afterAll(async () => {
  await sql.end();
});

const content = async (id: string) => (await sql<{ content: any }[]>`select content from study_sets where id = ${id}`)[0].content;

describe("editing a quiz", () => {
  it("lets the lecturer change, add and remove questions", async () => {
    const [before] = await sql<{ readyAt: Date; updatedAt: Date }[]>`select ready_at, updated_at from study_sets where id = ${quiz}`;
    const r = await teacher.client.patch(`/api/study-sets/${quiz}`, { content: { questions: [{ ...q("Q2 edited"), options: ["Yes", "No", "Maybe"], answer: 2 }, q("Q3")] } });
    expect(r.status).toBe(200);
    const got = (await teacher.client.get(`/api/study-sets/${quiz}`)).body.set.content;
    expect(got.questions.map((x: { prompt: string }) => x.prompt)).toEqual(["Q2 edited", "Q3"]);
    expect(got.questions[0]).toMatchObject({ options: ["Yes", "No", "Maybe"], answer: 2 });
    const [after] = await sql<{ readyAt: Date; updatedAt: Date }[]>`select ready_at, updated_at from study_sets where id = ${quiz}`;
    // An edit is not "becoming ready": the first-ready time used for set-up timing stays.
    expect(after.readyAt.getTime()).toBe(before.readyAt.getTime());
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });

  it("refuses content that isn't a valid quiz, and keeps the old content", async () => {
    const kept = await content(quiz);
    for (const bad of [{ questions: [] }, { questions: [{ type: "mcq", prompt: "No options" }] }, { questions: [{ ...q("Odd"), type: "essay" }] }, { cards: [card("A")] }, "text"]) {
      const r = await teacher.client.patch(`/api/study-sets/${quiz}`, { content: bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await content(quiz)).toEqual(kept);
  });

  it("doesn't let a student edit or approve it", async () => {
    const kept = await content(quiz);
    expect((await student.client.patch(`/api/study-sets/${quiz}`, { content: { questions: [q("Hacked")] } })).status).toBe(403);
    expect((await student.client.patch(`/api/study-sets/${quiz}`, { approved: false })).status).toBe(403);
    expect((await student.client.patch(`/api/study-sets/${quiz}`, { title: "Mine" })).status).toBe(403);
    expect(await content(quiz)).toEqual(kept);
  });
});

describe("editing flashcards", () => {
  it("keeps each student's review history with its card when cards are moved, and drops it for removed cards", async () => {
    for (const cardNo of [0, 1, 2]) {
      const r = await student.client.post(`/api/study-sets/${cards}/review`, { cardNo, grade: cardNo === 1 ? "again" : "good" });
      expect(r.status).toBe(200);
    }
    const s = await uid(student);
    const before = await sql<{ cardNo: number; reps: number; dueAt: Date }[]>`select card_no, reps, due_at from card_reviews where user_id = ${s} and set_id = ${cards} order by card_no`;
    expect(before.map((b) => b.cardNo)).toEqual([0, 1, 2]);

    // C moves to the front, a new card D goes in the middle, B is removed, A moves to the end (its back edited).
    const r = await teacher.client.patch(`/api/study-sets/${cards}`, { content: { cards: [card("C"), card("D"), { ...card("A"), back: "New back" }] } });
    expect(r.status).toBe(200);
    const after = await sql<{ cardNo: number; reps: number; dueAt: Date }[]>`select card_no, reps, due_at from card_reviews where user_id = ${s} and set_id = ${cards} order by card_no`;
    expect(after.map((a) => a.cardNo)).toEqual([0, 2]);
    expect(after[0].dueAt.getTime()).toBe(before[2].dueAt.getTime()); // C's history
    expect(after[1].dueAt.getTime()).toBe(before[0].dueAt.getTime()); // A's history
    const progress = (await student.client.get(`/api/study-sets/${cards}`)).body.progress;
    expect(progress.map((p: { cardNo: number }) => p.cardNo).sort()).toEqual([0, 2]);
  });

  it("refuses an empty deck, and a student can't edit the cards", async () => {
    expect((await teacher.client.patch(`/api/study-sets/${cards}`, { content: { cards: [] } })).status).toBe(400);
    expect((await student.client.patch(`/api/study-sets/${cards}`, { content: { cards: [card("Mine")] } })).status).toBe(403);
  });

  it("saves a deck where two cards have the same front", async () => {
    const r = await teacher.client.patch(`/api/study-sets/${cards}`, { content: { cards: [card("C"), card("C"), card("A")] } });
    expect(r.status).toBe(200);
  });

  // A known bug in PATCH /api/study-sets/[id]: two old cards with the same front both map to one new card, and the
  // second move hits card_reviews' primary key (409). Remove ".fails" once the route matches each new card only once.
  it("saves an edit to a deck whose old cards share a front, when a student has reviewed both", async () => {
    expect((await student.client.post(`/api/study-sets/${cards}/review`, { cardNo: 1, grade: "good" })).status).toBe(200);
    const r = await teacher.client.patch(`/api/study-sets/${cards}`, { content: { cards: [card("C"), card("A")] } });
    expect(r.status).toBe(200);
  });
});
