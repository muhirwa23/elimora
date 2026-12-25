// Learner memory: what is remembered from each answer, how the tutor gets it back, and who may see or delete it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, sql } from "./helpers";

process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";
const memory = () => import("../../src/lib/memory");

afterAll(async () => {
  await sql.end();
  const { db } = await import("../../src/lib/db");
  await db().end();
});

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, otherTeacher: Person, s1: Person, s2: Person;
let course = "", doc = "", quiz = "", lesson = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

const QUESTIONS = [
  { type: "mcq", prompt: "What colour of light does chlorophyll reflect?", options: ["Red", "Green", "Blue"], answer: 1, explanation: "It reflects green.", concept: "Chlorophyll and light", pages: [1], difficulty: "easy" },
  { type: "tf", prompt: "Photosynthesis releases oxygen.", answer: true, explanation: "Oxygen is released.", concept: "Photosynthesis products", pages: [1], difficulty: "easy" },
  { type: "fill", prompt: "Plants store energy as ____.", answer: "glucose", accept: ["sugar"], explanation: "Glucose.", concept: "Photosynthesis products", pages: [1], difficulty: "medium" },
];
const LESSON = {
  title: "Light",
  sections: [
    {
      title: "Chlorophyll and light",
      steps: [
        { say: "Plants look green.", board: [], pages: [1] },
        {
          say: "Quick question.",
          board: [],
          pages: [1],
          check: { prompt: "Which light does chlorophyll absorb most?", options: ["Green", "Red and blue"], answer: 1, explain: "", whyNot: ["Green is reflected, that's why leaves look green.", ""] },
        },
      ],
    },
  ],
};

async function submitQuiz(c: Client, answers: Record<string, unknown>) {
  const r = await c.post(`/api/study-sets/${quiz}/attempt`, { answers });
  expect(r.status).toBe(200);
  return r.body;
}

beforeAll(async () => {
  const A = await newInstitution("university", "Memory University");
  teacher = await addPerson(A.owner, "teacher");
  otherTeacher = await addPerson(A.owner, "teacher");
  s1 = await addPerson(A.owner, "student");
  s2 = await addPerson(A.owner, "student");
  const r = await A.owner.post("/api/institution/courses", { name: "Biology", courseCode: "BIO1", teacherIds: [await uid(teacher)] });
  course = r.body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(s1), await uid(s2)] });
  const d = await teacher.client.req("POST", `/api/spaces/${course}/documents`, { kind: "text", title: "Photosynthesis", text: "Chlorophyll absorbs red and blue light and reflects green. ".repeat(10) });
  doc = d.body.id;
  for (let i = 0; i < 40 && (await teacher.client.get(`/api/documents/${doc}`)).body?.document?.status !== "ready"; i++) await new Promise((x) => setTimeout(x, 300));
  const t = await uid(teacher);
  [{ id: quiz }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, ${doc}, 'quiz', 'Quiz: light', 'ready', ${sql.json({ questions: QUESTIONS })}, ${t}, now(), ${t}) returning id`;
  [{ id: lesson }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, ${doc}, 'whiteboard', 'Lesson', 'ready', ${sql.json(LESSON)}, ${t}, now(), ${t}) returning id`;
});

describe("what is remembered", () => {
  it("keeps the exact mistake from a quiz, linked to the attempt, and brings the idea back for review", async () => {
    const out = await submitQuiz(s1.client, { "0": 0, "1": true, "2": "glucose" });
    expect(out.weakConcepts.map((w: { concept: string }) => w.concept)).toEqual(["Chlorophyll and light"]);
    const id = await uid(s1);
    const [c] = await sql`select * from learner_concepts where user_id = ${id} and space_id = ${course} and concept_key = 'chlorophyll light'`;
    expect(c.misconception).toBe('Chose "Red" instead of "Green".');
    expect(c.wrong).toBe(1);
    expect(new Date(c.nextReviewAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    const [ev] = await sql`select * from learner_events where id = ${c.misconceptionEventId}`;
    expect(ev).toMatchObject({ kind: "quiz", sourceType: "attempt", outcome: 0 });
    const [attempt] = await sql`select id from attempts where id = ${ev.sourceId}`;
    expect(attempt).toBeTruthy();
    const [good] = await sql`select * from learner_concepts where user_id = ${id} and space_id = ${course} and concept_key = 'photosynthesis products'`;
    expect(good).toMatchObject({ correct: 1, wrong: 0, misconception: null });
    expect(good.intervalDays).toBe(1);

    const mine = (await s1.client.get("/api/memory")).body;
    const concept = mine.spaces[0].concepts.find((x: { key: string }) => x.key === "chlorophyll light");
    expect(concept).toMatchObject({ status: "needs_work", due: true, mistake: 'Chose "Red" instead of "Green".', from: { kind: "quiz", title: "Quiz: light" } });
    const recap = (await s1.client.get(`/api/spaces/${course}/recap`)).body;
    expect(recap.mistake).toMatchObject({ label: "Chlorophyll and light" });
  });

  it("records lesson quick questions from the lesson's own answer key, with its reason for the wrong option", async () => {
    expect((await s1.client.post(`/api/study-sets/${lesson}/check`, { step: "s0-1", choice: 0 })).body).toMatchObject({ correct: false, remembered: true });
    const [ev] = await sql`select * from learner_events where source_id = ${lesson} and kind = 'lesson_check' order by id desc limit 1`;
    expect(ev.detail.mistake).toBe(`Chose "Green" instead of "Red and blue". Green is reflected, that's why leaves look green.`);
    expect((await s1.client.post(`/api/study-sets/${lesson}/check`, { step: "s0-0", choice: 0 })).status).toBe(400);
    expect((await s1.client.post(`/api/study-sets/${lesson}/check`, { step: "s9-9", choice: 0 })).status).toBe(400);
    expect((await s1.client.post(`/api/study-sets/${quiz}/check`, { step: "s0-1", choice: 0 })).status).toBe(404);
  });

  it("gives the tutor only the ideas a question touches, with the mistake to address", async () => {
    const { memoryForTurn } = await memory();
    const id = await uid(s1);
    const turn = await memoryForTurn(id, course, "Why does chlorophyll look green?");
    expect(turn.block).toContain("Chlorophyll and light");
    expect(turn.block).toContain("Address this exact mistake");
    expect(turn.block).not.toContain("Photosynthesis products");
    expect(turn.touched).toEqual([{ key: "chlorophyll light", label: "Chlorophyll and light", variant: "personal", reteach: true }]);
    expect((await memoryForTurn(id, course, "When was the course started?")).block).toBe("");
    // Another student with no memory gets nothing extra.
    expect((await memoryForTurn(await uid(s2), course, "Why does chlorophyll look green?")).block).toBe("");
  });

  it("picks practice for what was got wrong, marks it, and records what helped", async () => {
    const p = (await s1.client.get(`/api/spaces/${course}/practice`)).body.items;
    expect(p[0]).toMatchObject({ concept: "Chlorophyll and light", why: "mistake" });
    expect(p[0].question.answer).toBeUndefined();
    const items = p.map((it: { ref: string; question: { type: string } }) => ({
      ref: it.ref,
      answer: it.ref.endsWith(":0") ? 1 : it.question.type === "tf" ? true : "glucose",
    }));
    const graded = (await s1.client.post(`/api/spaces/${course}/practice`, { items })).body;
    expect(graded.score).toBe(graded.maxScore);
    expect(graded.review[0].explanation).toBeTruthy();
    const [c] = await sql`select * from learner_concepts where user_id = ${await uid(s1)} and space_id = ${course} and concept_key = 'chlorophyll light'`;
    expect(c.helped).toBe("practising it with questions picked for them");
    // Refs from another class's quiz, or made up, are refused.
    expect((await s1.client.post(`/api/spaces/${course}/practice`, { items: [{ ref: `${quiz}:99`, answer: 1 }] })).status).toBe(400);
  });

  it("shows the impact for the class: mistakes after a personal reteach or practice against none", async () => {
    // s2 makes the same mistake twice with nothing in between.
    await submitQuiz(s2.client, { "0": 2, "1": true, "2": "glucose" });
    await submitQuiz(s2.client, { "0": 2, "1": true, "2": "glucose" });
    const r = await teacher.client.get(`/api/spaces/${course}/memory`);
    expect(r.status).toBe(200);
    const chl = r.body.concepts.find((c: { conceptKey: string }) => c.conceptKey === "chlorophyll light");
    expect(chl.students).toBe(2);
    expect(chl.mistakes.map((m: { text: string }) => m.text)).toContain('Chose "Blue" instead of "Green".');
    // s1: quiz mistake, then a lesson mistake with nothing in between (repeated), then personal practice, right (not repeated).
    expect(r.body.impact.personal).toMatchObject({ mistakes: 1, repeated: 0, repeatRate: 0 });
    expect(r.body.impact.none.repeated).toBeGreaterThanOrEqual(1);
  });
});

describe("who may see and delete it", () => {
  it("lets only the class's own lecturer see the class view, and each student only their own memory", async () => {
    expect((await s1.client.get(`/api/spaces/${course}/memory`)).status).toBe(403);
    expect([403, 404]).toContain((await otherTeacher.client.get(`/api/spaces/${course}/memory`)).status);
    const theirs = (await s2.client.get("/api/memory")).body;
    expect(JSON.stringify(theirs)).not.toContain("Red");
    expect((await otherTeacher.client.get(`/api/spaces/${course}/recap`)).status).toBeGreaterThanOrEqual(403);
  });

  it("pauses: nothing new is kept and the tutor gets nothing", async () => {
    const id = await uid(s2);
    expect((await s2.client.patch("/api/memory", { paused: true })).body.profile.paused).toBe(true);
    const [before] = await sql`select count(*)::int as n from learner_events where user_id = ${id}`;
    await submitQuiz(s2.client, { "0": 0, "1": false, "2": "x" });
    const [after] = await sql`select count(*)::int as n from learner_events where user_id = ${id}`;
    expect(after.n).toBe(before.n);
    const { memoryForTurn } = await memory();
    expect((await memoryForTurn(id, course, "chlorophyll light")).block).toBe("");
    await s2.client.patch("/api/memory", { paused: false });
  });

  it("deletes one idea with its records and score, keeps the marks, then a whole class", async () => {
    const id = await uid(s1);
    const del = await s1.client.del(`/api/memory?spaceId=${course}&key=${encodeURIComponent("chlorophyll light")}`);
    expect(del.body.removed).toBe(1);
    expect((await sql`select 1 from learner_concepts where user_id = ${id} and concept_key = 'chlorophyll light'`).length).toBe(0);
    expect((await sql`select 1 from learner_events where user_id = ${id} and concept_key = 'chlorophyll light'`).length).toBe(0);
    expect((await sql`select 1 from mastery where user_id = ${id} and concept = 'Chlorophyll and light'`).length).toBe(0);
    expect((await sql`select 1 from attempts where user_id = ${id}`).length).toBeGreaterThan(0);
    expect((await sql`select 1 from learner_concepts where user_id = ${id}`).length).toBeGreaterThan(0);
    expect((await s1.client.del("/api/memory")).status).toBe(400);
    expect((await s1.client.del(`/api/memory?spaceId=${course}`)).status).toBe(200);
    expect((await sql`select 1 from learner_concepts where user_id = ${id}`).length).toBe(0);
  });

  it("deletes a student's memory of a class when they are taken off it", async () => {
    const id = await uid(s2);
    expect((await sql`select 1 from learner_concepts where user_id = ${id} and space_id = ${course}`).length).toBeGreaterThan(0);
    expect((await teacher.client.del(`/api/institution/courses/${course}/students/${id}`)).status).toBe(200);
    expect((await sql`select 1 from learner_concepts where user_id = ${id} and space_id = ${course}`).length).toBe(0);
    expect((await sql`select 1 from learner_events where user_id = ${id} and space_id = ${course}`).length).toBe(0);
  });

  it("keeps nothing for a school student under 16 until a parent consents", async () => {
    const school = await newInstitution("school", "Memory School");
    const kid = await addPerson(school.owner, "student", { birthYear: new Date().getFullYear() - 13 });
    const [k] = await sql<{ id: string; needsGuardianConsent: boolean }[]>`select id, needs_guardian_consent from users where lower(email) = ${kid.email}`;
    expect(k.needsGuardianConsent).toBe(true);
    const { recordOutcomes, memoryForTurn } = await memory();
    const space = (await school.owner.post("/api/spaces", { name: "S4 Biology" })).body.id;
    expect(await recordOutcomes(k.id, space, [{ label: "Cells", outcome: 0, kind: "quiz", mistake: "x" }])).toBe(false);
    expect((await sql`select 1 from learner_events where user_id = ${k.id}`).length).toBe(0);
    expect((await memoryForTurn(k.id, space, "cells")).block).toBe("");
  });

  it("clears old records: answer details after 12 months and remembered mistakes after 6", async () => {
    const { recordOutcomes, purgeOld } = await memory();
    const id = await uid(s1);
    await recordOutcomes(id, course, [{ label: "Calvin cycle", outcome: 0, kind: "quiz", mistake: "Mixed up the steps." }]);
    await sql`update learner_events set created_at = now() - interval '400 days' where user_id = ${id} and concept_key = 'calvin cycle'`;
    await sql`update learner_concepts set misconception_at = now() - interval '200 days' where user_id = ${id} and concept_key = 'calvin cycle'`;
    await purgeOld(true);
    expect((await sql`select 1 from learner_events where user_id = ${id} and concept_key = 'calvin cycle'`).length).toBe(0);
    const [c] = await sql`select misconception, misconception_event_id from learner_concepts where user_id = ${id} and concept_key = 'calvin cycle'`;
    expect(c).toMatchObject({ misconception: null, misconceptionEventId: null });
  });
});
