import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

// The purge runs here against the same database as the server (src code imported with relative paths).
process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";

afterAll(async () => {
  await sql.end();
  const { db } = await import("../../src/lib/db");
  await db().end();
});

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst;
let teacher: Awaited<ReturnType<typeof addPerson>>;
let teacherId: string, studentId: string, course: string;

const uidOf = async (c: Client) => (await c.get("/api/me")).body.user.id as string;
const views = (userId: string) => sql<{ detail: Record<string, string> }[]>`
  select detail from audit_log where user_id = ${userId} and action = 'student.view' order by id`;

beforeAll(async () => {
  A = await newInstitution("university", "Privacy University");
  course = (await A.owner.post("/api/spaces", { name: "Biology 201" })).body.id;
  const code = (await A.owner.get(`/api/spaces/${course}`)).body.space.joinCode;
  const s = new Client();
  await registerVerified(s, { mode: "personal", name: "Alice Privacy" });
  expect((await s.post("/api/spaces/join", { code })).status).toBe(200);
  studentId = await uidOf(s);
  teacher = await addPerson(A.owner, "teacher");
  teacherId = await uidOf(teacher.client);
  await sql`insert into space_members (space_id, user_id, role) values (${course}, ${teacherId}, 'lecturer')`;
});

describe("staff looking at student data is recorded", () => {
  it("a lecturer opening the course dashboard twice leaves one line, with no content in it", async () => {
    expect((await teacher.client.get(`/api/spaces/${course}/dashboard`)).status).toBe(200);
    expect((await teacher.client.get(`/api/spaces/${course}/dashboard`)).status).toBe(200);
    const rows = (await views(teacherId)).filter((r) => r.detail.what === "course questions");
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toEqual({ what: "course questions", spaceId: course });
  });

  it("the adaptive and class-mistakes views are recorded too", async () => {
    expect((await teacher.client.get(`/api/spaces/${course}/adaptive`)).status).toBe(200);
    expect((await teacher.client.get(`/api/spaces/${course}/memory`)).status).toBe(200);
    const whats = (await views(teacherId)).map((r) => r.detail.what);
    expect(whats).toEqual(expect.arrayContaining(["student next steps", "class mistakes"]));
  });

  it("an admin opening a student's profile leaves a line naming the student, and the log lists it", async () => {
    const [{ id: ownerId }] = await sql<{ id: string }[]>`select id from users where lower(email) = ${A.ownerEmail.toLowerCase()}`;
    expect((await A.owner.get(`/api/institution/students/${studentId}`)).status).toBe(200);
    const rows = (await views(ownerId)).filter((r) => r.detail.what === "student profile");
    expect(rows).toHaveLength(1);
    expect(rows[0].detail.studentId).toBe(studentId);
    const log = await A.owner.get("/api/institution/audit");
    expect(log.status).toBe(200);
    expect(log.body.entries.some((e: { action: string }) => e.action === "student.view")).toBe(true);
  });

  it("marking a student's written answers, a test's class results and a course's results are recorded", async () => {
    const free = { type: "free", prompt: "Explain osmosis.", modelAnswer: "Water moves across a membrane.", keyPoints: ["water", "membrane"], marks: 2 };
    const [exam] = await sql<{ id: string }[]>`insert into exams (space_id, title, settings, status, questions, published, created_by)
      values (${course}, 'Osmosis quiz', '{}'::jsonb, 'ready', ${sql.json([free] as never)}, true, ${teacherId}) returning id`;
    const results = { results: [{ score: 0, max: 2, pending: true }], score: 0, maxScore: 2, pendingCount: 1 };
    const [attempt] = await sql<{ id: string }[]>`insert into attempts (user_id, space_id, exam_id, submitted_at, answers, results, score, max_score)
      values (${studentId}, ${course}, ${exam.id}, now(), ${sql.json({ 0: "Water moves." } as never)}, ${sql.json(results as never)}, 0, 2) returning id`;

    const mark = await teacher.client.get(`/api/attempts/${attempt.id}/mark`);
    expect(mark.status).toBe(200);
    expect((await teacher.client.get(`/api/attempts/${attempt.id}/mark`)).status).toBe(200);
    const answers = (await views(teacherId)).filter((r) => r.detail.what === "exam answers");
    expect(answers).toHaveLength(1);
    expect(answers[0].detail).toEqual({ what: "exam answers", studentId, spaceId: course });

    const marked = await teacher.client.post(`/api/attempts/${attempt.id}/mark`, { marks: [{ index: 0, score: 1, feedback: "Name the membrane." }] });
    expect(marked.status).toBe(200);
    const [m] = await sql<{ detail: Record<string, string> }[]>`
      select detail from audit_log where user_id = ${teacherId} and action = 'attempt.mark' order by id desc limit 1`;
    expect(m.detail).toEqual({ attemptId: attempt.id, studentId, spaceId: course });

    const examView = await teacher.client.get(`/api/exams/${exam.id}`);
    expect(examView.status).toBe(200);
    expect(examView.body.classAttempts).toHaveLength(1);
    const testRows = (await views(teacherId)).filter((r) => r.detail.what === "test results");
    expect(testRows).toEqual([{ detail: { what: "test results", spaceId: course } }]);

    const [{ id: ownerId }] = await sql<{ id: string }[]>`select id from users where lower(email) = ${A.ownerEmail.toLowerCase()}`;
    expect((await A.owner.get(`/api/institution/courses/${course}`)).status).toBe(200);
    expect((await views(ownerId)).filter((r) => r.detail.what === "course results")).toEqual([{ detail: { what: "course results", spaceId: course } }]);
  });

  it("a student opening their own test leaves no line", async () => {
    const s = new Client();
    await registerVerified(s, { mode: "personal" });
    const code = (await A.owner.get(`/api/spaces/${course}`)).body.space.joinCode;
    expect((await s.post("/api/spaces/join", { code })).status).toBe(200);
    const sid = await uidOf(s);
    const [exam] = await sql<{ id: string }[]>`select id from exams where space_id = ${course} limit 1`;
    expect((await s.get(`/api/exams/${exam.id}`)).status).toBe(200);
    expect(await views(sid)).toHaveLength(0);
  });

  it("a refused view leaves no line", async () => {
    const outsider = await newInstitution("university", "Other University");
    const [{ id: outsiderId }] = await sql<{ id: string }[]>`select id from users where lower(email) = ${outsider.ownerEmail.toLowerCase()}`;
    expect([403, 404]).toContain((await outsider.owner.get(`/api/spaces/${course}/dashboard`)).status);
    expect((await outsider.owner.get(`/api/institution/students/${studentId}`)).status).toBe(404);
    expect(await views(outsiderId)).toHaveLength(0);
  });
});

describe("old personal data is cleared", () => {
  it("clears old email bodies, deletes old kept emails, stale limits and expired tokens, and keeps the rest", async () => {
    const tag = `purge-${Date.now()}@test.elimora.rw`;
    const [oldSent] = await sql<{ id: string }[]>`insert into mail_outbox (to_email, subject, body_text, kind, status, created_at)
      values (${tag}, 'Reset', 'Reset: http://localhost/reset?token=abc', 'reset_password', 'sent', now() - interval '40 days') returning id`;
    const [oldKept] = await sql<{ id: string }[]>`insert into mail_outbox (to_email, subject, body_text, kind, status, created_at)
      values (${tag}, 'Verify', 'Verify: http://localhost/v?token=abc', 'verify_email', 'kept', now() - interval '40 days') returning id`;
    const [fresh] = await sql<{ id: string }[]>`insert into mail_outbox (to_email, subject, body_text, kind, status)
      values (${tag}, 'Verify', 'Verify: http://localhost/v?token=new', 'verify_email', 'sent') returning id`;
    const now = Date.now();
    await sql`insert into rate_limits (key, count, last_request) values
      (${`app:test-old:${tag}`}, 1, ${now - 3 * 864e5}), (${`app:test-new:${tag}`}, 1, ${now - 3600_000})`;
    const [v] = await sql<{ id: string }[]>`insert into verifications (identifier, value, expires_at)
      values (${`test:${tag}`}, 'x', now() - interval '1 hour') returning id`;

    const { purgePersonalData } = await import("../../src/lib/privacy/retention");
    const counts = await purgePersonalData();
    expect(counts.mailCleared).toBeGreaterThanOrEqual(1);

    const mails = await sql<{ id: string; bodyText: string }[]>`select id, body_text from mail_outbox where to_email = ${tag}`;
    expect(mails.find((m) => m.id === oldSent.id)?.bodyText).toBe("[cleared]");
    expect(mails.find((m) => m.id === oldKept.id)).toBeUndefined();
    expect(mails.find((m) => m.id === fresh.id)?.bodyText).toContain("token=new");
    const limits = await sql<{ key: string }[]>`select key from rate_limits where key like ${`app:test-%:${tag}`}`;
    expect(limits.map((l) => l.key)).toEqual([`app:test-new:${tag}`]);
    expect(await sql`select 1 from verifications where id = ${v.id}`).toHaveLength(0);

    // A second run changes nothing more for these rows.
    await purgePersonalData();
    const [again] = await sql<{ bodyText: string }[]>`select body_text from mail_outbox where id = ${oldSent.id}`;
    expect(again.bodyText).toBe("[cleared]");
    await sql`delete from mail_outbox where to_email = ${tag}`;
    await sql`delete from rate_limits where key like ${`app:test-%:${tag}`}`;
  });
});

describe("the daily upkeep", () => {
  it("runs once a day across servers, however often it is kicked", async () => {
    await sql`delete from rate_limits where key = 'app:privacy-upkeep'`;
    const { runDailyUpkeep } = await import("../../src/lib/background");
    expect(await runDailyUpkeep()).toBe(true);
    expect(await runDailyUpkeep()).toBe(false);
  });
});

describe("a minor's uploads wait for consent before going to the AI", () => {
  let minorId: string, lib: string;
  beforeAll(async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    minorId = await uidOf(c);
    await sql`update users set needs_guardian_consent = true, guardian_consent_at = null where id = ${minorId}`;
    lib = ((await c.get("/api/spaces")).body.spaces as { id: string; kind: string }[]).find((s) => s.kind === "personal")!.id;
  });

  it("reading a video link stops with a plain message before any AI is asked", async () => {
    const [doc] = await sql<{ id: string }[]>`insert into documents (space_id, title, kind, source_url, uploaded_by)
      values (${lib}, 'YouTube video', 'video', 'https://www.youtube.com/watch?v=Zq0consent1', ${minorId}) returning id`;
    const { runIngest } = await import("../../src/lib/ingest");
    await expect(runIngest(doc.id)).rejects.toMatchObject({ message: "Video reading waits for a parent's or guardian's consent.", final: true });
  });

  it("a text upload is read for keyword search but gets no embeddings until consent", async () => {
    const [doc] = await sql<{ id: string }[]>`insert into documents (space_id, title, kind, uploaded_by)
      values (${lib}, 'Notes', 'text', ${minorId}) returning id`;
    await sql`insert into document_files (document_id, mime, bytes) values (${doc.id}, 'text/plain', ${Buffer.from("Cells are the basic unit of life. ".repeat(6))})`;
    const { runIngest } = await import("../../src/lib/ingest");
    await runIngest(doc.id);
    const [d] = await sql<{ status: string }[]>`select status from documents where id = ${doc.id}`;
    expect(d.status).toBe("ready");
    const chunks = await sql<{ embedded: boolean }[]>`select embedding is not null as embedded from chunks where document_id = ${doc.id}`;
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => !c.embedded)).toBe(true);
    // After consent the document is picked up for embedding (a no-op here when the server has no embedding model).
    await sql`update users set guardian_consent_at = now() where id = ${minorId}`;
    const { embedAfterConsent } = await import("../../src/lib/ingest");
    await expect(embedAfterConsent(minorId)).resolves.toBeGreaterThanOrEqual(0);
  });

  it("a document that never embeds is tried at most every 7 days and given up on after 3 tries", async () => {
    const { embedAfterConsent, embedDocument, EMBED_TRY_KEY_PREFIX } = await import("../../src/lib/ingest");
    const [doc] = await sql<{ id: string }[]>`insert into documents (space_id, title, kind, uploaded_by, status, created_at)
      values (${lib}, 'Stuck notes', 'text', ${minorId}, 'ready', now() - interval '1 day') returning id`;
    await sql`insert into chunks (document_id, space_id, page_no, para_no, text) values (${doc.id}, ${lib}, 1, 1, 'Mitochondria make ATP.')`;
    await sql`update users set guardian_consent_at = now() where id = ${minorId}`;
    const key = EMBED_TRY_KEY_PREFIX + doc.id;
    const mark = async () => (await sql<{ count: number; lastRequest: string }[]>`select count, last_request from rate_limits where key = ${key}`)[0];
    try {
      // Only meaningful where this process has no embedding model, so the document can't embed.
      if ((await embedDocument(doc.id)) > 0) return;
      const before = Date.now();
      await embedAfterConsent(minorId);
      const first = await mark();
      expect(first.count).toBe(1);
      expect(Number(first.lastRequest)).toBeGreaterThanOrEqual(before + 7 * 864e5 - 1000);
      // Tried again the next day: skipped, nothing counted.
      await embedAfterConsent(minorId);
      expect((await mark()).count).toBe(1);
      // Seven days on (moved back by hand): tried twice more, then given up for years.
      for (const expected of [2, 3]) {
        await sql`update rate_limits set last_request = ${Date.now() - 1000} where key = ${key}`;
        await embedAfterConsent(minorId);
        expect((await mark()).count).toBe(expected);
      }
      expect(Number((await mark()).lastRequest)).toBeGreaterThan(Date.now() + 3000 * 864e5);
      await embedAfterConsent(minorId);
      expect((await mark()).count).toBe(3);
    } finally {
      await sql`delete from rate_limits where key = ${key}`;
      await sql`delete from documents where id = ${doc.id}`;
    }
  });
});
