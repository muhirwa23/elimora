// The lecturer checks every exam question before students see it (edit, delete, replace, tick), the mark scheme,
// timed mock exams, and classmates' unchecked study sets staying hidden. Uses the scripted demo model on port 4020
// (tests/e2e/demo-llm.mjs), saved as the school's AI provider like tests/api/evals.test.ts does.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, newInstitution, sql } from "./helpers";

type Person = Awaited<ReturnType<typeof addPerson>>;
let school: Awaited<ReturnType<typeof newInstitution>>;
let teacher: Person, student: Person, classmate: Person, otherTeacher: Person;
let course = "", doc = "", exam = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

async function waitFor<T>(fn: () => Promise<T | undefined>, what: string): Promise<T> {
  for (let i = 0; i < 160; i++) {
    const v = await fn();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function readyExam(id: string) {
  return waitFor(async () => {
    const r = await teacher.client.get(`/api/exams/${id}`);
    if (r.body?.exam?.status === "failed") throw new Error(`exam failed: ${r.body.exam.error}`);
    return r.body?.exam?.status === "ready" ? r.body : undefined;
  }, "exam questions");
}

beforeAll(async () => {
  await sql`delete from rate_limits`;
  school = await newInstitution("school", "Review School");
  const saved = await school.owner.req("PUT", "/api/admin/provider", {
    name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "demo" }], defaultModel: "demo", embeddingModel: "demo-embed",
  });
  expect(saved.status).toBe(200);
  teacher = await addPerson(school.owner, "teacher");
  otherTeacher = await addPerson(school.owner, "teacher");
  student = await addPerson(school.owner, "student", { birthYear: 2000 });
  classmate = await addPerson(school.owner, "student", { birthYear: 2000 });
  course = (await school.owner.post("/api/institution/courses", { name: "S5 Biology", courseCode: "BIO5", teacherIds: [await uid(teacher)] })).body.id;
  expect(course).toBeTruthy();
  expect((await school.owner.post("/api/institution/courses", { name: "S5 Chemistry", courseCode: "CHE5", teacherIds: [await uid(otherTeacher)] })).status).toBe(200);
  expect((await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(student), await uid(classmate)] })).status).toBe(200);
  const d = await teacher.client.post(`/api/spaces/${course}/documents`, {
    kind: "text",
    title: "Cell respiration",
    text: "Aerobic respiration happens in the mitochondria and makes up to 38 ATP per glucose. Anaerobic respiration makes only 2 ATP. ".repeat(8),
  });
  expect(d.status).toBe(200);
  doc = d.body.id;
  await waitFor(async () => ((await teacher.client.get(`/api/documents/${doc}`)).body?.document?.status === "ready" ? true : undefined), "document");
  expect((await teacher.client.patch(`/api/documents/${doc}`, { visibility: "published" })).status).toBe(200);
});

afterAll(async () => {
  await sql.end();
});

describe("study sets in a class", () => {
  it("hides a classmate's unchecked set from other students, but not from its maker or the lecturer", async () => {
    const made = await student.client.post(`/api/documents/${doc}/study-sets`, { kind: "summary", options: { focus: "ATP" } });
    expect(made.status).toBe(200);
    const [row] = await sql<{ approvedAt: string | null }[]>`select approved_at from study_sets where id = ${made.body.id}`;
    expect(row.approvedAt).toBeNull();
    const ids = async (p: Person) => ((await p.client.get(`/api/documents/${doc}`)).body.studySets as { id: string }[]).map((s) => s.id);
    expect(await ids(student)).toContain(made.body.id);
    expect(await ids(classmate)).not.toContain(made.body.id);
    expect(await ids(teacher)).toContain(made.body.id);
    // Once the lecturer checks it, the class sees it.
    expect((await teacher.client.patch(`/api/study-sets/${made.body.id}`, { approved: true })).status).toBe(200);
    expect(await ids(classmate)).toContain(made.body.id);
  });
});

describe("checking questions before sharing", () => {
  let count = 0;
  const qs = async () => (await teacher.client.get(`/api/exams/${exam}`)).body.exam.questions as Record<string, unknown>[];

  it("writes a lecturer's exam unchecked and refuses to share it", async () => {
    const made = await teacher.client.post(`/api/spaces/${course}/exams`, {
      title: "Term test",
      sourceDocumentIds: [doc],
      settings: { count: 4, types: ["mcq", "tf", "fill"], timeLimitMinutes: 20, helpLevel: "hints" },
    });
    expect(made.status).toBe(200);
    exam = made.body.id;
    // Sharing before the questions exist is refused too (the job may already be done, so either message is fine).
    const early = await teacher.client.patch(`/api/exams/${exam}`, { published: true });
    expect(early.status).toBe(409);
    const body = await readyExam(exam);
    const questions = body.exam.questions as { type: string; reviewed?: boolean }[];
    count = questions.length;
    expect(questions.map((q) => q.type)).toEqual(["mcq", "tf", "mcq", "fill"]);
    expect(questions.every((q) => q.reviewed === false)).toBe(true);
    expect(body.exam.review).toMatchObject({ needed: true, unchecked: 4, total: 4, started: false });
    const r = await teacher.client.patch(`/api/exams/${exam}`, { published: true });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("Check every question before you share the exam. 4 of 4 are still unchecked.");
    expect((await student.client.get(`/api/exams/${exam}`)).status).toBe(404);
  });

  it("lets the lecturer tick, edit, delete and replace questions", async () => {
    expect((await teacher.client.patch(`/api/exams/${exam}/questions/0`, { count, reviewed: true })).status).toBe(200);
    // A page that saw a different number of questions is refused.
    expect((await teacher.client.patch(`/api/exams/${exam}/questions/0`, { count: count + 1, reviewed: true })).status).toBe(409);

    // The only fill-in question the material gives is already in the exam, so there's nothing new to replace it with.
    const none = await teacher.client.post(`/api/exams/${exam}/questions/3/replace`, { count });
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/couldn't write a different question of this type/);

    const del = await teacher.client.req("DELETE", `/api/exams/${exam}/questions/3?count=${count}`);
    expect(del.status).toBe(200);
    expect(del.body.count).toBe(3);
    count = 3;

    const before = await qs();
    const edited = await teacher.client.patch(`/api/exams/${exam}/questions/0`, {
      count,
      question: { ...before[0], prompt: "In which part of the cell does aerobic respiration happen?", topic: "Respiration", marks: 2 },
    });
    expect(edited.status).toBe(200);
    expect(edited.body.warning).toBeUndefined();
    expect(edited.body.question).toMatchObject({ prompt: "In which part of the cell does aerobic respiration happen?", topic: "Respiration", marks: 2, reviewed: true });
    // Changing the type, or a broken answer key, is refused with a plain message.
    expect((await teacher.client.patch(`/api/exams/${exam}/questions/0`, { count, question: { type: "tf", prompt: "x", answer: true } })).body.error).toMatch(/type can't be changed/);
    expect((await teacher.client.patch(`/api/exams/${exam}/questions/0`, { count, question: { ...before[0], answer: 9 } })).status).toBe(400);

    const old = before[2];
    const rep = await teacher.client.post(`/api/exams/${exam}/questions/2/replace`, { count });
    expect(rep.status).toBe(200);
    expect(rep.body.question).toMatchObject({ type: "mcq", concept: old.concept, reviewed: false });
    expect(rep.body.question.prompt).not.toBe(old.prompt);
    const now = await qs();
    expect(now).toHaveLength(3);
    expect(now[2].prompt).toBe(rep.body.question.prompt);

    const still = await teacher.client.patch(`/api/exams/${exam}`, { published: true });
    expect(still.status).toBe(409);
    expect(still.body.error).toMatch(/2 of 3 are still unchecked/);
  });

  it("shares once every question is checked, recording who approved it", async () => {
    const all = await teacher.client.post(`/api/exams/${exam}/check-all`, { count });
    expect(all.body).toEqual({ ok: true, ticked: 2 });
    expect((await teacher.client.patch(`/api/exams/${exam}`, { published: true })).status).toBe(200);
    const [e] = await sql<{ published: boolean; approvedAt: string | null; approvedBy: string | null }[]>`select published, approved_at, approved_by from exams where id = ${exam}`;
    expect(e.published).toBe(true);
    expect(e.approvedAt).toBeTruthy();
    expect(e.approvedBy).toBe(await uid(teacher));
    // While students can see it, nothing unchecked can be put in.
    expect((await teacher.client.post(`/api/exams/${exam}/questions/1/replace`, { count })).status).toBe(409);
    expect((await teacher.client.patch(`/api/exams/${exam}/questions/1`, { count, reviewed: false })).status).toBe(409);
  });

  it("shows students the exam with no answers and no review ticks", async () => {
    const view = await student.client.get(`/api/exams/${exam}`);
    expect(view.status).toBe(200);
    const shown = view.body.exam.questions as Record<string, unknown>[];
    for (const q of shown) {
      for (const k of ["answer", "answers", "accept", "modelAnswer", "keyPoints", "explanation", "reviewed"]) expect(q).not.toHaveProperty(k);
    }
    expect(shown[0]).toMatchObject({ topic: "Respiration", marks: 2 });
    expect(view.body.exam.review).toBeUndefined();
    expect(view.body.exam.approvedBy).toBeUndefined();
    const s = await student.client.post(`/api/exams/${exam}/start`);
    expect(s.status).toBe(200);
    const a = await student.client.get(`/api/attempts/${s.body.attemptId}`);
    for (const q of a.body.attempt.questions) {
      expect(q).not.toHaveProperty("answer");
      expect(q).not.toHaveProperty("reviewed");
    }
    // No mark scheme before handing in.
    const ms = await student.client.get(`/api/exams/${exam}/mark-scheme`);
    expect(ms.status).toBe(403);
    expect(ms.body.code).toBe("not_handed_in");
  });

  it("keeps edits safe once students have started", async () => {
    const now = await qs();
    const fix = await teacher.client.patch(`/api/exams/${exam}/questions/1`, { count, question: { ...now[1], prompt: `${now[1].prompt} (fixed typo)` } });
    expect(fix.status).toBe(200);
    expect(fix.body.warning).toMatch(/keep the marks/);
    const del = await teacher.client.req("DELETE", `/api/exams/${exam}/questions/1?count=${count}`);
    expect(del.status).toBe(409);
    expect(del.body.error).toMatch(/already started this exam/);
    expect((await teacher.client.get(`/api/exams/${exam}`)).body.exam.review.started).toBe(true);
  });

  it("marks with each question's marks and shows the mark scheme after hand-in", async () => {
    const [{ id: attemptId }] = await sql<{ id: string }[]>`select id from attempts where exam_id = ${exam} and user_id = ${await uid(student)}`;
    const qsNow = await qs();
    const answers = Object.fromEntries(qsNow.map((q, i) => [String(i), q.answer]));
    const r = await student.client.post(`/api/attempts/${attemptId}/submit`, { answers });
    expect(r.status).toBe(200);
    const [a] = await sql<{ score: number; maxScore: number }[]>`select score, max_score from attempts where id = ${attemptId}`;
    expect(a).toEqual({ score: 4, maxScore: 4 }); // 2 + 1 + 1
    const ms = await student.client.get(`/api/exams/${exam}/mark-scheme`);
    expect(ms.status).toBe(200);
    expect(ms.body.total).toBe(4);
    expect(ms.body.rows[0]).toMatchObject({ number: 1, marks: 2, topic: "Respiration" });
    expect(ms.body.rows[1].answer).toMatch(/True|False/);
    const t = await teacher.client.get(`/api/exams/${exam}/mark-scheme`);
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ total: 4, manage: true });
    // The lecturer's list has the class average for the tagged topic.
    const view = await teacher.client.get(`/api/exams/${exam}`);
    expect(view.body.topicResults).toEqual([{ topic: "Respiration", percent: 100, answers: 1 }]);
  });

  it("keeps another course's lecturer out (404) and students off the edit routes (403)", async () => {
    for (const [m, path, body] of [
      ["GET", `/api/exams/${exam}`, undefined],
      ["GET", `/api/exams/${exam}/mark-scheme`, undefined],
      ["PATCH", `/api/exams/${exam}/questions/0`, { count, reviewed: true }],
      ["POST", `/api/exams/${exam}/check-all`, { count }],
      ["POST", `/api/exams/${exam}/questions/0/replace`, { count }],
    ] as const) {
      expect((await otherTeacher.client.req(m, path, body)).status, `${m} ${path}`).toBe(404);
    }
    for (const [m, path, body] of [
      ["PATCH", `/api/exams/${exam}/questions/0`, { count, reviewed: true }],
      ["PATCH", `/api/exams/${exam}/questions/0`, { count, question: { type: "mcq", prompt: "x", options: ["a", "b"], answer: 0 } }],
      ["DELETE", `/api/exams/${exam}/questions/0?count=${count}`, undefined],
      ["POST", `/api/exams/${exam}/check-all`, { count }],
      ["POST", `/api/exams/${exam}/questions/0/replace`, { count }],
      ["PATCH", `/api/exams/${exam}`, { published: false }],
    ] as const) {
      expect((await student.client.req(m, path, body)).status, `${m} ${path}`).toBe(403);
    }
  });
});

const MOCK_HIDDEN = "Got this wrong in a mock exam. The details show when the exam time is up.";

describe("timed mock mode", () => {
  let mock = "";
  let attempt = "";
  /** The classmate's remembered mistakes in the course (they have only taken the mock there). */
  const mockMistakes = async () => {
    const mem = (await classmate.client.get("/api/memory")).body as { spaces: { id: string; concepts: { mistake: string | null }[] }[] };
    return (mem.spaces.find((x) => x.id === course)?.concepts ?? []).flatMap((c) => (c.mistake ? [c.mistake] : []));
  };

  it("needs a time limit and keeps the tutor off", async () => {
    const bad = await teacher.client.post(`/api/spaces/${course}/exams`, { title: "Mock", sourceDocumentIds: [doc], settings: { count: 3, types: ["mcq", "tf"], mock: true } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("A mock exam needs a time limit.");
    const made = await teacher.client.post(`/api/spaces/${course}/exams`, {
      title: "Mock exam",
      sourceDocumentIds: [doc],
      settings: { count: 3, types: ["mcq", "tf"], timeLimitMinutes: 10, mock: true, helpLevel: "open" },
    });
    expect(made.status).toBe(200);
    mock = made.body.id;
    const body = await readyExam(mock);
    expect(body.exam).toMatchObject({ mock: true, helpLevel: "off" });
    expect((await teacher.client.patch(`/api/exams/${mock}`, { helpLevel: "open" })).status).toBe(400);
    expect((await teacher.client.post(`/api/exams/${mock}/check-all`, { count: body.exam.questions.length })).status).toBe(200);
    expect((await teacher.client.patch(`/api/exams/${mock}`, { published: true })).status).toBe(200);
    const s = await classmate.client.post(`/api/exams/${mock}/start`);
    attempt = s.body.attemptId;
    const a = await classmate.client.get(`/api/attempts/${attempt}`);
    expect(a.body.attempt.helpLevel).toBe("off");
    expect((await classmate.client.get(`/api/exams/${mock}`)).body.exam.mock).toBe(true);
  });

  it("hides answers, feedback and the mark scheme until the time is up", async () => {
    expect((await classmate.client.post(`/api/attempts/${attempt}/submit`, { answers: { "0": 0 } })).status).toBe(200);
    const ms = await classmate.client.get(`/api/exams/${mock}/mark-scheme`);
    expect(ms.status).toBe(403);
    expect(ms.body.code).toBe("mock_feedback_later");
    const a = await classmate.client.get(`/api/attempts/${attempt}`);
    expect(a.body.attempt.results).toMatchObject({ feedbackHidden: true, results: [] });
    expect(a.body.attempt.results.feedbackAt).toBeTruthy();
    expect(typeof a.body.attempt.score).toBe("number");
    for (const q of a.body.attempt.questions) expect(q).not.toHaveProperty("answer");
    // Memory and the tutor's recap keep the wrong answers, but name no answer until the time is up.
    expect(await mockMistakes()).toContain(MOCK_HIDDEN);
    expect((await mockMistakes()).every((m) => m === MOCK_HIDDEN)).toBe(true);
    const [ev] = await sql<{ n: number }[]>`select count(*)::int as n from learner_events where source_id = ${attempt} and detail->>'mistake' is not null and detail->>'mistake' <> ${MOCK_HIDDEN}`;
    expect(ev.n).toBe(0);
    const recap = (await classmate.client.get(`/api/spaces/${course}/recap`)).body;
    expect(recap.mistake?.text).toBe(MOCK_HIDDEN);

    // Ten minutes later the attempt's time is over: everything opens.
    await sql`update attempts set started_at = now() - interval '11 minutes' where id = ${attempt}`;
    // The real mistakes appear in memory and the recap, even before the attempt page is opened again.
    const opened = await mockMistakes();
    expect(opened).not.toContain(MOCK_HIDDEN);
    expect(opened.some((m) => /instead of|the answer is|when it is/.test(m))).toBe(true);
    expect((await classmate.client.get(`/api/spaces/${course}/recap`)).body.mistake.text).not.toBe(MOCK_HIDDEN);
    expect((await classmate.client.get(`/api/exams/${mock}/mark-scheme`)).status).toBe(200);
    const later = await classmate.client.get(`/api/attempts/${attempt}`);
    expect(later.body.attempt.results.feedbackHidden).toBeUndefined();
    expect(later.body.attempt.results.results.length).toBeGreaterThan(0);
    expect(later.body.attempt.questions[0]).toHaveProperty("answer");
    expect(later.body.attempt.questions[0]).not.toHaveProperty("reviewed");
  });

  it("closes the answers again while a second attempt is being taken, and waits for its time before a third", async () => {
    const again = await classmate.client.post(`/api/exams/${mock}/start`);
    expect(again.status).toBe(200);
    const second = again.body.attemptId as string;
    expect(second).not.toBe(attempt);
    // While it runs: no mark scheme, the first attempt's feedback is hidden, and memory names no answer.
    const ms = await classmate.client.get(`/api/exams/${mock}/mark-scheme`);
    expect(ms.status).toBe(403);
    expect(ms.body.code).toBe("mock_feedback_later");
    const first = await classmate.client.get(`/api/attempts/${attempt}`);
    expect(first.body.attempt.results).toMatchObject({ feedbackHidden: true, results: [] });
    for (const q of first.body.attempt.questions) expect(q).not.toHaveProperty("answer");
    expect((await mockMistakes()).every((m) => m === MOCK_HIDDEN)).toBe(true);
    expect((await classmate.client.get(`/api/spaces/${course}/recap`)).body.mistake.text).toBe(MOCK_HIDDEN);

    // Handed in early: a third attempt waits until the second one's time is up.
    expect((await classmate.client.post(`/api/attempts/${second}/submit`, { answers: {} })).status).toBe(200);
    const third = await classmate.client.post(`/api/exams/${mock}/start`);
    expect(third.status).toBe(409);
    expect(third.body.code).toBe("mock_retry_later");
    expect(third.body.retryAt).toBeTruthy();
    expect((await classmate.client.get(`/api/attempts/${second}`)).body.attempt.results.feedbackHidden).toBe(true);
    await sql`update attempts set started_at = now() - interval '11 minutes' where id = ${second}`;
    expect((await classmate.client.get(`/api/attempts/${second}`)).body.attempt.results.feedbackHidden).toBeUndefined();
    expect((await mockMistakes()).some((m) => m !== MOCK_HIDDEN)).toBe(true);
    expect((await classmate.client.post(`/api/exams/${mock}/start`)).status).toBe(200);
  });
});

describe("replacing and deleting questions", () => {
  let oldQuiz = "";
  it("leaves a new question unchecked on a class exam made before checking existed", async () => {
    const made = await teacher.client.post(`/api/spaces/${course}/exams`, { title: "Old quiz", sourceDocumentIds: [doc], settings: { count: 3, types: ["mcq", "tf"] } });
    expect(made.status).toBe(200);
    const id = made.body.id as string;
    oldQuiz = id;
    const body = await readyExam(id);
    // Make it look like an exam from before checking: no review setting and no ticks.
    await sql`update exams set settings = settings - 'review',
      questions = (select jsonb_agg(q - 'reviewed' order by n) from jsonb_array_elements(questions) with ordinality as t(q, n)) where id = ${id}`;
    const n = (body.exam.questions as unknown[]).length;
    const tfAt = (body.exam.questions as { type: string }[]).findIndex((q) => q.type === "tf"); // the material has one more true/false question
    const rep = await teacher.client.post(`/api/exams/${id}/questions/${tfAt}/replace`, { count: n });
    expect(rep.status).toBe(200);
    expect(rep.body.question.reviewed).toBe(false);
    const [row] = await sql<{ questions: { reviewed?: boolean }[] }[]>`select questions from exams where id = ${id}`;
    expect(row.questions[tfAt].reviewed).toBe(false);
    expect(row.questions.filter((q) => q.reviewed === false)).toHaveLength(1);
    expect((await teacher.client.patch(`/api/exams/${id}`, { published: true })).status).toBe(409);
  });

  it("refuses to delete or replace questions once the lecturer has tried the exam themselves", async () => {
    const id = oldQuiz;
    const n = ((await teacher.client.get(`/api/exams/${id}`)).body.exam.questions as unknown[]).length;
    expect((await teacher.client.post(`/api/exams/${id}/start`)).status).toBe(200);
    const del = await teacher.client.req("DELETE", `/api/exams/${id}/questions/0?count=${n}`);
    expect(del.status).toBe(409);
    expect(del.body.error).toMatch(/You have already taken this exam/);
    const rep = await teacher.client.post(`/api/exams/${id}/questions/0/replace`, { count: n });
    expect(rep.status).toBe(409);
    expect(rep.body.error).toMatch(/You have already taken this exam/);
  });
});
