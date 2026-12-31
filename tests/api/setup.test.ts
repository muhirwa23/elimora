/* eslint-disable @typescript-eslint/no-explicit-any */
// Course set-up through the API: a lecturer's upload is got ready for students (lesson, quiz, flashcards) once it is
// read, the readiness checklist shows it, and how long it took is recorded. The dev server may have no model of its
// own, so the school is given the scripted demo model (tests/e2e/demo-llm.mjs on port 4020).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, student: Person;
let course = "";
const KINDS = ["flashcards", "quiz", "whiteboard"];
const NOTES = "Photosynthesis turns light, water and carbon dioxide into glucose and oxygen inside chloroplasts. ".repeat(12);
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function upload(c: Client, spaceId: string, title: string, prepare: boolean) {
  const r = await c.post(`/api/spaces/${spaceId}/documents`, { kind: "text", title, text: NOTES, prepare });
  expect(r.status).toBe(200);
  return r.body as { id: string; prepare: boolean };
}

async function waitRead(c: Client, docId: string, stepMs = 300) {
  for (let i = 0; i < 300; i++) {
    const s = (await c.get(`/api/documents/${docId}`)).body?.document?.status;
    if (s === "ready" || s === "failed") return s;
    await sleep(stepMs);
  }
  throw new Error("document never read");
}

async function readiness(docId: string, until: (m: any) => boolean, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  let last: any = null;
  while (Date.now() < end) {
    last = (await teacher.client.get(`/api/spaces/${course}/readiness`)).body;
    const m = last?.materials?.items?.find((x: { id: string }) => x.id === docId);
    if (m && until(m)) return { body: last, material: m };
    await sleep(500);
  }
  throw new Error(`readiness never reached the state: ${JSON.stringify(last?.materials?.items?.find((x: { id: string }) => x.id === docId))}`);
}

const setsOf = (docId: string) =>
  sql<{ kind: string; status: string; createdBy: string; approved: boolean; model: string | null; readyAt: Date | null }[]>`
    select kind, status, created_by, approved_at is not null as approved, model, ready_at from study_sets where document_id = ${docId} order by kind`;

beforeAll(async () => {
  const A = await newInstitution("university", "Setup University");
  const saved = await A.owner.req("PUT", "/api/admin/provider", {
    name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "demo" }], defaultModel: "demo", embeddingModel: "demo-embed",
  });
  expect(saved.status).toBe(200);
  teacher = await addPerson(A.owner, "teacher");
  student = await addPerson(A.owner, "student");
  const r = await A.owner.post("/api/institution/courses", { name: "Biology", courseCode: "BIO1", teacherIds: [await uid(teacher)] });
  course = r.body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(student)] });
  await teacher.client.post(`/api/spaces/${course}/code`, {});
});

afterAll(async () => {
  await sql.end();
});

describe("getting a lecturer's upload ready for students", { timeout: 180_000 }, () => {
  it("makes the lesson, quiz and flashcards once it is read, in the lecturer's name, and times it", async () => {
    const started = Date.now();
    const doc = await upload(teacher.client, course, "Photosynthesis", true);
    expect(doc.prepare).toBe(true);
    const { body, material } = await readiness(doc.id, (m) => m.ready);
    const took = Date.now() - started;
    console.info(`[setup] upload to lesson+quiz+flashcards ready with the demo model: ${took} ms (server-timed ${material.timeToReadyMs} ms)`);
    expect(KINDS.every((k) => material.sets[k].state === "ready" && material.sets[k].approved)).toBe(true);

    const sets = await setsOf(doc.id);
    expect(sets.map((s) => s.kind)).toEqual(KINDS);
    const t = await uid(teacher);
    for (const s of sets) expect(s).toMatchObject({ status: "ready", createdBy: t, approved: true, model: "demo" });
    expect(sets.every((s) => s.readyAt instanceof Date)).toBe(true);

    const [d] = await sql<{ readyAt: Date | null; prepareOnUpload: boolean }[]>`select ready_at, prepare_on_upload from documents where id = ${doc.id}`;
    expect(d.prepareOnUpload).toBe(true);
    expect(d.readyAt).toBeInstanceOf(Date);
    const jobs = await sql<{ kind: string; status: string; finishedAt: Date | null }[]>`
      select kind, status, finished_at from jobs where payload->>'documentId' = ${doc.id}
        or payload->>'setId' in (select id::text from study_sets where document_id = ${doc.id})`;
    expect(jobs.length).toBe(4);
    for (const j of jobs) expect(j.status === "done" && j.finishedAt instanceof Date).toBe(true);

    expect(material.timeToReadyMs).toBeGreaterThan(0);
    expect(material.timeToReadyMs).toBeLessThanOrEqual(took + 5_000);
    expect(body.timing.latestMs).toBe(material.timeToReadyMs);
    expect(body.timing.medianMs).toBe(material.timeToReadyMs);
    expect(body.timing.targetMs).toBe(15 * 60_000);
  });

  it("shows the rest of the checklist: exam not made, the student who joined, the join code", async () => {
    const r = await teacher.client.get(`/api/spaces/${course}/readiness`);
    expect(r.status).toBe(200);
    expect(r.body.exam).toEqual({ made: 0, shared: 0 });
    expect(r.body.students.joined).toBe(1);
    expect(r.body.students.joinCode).toMatch(/\S{4,}/);
    expect(r.body.materials).toMatchObject({ count: 1, read: 1, reading: 0, failed: 0 });
    expect(r.body.prepared).toEqual({ ready: 1, making: 0, total: 1 });
    expect(r.body.busy).toBe(false);
  });

  it("is for the course's lecturers only", async () => {
    expect((await student.client.get(`/api/spaces/${course}/readiness`)).status).toBe(403);
    const doc = (await sql<{ id: string }[]>`select id from documents where space_id = ${course} limit 1`)[0].id;
    expect((await student.client.post(`/api/spaces/${course}/readiness/prepare`, { documentId: doc })).status).toBe(403);
  });

  it("doesn't prepare when the lecturer unticks the box, and Prepare now does it later", async () => {
    const doc = await upload(teacher.client, course, "Respiration", false);
    expect(doc.prepare).toBe(false);
    expect(await waitRead(teacher.client, doc.id)).toBe("ready");
    await sleep(1500);
    expect(await setsOf(doc.id)).toEqual([]);
    const before = await readiness(doc.id, () => true);
    expect(KINDS.map((k) => before.material.sets[k].state)).toEqual(["none", "none", "none"]);
    expect(before.material.timeToReadyMs).toBeNull();

    const p = await teacher.client.post(`/api/spaces/${course}/readiness/prepare`, { documentId: doc.id });
    expect(p.status).toBe(200);
    expect([...p.body.queued].sort()).toEqual(KINDS);
    const { material } = await readiness(doc.id, (m) => m.ready);
    // Not got ready at upload, so not counted in the course's time to ready.
    expect(material.timeToReadyMs).toBeNull();
    const again = await teacher.client.post(`/api/spaces/${course}/readiness/prepare`, { documentId: doc.id });
    expect(again.body.queued).toEqual([]);
    expect((await setsOf(doc.id)).length).toBe(3);
  });

  it("makes no duplicate when a student opens the quiz while the material is being got ready", async () => {
    const doc = await upload(teacher.client, course, "Plant cells", true);
    expect(await waitRead(student.client, doc.id, 100)).toBe("ready");
    const click = await student.client.post(`/api/documents/${doc.id}/study-sets`, { kind: "quiz" });
    expect(click.status).toBe(200);
    await readiness(doc.id, (m) => m.ready);
    const sets = await setsOf(doc.id);
    expect(sets.map((s) => s.kind)).toEqual(KINDS);
    const [quiz] = await sql<{ id: string }[]>`select id from study_sets where document_id = ${doc.id} and kind = 'quiz'`;
    expect(click.body.id).toBe(quiz.id);
    expect(sets.every((s) => s.approved)).toBe(true);
  });

  it("reuses and approves a quiz a student made before the lecturer pressed Prepare now", async () => {
    const doc = await upload(teacher.client, course, "Leaves", false);
    expect(await waitRead(teacher.client, doc.id)).toBe("ready");
    const click = await student.client.post(`/api/documents/${doc.id}/study-sets`, { kind: "quiz" });
    expect(click.body.existing).toBe(false);
    const p = await teacher.client.post(`/api/spaces/${course}/readiness/prepare`, { documentId: doc.id });
    expect([...p.body.queued].sort()).toEqual(["flashcards", "whiteboard"]);
    await readiness(doc.id, (m) => m.ready);
    const quizzes = await sql<{ id: string; approved: boolean; createdBy: string }[]>`
      select id, approved_at is not null as approved, created_by from study_sets where document_id = ${doc.id} and kind = 'quiz'`;
    expect(quizzes).toEqual([{ id: click.body.id, approved: true, createdBy: await uid(student) }]);
  });

  it("never prepares a student's upload to their own library", async () => {
    const own = new Client();
    await registerVerified(own, { mode: "personal" });
    const space = (await own.get("/api/spaces")).body.spaces.find((s: { kind: string }) => s.kind === "personal")?.id
      ?? (await own.post("/api/spaces", { name: "My library", kind: "personal" })).body.id;
    const doc = await upload(own, space, "My notes", true);
    expect(doc.prepare).toBe(false);
    expect(await waitRead(own, doc.id)).toBe("ready");
    await sleep(1500);
    expect(await setsOf(doc.id)).toEqual([]);
    const [d] = await sql<{ prepareBy: string | null; readyAt: Date | null }[]>`select prepare_by, ready_at from documents where id = ${doc.id}`;
    expect(d.prepareBy).toBeNull();
    expect(d.readyAt).toBeInstanceOf(Date);
    expect((await own.get(`/api/spaces/${space}/readiness`)).status).toBe(400);
  });

  it("shows a set making for over 10 minutes as stuck, stops polling for it, and Prepare now makes it again", async () => {
    const doc = await upload(teacher.client, course, "Stuck notes", false);
    expect(await waitRead(teacher.client, doc.id)).toBe("ready");
    const t = await uid(teacher);
    for (const kind of ["whiteboard", "quiz"]) {
      await sql`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by, ready_at)
        values (${course}, ${doc.id}, ${kind}, ${kind}, 'ready', '{}'::jsonb, ${t}, now(), ${t}, now())`;
    }
    const [stuck] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, created_by, approved_at, approved_by, updated_at)
      values (${course}, ${doc.id}, 'flashcards', 'Flashcards', 'running', ${t}, now(), ${t}, now() - interval '25 minutes') returning id`;
    await sql`insert into jobs (kind, payload, status, locked_at, attempts) values ('study_set', ${sql.json({ setId: stuck.id })}, 'running', now(), 1)`;

    const { material } = await readiness(doc.id, (m) => m.sets.flashcards.state !== "making", 5000);
    expect(material.sets.flashcards).toMatchObject({ state: "stuck" });
    expect(material.sets.flashcards.error).toMatch(/Prepare now/);
    expect(material.ready).toBe(false);

    const p = await teacher.client.post(`/api/spaces/${course}/readiness/prepare`, { documentId: doc.id });
    expect(p.status).toBe(200);
    expect(p.body.queued).toEqual(["flashcards"]);
    const [old] = await sql<{ status: string; error: string }[]>`select status, error from study_sets where id = ${stuck.id}`;
    expect(old.status).toBe("failed");
    const jobs = await sql<{ status: string }[]>`select status from jobs where kind = 'study_set' and payload->>'setId' = ${stuck.id}`;
    expect(jobs.map((j) => j.status)).toEqual(["failed"]);
    await readiness(doc.id, (m) => m.ready);
  });

  it("a set making for under 10 minutes is still being made", async () => {
    const doc = await upload(teacher.client, course, "Busy notes", false);
    expect(await waitRead(teacher.client, doc.id)).toBe("ready");
    const t = await uid(teacher);
    const [set] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, created_by, approved_at, approved_by, updated_at)
      values (${course}, ${doc.id}, 'quiz', 'Quiz', 'queued', ${t}, now(), ${t}, now() - interval '3 minutes') returning id`;
    const r = await teacher.client.get(`/api/spaces/${course}/readiness`);
    const m = r.body.materials.items.find((x: { id: string }) => x.id === doc.id);
    expect(m.sets.quiz.state).toBe("making");
    expect(r.body.busy).toBe(true);
    await sql`update study_sets set status = 'failed' where id = ${set.id}`;
  });

  it("never prepares a syllabus or past paper", async () => {
    const r = await teacher.client.post(`/api/spaces/${course}/documents`, { kind: "text", title: "Syllabus", text: NOTES, purpose: "syllabus", prepare: true });
    expect(r.body.prepare).toBe(false);
  });
});
