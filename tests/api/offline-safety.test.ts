/* eslint-disable @typescript-eslint/no-explicit-any */
// Work sent again after a dropped connection is counted once (flashcard ratings, quiz hand-ins), a rating queued by
// someone else on a shared computer is refused, and an older exam autosave can't overwrite a newer one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, newInstitution, sql } from "./helpers";

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, student: Person;
let course = "", cards = "", quiz = "", attempt = "";
let studentId = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

const q = (prompt: string) => ({ type: "mcq", prompt, options: ["Right", "Wrong"], answer: 0, explanation: "Because.", concept: "Cells", pages: [1], difficulty: "medium" });
const card = (front: string) => ({ front, back: `Back of ${front}`, concept: "Cells", pages: [1] });
const key = () => `k-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

beforeAll(async () => {
  await sql`delete from rate_limits`;
  const A = await newInstitution("university", "Offline University");
  teacher = await addPerson(A.owner, "teacher");
  student = await addPerson(A.owner, "student");
  const t = await uid(teacher);
  studentId = await uid(student);
  course = (await A.owner.post("/api/institution/courses", { name: "Cells", courseCode: "OFF1", teacherIds: [t] })).body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [studentId] });
  [{ id: quiz }] = await sql<{ id: string }[]>`insert into study_sets (space_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, 'quiz', 'Quiz', 'ready', ${sql.json({ questions: [q("Q1"), q("Q2")] })}, ${t}, now(), ${t}) returning id`;
  [{ id: cards }] = await sql<{ id: string }[]>`insert into study_sets (space_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, 'flashcards', 'Flashcards', 'ready', ${sql.json({ cards: [card("A"), card("B")] })}, ${t}, now(), ${t}) returning id`;
  const [{ id: exam }] = await sql<{ id: string }[]>`insert into exams (space_id, title, settings, status, questions, published, created_by)
    values (${course}, 'Offline test', ${sql.json({ timeLimitMinutes: null, helpLevel: "open" })}, 'ready', ${sql.json([q("E1"), q("E2"), q("E3")])}, true, ${t}) returning id`;
  [{ id: attempt }] = await sql<{ id: string }[]>`insert into attempts (user_id, space_id, exam_id) values (${studentId}, ${course}, ${exam}) returning id`;
});

afterAll(async () => {
  await sql.end();
});

const reps = async (cardNo: number) =>
  (await sql<{ reps: number }[]>`select reps from card_reviews where user_id = ${studentId} and set_id = ${cards} and card_no = ${cardNo}`)[0]?.reps ?? 0;

describe("flashcard ratings sent again", () => {
  it("counts a rating with the same request id once and answers the repeat the same way", async () => {
    const k = key();
    const first = await student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 0, grade: "good" }, { "idempotency-key": k });
    expect(first.status).toBe(200);
    expect(await reps(0)).toBe(1);
    const again = await student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 0, grade: "good" }, { "idempotency-key": k });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await reps(0)).toBe(1);
  });

  it("counts two tabs sending the same queued rating at once only once", async () => {
    const k = key();
    const send = () => student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 1, grade: "easy" }, { "idempotency-key": k });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(b.body).toEqual(a.body);
    expect(await reps(1)).toBe(1);
  });

  it("counts every rating with a new id, and ratings with no id as before", async () => {
    const before = await reps(0);
    expect((await student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 0, grade: "hard" }, { "idempotency-key": key() })).status).toBe(200);
    expect((await student.client.post(`/api/study-sets/${cards}/review`, { cardNo: 0, grade: "hard" })).status).toBe(200);
    expect(await reps(0)).toBe(before + 2);
  });

  it("refuses a rating queued by someone else on this device, and doesn't count it", async () => {
    const before = await reps(0);
    const r = await student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 0, grade: "again" }, { "idempotency-key": key(), "x-algojua-user": "00000000-0000-0000-0000-000000000000" });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("other_user");
    expect(await reps(0)).toBe(before);
    const mine = await student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 0, grade: "good" }, { "x-algojua-user": studentId });
    expect(mine.status).toBe(200);
  });

  it("keeps one person's request ids apart from another's", async () => {
    const k = key();
    expect((await student.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 1, grade: "good" }, { "idempotency-key": k })).status).toBe(200);
    expect((await teacher.client.req("POST", `/api/study-sets/${cards}/review`, { cardNo: 1, grade: "good" }, { "idempotency-key": k })).status).toBe(200);
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from request_keys where key = ${k}`;
    expect(row.n).toBe(2);
  });
});

describe("a quiz handed in twice", () => {
  const count = async () => (await sql<{ n: number }[]>`select count(*)::int as n from attempts where user_id = ${studentId} and set_id = ${quiz}`)[0].n;

  it("marks and keeps it once when the same hand-in is sent again", async () => {
    const before = await count();
    const body = { answers: { "0": 0, "1": 1 }, clientId: `run-${key()}:abc` };
    const first = await student.client.post(`/api/study-sets/${quiz}/attempt`, body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ score: 1, maxScore: 2 });
    const again = await student.client.post(`/api/study-sets/${quiz}/attempt`, body);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await count()).toBe(before + 1);
  });

  it("marks a different hand-in, and one sent by an older page with no id, each time", async () => {
    const before = await count();
    expect((await student.client.post(`/api/study-sets/${quiz}/attempt`, { answers: { "0": 0, "1": 0 }, clientId: `run-${key()}:def` })).status).toBe(200);
    expect((await student.client.post(`/api/study-sets/${quiz}/attempt`, { answers: { "0": 0, "1": 0 } })).status).toBe(200);
    expect(await count()).toBe(before + 2);
  });
});

describe("exam autosaves arriving out of order", () => {
  const answers = async () => (await sql<{ answers: any }[]>`select answers from attempts where id = ${attempt}`)[0].answers;

  it("skips an older numbered save from the same browser that lands after a newer one", async () => {
    const device = "device-aaaa-1111";
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: { "0": 1, "1": 0 }, device, seq: 2 })).body).toEqual({ ok: true });
    const late = await student.client.patch(`/api/attempts/${attempt}`, { answers: { "0": 0 }, device, seq: 1 });
    expect(late.status).toBe(200);
    expect(late.body).toEqual({ ok: true, stale: true });
    expect(await answers()).toEqual({ "0": 1, "1": 0 });
    // The same number twice is not newer either.
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: {}, device, seq: 2 })).body).toEqual({ ok: true, stale: true });
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: { "0": 1, "1": 1 }, device, seq: 3 })).body).toEqual({ ok: true });
    expect(await answers()).toEqual({ "0": 1, "1": 1 });
  });

  it("tells the page which browser saved last, its number and when", async () => {
    const r = await student.client.get(`/api/attempts/${attempt}`);
    expect(r.status).toBe(200);
    expect(r.body.attempt.lastSave).toMatchObject({ device: "device-aaaa-1111", seq: 3 });
    expect(new Date(r.body.attempt.lastSave.savedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("takes a save from another browser whatever its number, and one from an older page with no number", async () => {
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: { "2": 0 }, device: "device-bbbb-2222", seq: 1 })).body).toEqual({ ok: true });
    expect(await answers()).toEqual({ "2": 0 });
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: { "2": 1 } })).body).toEqual({ ok: true });
    expect(await answers()).toEqual({ "2": 1 });
    // After an unnumbered save, numbered ones from any browser go in again.
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: { "0": 0 }, device: "device-bbbb-2222", seq: 1 })).body).toEqual({ ok: true });
    const r = await student.client.get(`/api/attempts/${attempt}`);
    expect(r.body.attempt.lastSave).toMatchObject({ device: "device-bbbb-2222", seq: 1 });
  });

  it("refuses a malformed number", async () => {
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: {}, device: "device-bbbb-2222", seq: 0 })).status).toBe(400);
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: {}, device: "x", seq: 5 })).status).toBe(400);
  });
});
