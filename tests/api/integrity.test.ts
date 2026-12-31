// Test integrity end to end: a lecturer's help level, the tutor switched off during a test, the server's clock,
// and written answers of an under-16 student without consent held for the teacher with no AI call.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, sql } from "./helpers";

process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";
const integrity = () => import("../../src/lib/integrity");

afterAll(async () => {
  await sql.end();
  const { db } = await import("../../src/lib/db");
  await db().end();
});

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, student: Person, kid: Person;
let course = "", exam = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

const QUESTIONS = [
  { type: "mcq", prompt: "Which pigment makes leaves green?", options: ["Haemoglobin", "Chlorophyll", "Keratin"], answer: 1, explanation: "Chlorophyll.", concept: "Pigments", pages: [1], difficulty: "easy" },
  {
    type: "free",
    prompt: "Explain why leaves look green.",
    marks: 4,
    modelAnswer: "Chlorophyll absorbs red and blue light and reflects green light.",
    keyPoints: ["chlorophyll absorbs red and blue light", "green light is reflected"],
    explanation: "Reflection.",
    concept: "Light",
    pages: [1],
    difficulty: "medium",
  },
];

async function waitFor<T>(fn: () => Promise<T | undefined>, what: string): Promise<T> {
  for (let i = 0; i < 120; i++) {
    const v = await fn();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${what}`);
}

beforeAll(async () => {
  await sql`delete from rate_limits`;
  const school = await newInstitution("school", "Integrity School");
  teacher = await addPerson(school.owner, "teacher");
  student = await addPerson(school.owner, "student", { birthYear: 2000 });
  kid = await addPerson(school.owner, "student", { birthYear: new Date().getFullYear() - 13 });
  course = (await school.owner.post("/api/institution/courses", { name: "S4 Biology", courseCode: "BIO4", teacherIds: [await uid(teacher)] })).body.id;
  expect(course).toBeTruthy();
  expect((await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(student), await uid(kid)] })).status).toBe(200);
  const doc = await teacher.client.post(`/api/spaces/${course}/documents`, {
    kind: "text",
    title: "Leaves and light",
    text: "Chlorophyll is the green pigment in leaves. It absorbs red and blue light and reflects green light. ".repeat(8),
  });
  expect(doc.status).toBe(200);
  await waitFor(async () => ((await teacher.client.get(`/api/documents/${doc.body.id}`)).body?.document?.status === "ready" ? true : undefined), "document");

  const made = await teacher.client.post(`/api/spaces/${course}/exams`, {
    title: "Term test",
    sourceDocumentIds: [doc.body.id],
    settings: { count: 3, types: ["mcq", "free"], timeLimitMinutes: 5, helpLevel: "off" },
  });
  expect(made.status).toBe(200);
  exam = made.body.id;
  // Let question writing finish, then put in known questions so the test controls the answers.
  await waitFor(async () => {
    const [e] = await sql<{ status: string }[]>`select status from exams where id = ${exam}`;
    return e.status === "ready" || e.status === "failed" ? true : undefined;
  }, "exam questions");
  await sql`update exams set status = 'ready', error = null, questions = ${sql.json(QUESTIONS as never)} where id = ${exam}`;
});

describe("help levels", () => {
  it("stores the lecturer's level, keeps the exam a draft, and shows it to lecturer and student", async () => {
    const [e] = await sql<{ settings: { helpLevel?: string }; published: boolean }[]>`select settings, published from exams where id = ${exam}`;
    expect(e.settings.helpLevel).toBe("off");
    expect(e.published).toBe(false);
    expect((await teacher.client.patch(`/api/exams/${exam}`, { published: true })).status).toBe(200);
    const t = await teacher.client.get(`/api/exams/${exam}`);
    // The course sets no default, so an exam without its own level would be open.
    expect(t.body.exam).toMatchObject({ helpLevel: "off", courseHelpLevel: "open", helpLevelSet: true });
    expect(t.body.classAttempts).toEqual([]);
    expect((await student.client.get(`/api/exams/${exam}`)).body.exam.helpLevel).toBe("off");
    expect((await student.client.get(`/api/exams/${exam}`)).body.classAttempts).toBeUndefined();
  });

  it("only lets the lecturer change the level", async () => {
    expect((await student.client.patch(`/api/exams/${exam}`, { helpLevel: "open" })).status).toBe(403);
    expect((await teacher.client.patch(`/api/exams/${exam}`, { helpLevel: "loud" })).status).toBe(400);
  });

  it("stores 'hints' on a new lecturer exam when they pick nothing and the course has no default", async () => {
    const [d] = await sql<{ id: string }[]>`select id from documents where space_id = ${course} limit 1`;
    const made = await teacher.client.post(`/api/spaces/${course}/exams`, { title: "Quiz with no level picked", sourceDocumentIds: [d.id], settings: { count: 3, types: ["mcq"] } });
    expect(made.status).toBe(200);
    const [e] = await sql<{ settings: { helpLevel?: string } }[]>`select settings from exams where id = ${made.body.id}`;
    expect(e.settings.helpLevel).toBe("hints");
  });

  it("keeps the tutor open for a student's own practice exam, whatever they send", async () => {
    const [d] = await sql<{ id: string }[]>`select id from documents where space_id = ${course} limit 1`;
    const own = await student.client.post(`/api/spaces/${course}/exams`, { title: "My practice", sourceDocumentIds: [d.id], settings: { count: 3, types: ["mcq"], helpLevel: "off" } });
    expect(own.status).toBe(200);
    const [e] = await sql<{ settings: { helpLevel?: string } }[]>`select settings from exams where id = ${own.body.id}`;
    expect(e.settings.helpLevel).toBe("open");
  });
});

describe("during the test", () => {
  let attempt = "";

  it("switches the tutor off for the student, and only for them, until they hand in", async () => {
    const { assertTutorAllowed, tutorMode, activeTestFor } = await integrity();
    const sid = await uid(student);
    expect(await assertTutorAllowed({ id: sid }, course)).toBe("normal");
    const s = await student.client.post(`/api/exams/${exam}/start`);
    expect(s.status).toBe(200);
    attempt = s.body.attemptId;
    expect((await activeTestFor(sid, course))?.attemptId).toBe(attempt);
    const err = await assertTutorAllowed({ id: sid }, course).catch((e) => e);
    expect(err.status).toBe(403);
    expect(err.message).toBe("The tutor is switched off while your test is open. You can ask again after you hand it in.");
    // Another student who hasn't started is not affected.
    expect(await assertTutorAllowed({ id: await uid(kid) }, course)).toBe("normal");

    // The lecturer turns it to hints only: it applies at once.
    expect((await teacher.client.patch(`/api/exams/${exam}`, { helpLevel: "hints" })).status).toBe(200);
    expect(await tutorMode({ id: sid }, course)).toBe("hints");
    expect(await assertTutorAllowed({ id: sid }, course)).toBe("hints");
    // Back to the course default (none set, so open), then off again for the rest of the test.
    expect((await teacher.client.patch(`/api/exams/${exam}`, { helpLevel: null })).status).toBe(200);
    expect((await teacher.client.get(`/api/exams/${exam}`)).body.exam).toMatchObject({ helpLevel: "open", helpLevelSet: false });
    expect(await assertTutorAllowed({ id: sid }, course)).toBe("normal");
    expect((await teacher.client.patch(`/api/exams/${exam}`, { helpLevel: "off" })).status).toBe(200);

    const page = await student.client.get(`/api/attempts/${attempt}`);
    expect(page.body.attempt).toMatchObject({ helpLevel: "off", timeUp: false });
    expect(page.body.attempt.deadline).toBeTruthy();
  });

  it("doesn't let the student make a practice exam on the side while the tutor is off", async () => {
    const [d] = await sql<{ id: string }[]>`select id from documents where space_id = ${course} limit 1`;
    const r = await student.client.post(`/api/spaces/${course}/exams`, { title: "Sneaky", sourceDocumentIds: [d.id], settings: { count: 3, types: ["mcq"] } });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("study_tools_during_test");
    expect(r.body.error).toBe("Study tools wait until you hand in your test.");
  });

  it("keeps the tutor off in the student's personal library and in their other courses", async () => {
    const { assertTutorAllowed } = await integrity();
    const sid = await uid(student);
    const lib = await student.client.post("/api/spaces", { kind: "personal", name: "My notes" });
    expect(lib.status).toBe(200);
    const err = await assertTutorAllowed({ id: sid }, lib.body.id).catch((e) => e);
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/switched off while your test is open/);
    // Study tools in the library wait too (checked before the request is read, so an empty body is enough).
    for (const path of [`/api/spaces/${lib.body.id}/exams`, `/api/spaces/${lib.body.id}/practice`, `/api/spaces/${lib.body.id}/mistake-fix`]) {
      const r = await student.client.post(path, {});
      expect(r.status, path).toBe(403);
      expect(r.body.code, path).toBe("study_tools_during_test");
    }
    // Another course, where no test is open.
    const school = await sql<{ institutionId: string }[]>`select institution_id from spaces where id = ${course}`;
    const [other] = await sql<{ id: string }[]>`insert into spaces (institution_id, kind, name, owner_id) values (${school[0].institutionId}, 'class', 'S4 Chemistry', ${await uid(teacher)}) returning id`;
    await sql`insert into space_members (space_id, user_id, role) values (${other.id}, ${sid}, 'student')`;
    expect((await assertTutorAllowed({ id: sid }, other.id).catch((e) => e)).status).toBe(403);
    const r = await student.client.post(`/api/spaces/${other.id}/practice`, {});
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("study_tools_during_test");
    // Someone with no test open is not affected.
    expect(await assertTutorAllowed({ id: await uid(kid) }, other.id)).toBe("normal");
  });

  it("in hints mode keeps chat on hints but makes study tools wait", async () => {
    const { assertTutorAllowed, assertStudyToolsAllowed } = await integrity();
    const sid = await uid(student);
    expect((await teacher.client.patch(`/api/exams/${exam}`, { helpLevel: "hints" })).status).toBe(200);
    expect(await assertTutorAllowed({ id: sid }, course)).toBe("hints");
    expect((await assertStudyToolsAllowed({ id: sid }, course).catch((e) => e)).status).toBe(403);
    const [d] = await sql<{ id: string }[]>`select id from documents where space_id = ${course} limit 1`;
    for (const path of [`/api/spaces/${course}/practice`, `/api/spaces/${course}/mistake-fix`, `/api/spaces/${course}/mistake-fix/grade`, `/api/documents/${d.id}/study-sets`]) {
      const r = await student.client.post(path, { kind: "summary" });
      expect(r.status, path).toBe(403);
      expect(r.body.code, path).toBe("study_tools_during_test");
      expect(r.body.error, path).toBe("Study tools wait until you hand in your test.");
    }
    // The lecturer is not in a test, so their study tools still work (a bad body gives 400, not 403).
    expect((await teacher.client.post(`/api/spaces/${course}/practice`, {})).status).toBe(400);
    expect((await teacher.client.patch(`/api/exams/${exam}`, { helpLevel: "off" })).status).toBe(200);
  });

  it("saves answers in time and refuses them after the time plus 30 seconds", async () => {
    expect((await student.client.patch(`/api/attempts/${attempt}`, { answers: { "0": 1 } })).body).toEqual({ ok: true });
    // Move the start back so the 5 minutes are over (plus more than the grace period).
    await sql`update attempts set started_at = now() - interval '6 minutes' where id = ${attempt}`;
    const late = await student.client.patch(`/api/attempts/${attempt}`, { answers: { "0": 0, "1": "changed after time" } });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("time_up");
    expect(late.body.error).toMatch(/Time is up/);
    const page = await student.client.get(`/api/attempts/${attempt}`);
    expect(page.body.attempt.timeUp).toBe(true);
    // Over time, it no longer counts as a test in progress.
    const { assertTutorAllowed } = await integrity();
    expect(await assertTutorAllowed({ id: await uid(student) }, course)).toBe("normal");
  });

  it("hands in a late test with the answers saved before the end, marked late", async () => {
    const r = await student.client.post(`/api/attempts/${attempt}/submit`, { answers: { "0": 0, "1": "sent after time" } });
    expect(r.status).toBe(200);
    expect(r.body.late).toBe(true);
    const [a] = await sql<{ answers: Record<string, unknown>; results: { late: boolean; helpLevel: string }; score: number }[]>`
      select answers, results, score from attempts where id = ${attempt}`;
    expect(a.answers).toEqual({ "0": 1 });
    expect(a.results.late).toBe(true);
    expect(a.results.helpLevel).toBe("off");
    expect(a.score).toBeGreaterThanOrEqual(1);
    const list = (await teacher.client.get(`/api/exams/${exam}`)).body.classAttempts;
    expect(list.find((x: { id: string }) => x.id === attempt)).toMatchObject({ late: true, helpLevel: "off" });
  });

  it("marks an on-time hand-in as on time", async () => {
    const s = await student.client.post(`/api/exams/${exam}/start`);
    const r = await student.client.post(`/api/attempts/${s.body.attemptId}/submit`, { answers: { "0": 1, "1": "" } });
    expect(r.body.late).toBe(false);
    expect((await student.client.patch(`/api/attempts/${s.body.attemptId}`, { answers: {} })).body).toEqual({ ok: false, submitted: true });
  });
});

describe("exams made before help levels", () => {
  it("keeps the tutor open for an old exam with no level, unless the course sets a default", async () => {
    const { assertTutorAllowed, assertStudyToolsAllowed } = await integrity();
    const sid = await uid(student);
    const [old] = await sql<{ id: string }[]>`
      insert into exams (space_id, title, settings, source_document_ids, reference_document_ids, published, created_by, status, questions)
      values (${course}, 'Old quiz', ${sql.json({ count: 2, types: ["mcq"], timeLimitMinutes: 10 } as never)}, '[]'::jsonb, '[]'::jsonb, true, ${await uid(teacher)}, 'ready', ${sql.json(QUESTIONS as never)})
      returning id`;
    const s = await student.client.post(`/api/exams/${old.id}/start`);
    expect(s.status).toBe(200);
    expect((await student.client.get(`/api/attempts/${s.body.attemptId}`)).body.attempt.helpLevel).toBe("open");
    expect(await assertTutorAllowed({ id: sid }, course)).toBe("normal");
    await expect(assertStudyToolsAllowed({ id: sid }, course)).resolves.toBeUndefined();

    // A course default, once set, applies to it.
    expect((await teacher.client.patch(`/api/spaces/${course}`, { helpLevel: "off" })).status).toBe(200);
    expect((await assertTutorAllowed({ id: sid }, course).catch((e) => e)).status).toBe(403);
    await sql`update spaces set settings = settings - 'helpLevel' where id = ${course}`;
    expect(await assertTutorAllowed({ id: sid }, course)).toBe("normal");
    expect((await student.client.post(`/api/attempts/${s.body.attemptId}/submit`, { answers: { "0": 1, "1": "" } })).status).toBe(200);
  });
});

describe("consent", () => {
  it("holds an under-16 student's written answer for the teacher, with no AI call, and the teacher marks it", async () => {
    const kidId = await uid(kid);
    const [k] = await sql<{ needsGuardianConsent: boolean; guardianConsentAt: string | null }[]>`select needs_guardian_consent, guardian_consent_at from users where id = ${kidId}`;
    expect(k).toMatchObject({ needsGuardianConsent: true, guardianConsentAt: null });
    const s = await kid.client.post(`/api/exams/${exam}/start`);
    expect(s.status).toBe(200);
    const before = await sql`select 1 from ai_usage where user_id = ${kidId}`;
    const r = await kid.client.post(`/api/attempts/${s.body.attemptId}/submit`, { answers: { "0": 1, "1": "Chlorophyll absorbs red and blue light and green light is reflected." } });
    expect(r.status).toBe(200);
    expect(r.body.pendingCount).toBe(1);
    const [a] = await sql<{ results: { results: { pending?: boolean; score: number; feedback: string }[]; pendingCount: number }; score: number; maxScore: number }[]>`
      select results, score, max_score from attempts where id = ${s.body.attemptId}`;
    expect(a.results.results[1]).toMatchObject({ pending: true, score: 0, feedback: "Waiting for your teacher to mark this answer." });
    expect(a.results.results[0].score).toBe(1); // the multiple-choice answer is still marked by Algojua's own checker
    expect(a.score).toBe(1);
    expect(a.maxScore).toBe(5);
    expect((await sql`select 1 from ai_usage where user_id = ${kidId}`).length).toBe(before.length);

    // The kid can't mark their own answer; the lecturer can.
    expect((await kid.client.post(`/api/attempts/${s.body.attemptId}/mark`, { marks: [{ index: 1, score: 4 }] })).status).toBe(403);
    const sheet = await teacher.client.get(`/api/attempts/${s.body.attemptId}/mark`);
    expect(sheet.body.answers).toHaveLength(1);
    expect(sheet.body.answers[0]).toMatchObject({ index: 1, pending: true });
    expect((await teacher.client.post(`/api/attempts/${s.body.attemptId}/mark`, { marks: [{ index: 0, score: 1 }] })).status).toBe(400);
    const marked = await teacher.client.post(`/api/attempts/${s.body.attemptId}/mark`, { marks: [{ index: 1, score: 3.5, feedback: "Good, name both colours absorbed." }] });
    expect(marked.body).toMatchObject({ ok: true, score: 4.5, maxScore: 5, pendingCount: 0 });
    const shown = await kid.client.get(`/api/attempts/${s.body.attemptId}`);
    expect(shown.body.attempt.results.results[1]).toMatchObject({ pending: false, score: 3.5, feedback: "Good, name both colours absorbed." });
  });

  it("does not let a student see another student's written answers", async () => {
    const other = new Client();
    expect((await other.get(`/api/attempts/00000000-0000-0000-0000-000000000000/mark`)).status).toBe(401);
    const [a] = await sql<{ id: string }[]>`select id from attempts where user_id = ${await uid(kid)} limit 1`;
    expect((await student.client.get(`/api/attempts/${a.id}/mark`)).status).toBe(403);
  });
});
