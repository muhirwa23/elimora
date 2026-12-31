import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, newInstitution, registerVerified, sql } from "./helpers";

afterAll(async () => {
  await sql.end();
});

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst;
let teacher: Client, teacher2: Client, coordinator: Client;
let teacherId: string;
let course: string, course2: string;
const S: Record<"alice" | "bob" | "chantal" | "dan" | "eve", { client: Client; id: string }> = {} as never;

const uidOf = async (c: Client) => (await c.get("/api/me")).body.user.id as string;
const ago = (days: number) => sql`now() - make_interval(secs => ${Math.round(days * 86400)})`;

async function student(code: string, name: string) {
  const c = new Client();
  await registerVerified(c, { mode: "personal", name });
  expect((await c.post("/api/spaces/join", { code })).status).toBe(200);
  const id = await uidOf(c);
  await sql`update users set name = ${name} where id = ${id}`;
  return { client: c, id };
}

async function ev(user: string, concept: string, kind: string, outcome: number | null, days: number, src: [string, string], space = course) {
  await sql`insert into learner_events (user_id, space_id, concept_key, label, kind, outcome, source_type, source_id, created_at)
    values (${user}, ${space}, ${concept}, ${concept[0].toUpperCase() + concept.slice(1)}, ${kind}, ${outcome}, ${src[0]}, ${src[1]}, ${ago(days)})`;
}

beforeAll(async () => {
  await sql`delete from rate_limits`;
  A = await newInstitution("university", "Class View University");
  course = (await A.owner.post("/api/spaces", { name: "Maths 101" })).body.id;
  course2 = (await A.owner.post("/api/spaces", { name: "History 101" })).body.id;
  await sql`update spaces set department = 'Sciences' where id = ${course}`;
  await sql`update spaces set department = 'Humanities' where id = ${course2}`;
  const code = (await A.owner.get(`/api/spaces/${course}`)).body.space.joinCode;
  const code2 = (await A.owner.get(`/api/spaces/${course2}`)).body.space.joinCode;

  const t = await addPerson(A.owner, "teacher");
  teacher = t.client;
  teacherId = await uidOf(teacher);
  await sql`insert into space_members (space_id, user_id, role) values (${course}, ${teacherId}, 'lecturer')`;
  const t2 = await addPerson(A.owner, "teacher");
  teacher2 = t2.client;
  await sql`insert into space_members (space_id, user_id, role) values (${course2}, ${await uidOf(teacher2)}, 'lecturer')`;
  coordinator = (await addPerson(A.owner, "coordinator")).client;

  S.alice = await student(code, "Alice");
  S.bob = await student(code, "Bob");
  S.chantal = await student(code, "Chantal");
  S.dan = await student(code, "Dan");
  S.eve = await student(code, "=Eve");
  await student(code2, "Fiona");
  await sql`update space_members set joined_at = now() - interval '30 days' where space_id = ${course} and user_id = any(${[S.alice.id, S.bob.id, S.dan.id, S.eve.id]}::uuid[])`;
  await sql`update space_members set joined_at = now() - interval '2 days' where space_id = ${course} and user_id = ${S.chantal.id}`;

  const [quiz] = await sql<{ id: string }[]>`insert into study_sets (space_id, kind, title, status, content, approved_at)
    values (${course}, 'quiz', 'Fractions quiz', 'ready', ${sql.json({ questions: [{ type: "single", prompt: "1/2 + 1/4?", concept: "Fractions", options: ["3/4", "2/6"], answer: 0 }] } as never)}, now()) returning id`;
  const [board] = await sql<{ id: string }[]>`insert into study_sets (space_id, kind, title, status, content)
    values (${course}, 'whiteboard', 'Fractions lesson', 'ready', '{}'::jsonb) returning id`;
  const [exam] = await sql<{ id: string }[]>`insert into exams (space_id, title, settings, status, questions, published)
    values (${course}, 'Mid-term', '{}'::jsonb, 'ready', '[]'::jsonb, true) returning id`;
  const [doc] = await sql<{ id: string }[]>`insert into documents (space_id, title, kind, status) values (${course}, 'Notes', 'text', 'ready') returning id`;

  const { alice, bob, chantal, eve } = S;
  // Wrong answers (outcome < 0.5) this week and the week before.
  await ev(alice.id, "fractions", "quiz", 0, 10, ["attempt", "Z"]);
  await ev(alice.id, "fractions", "quiz", 0, 2, ["attempt", "A"]);
  await ev(alice.id, "fractions", "quiz", 0, 1, ["attempt", "B"]);
  await ev(bob.id, "fractions", "quiz", 0.2, 3, ["attempt", "C"]);
  await ev(bob.id, "ratios", "quiz", 0.3, 2, ["attempt", "D"]);
  await ev(chantal.id, "ratios", "practice", 0, 1, ["practice", "p3"]);
  await ev(teacherId, "ratios", "quiz", 0, 1, ["attempt", "T"]); // staff: never counted
  await ev(bob.id, "old idea", "quiz", 0, 9, ["attempt", "E"]); // the week before only
  // Right and partly right answers.
  await ev(alice.id, "cells", "quiz", 1, 1, ["attempt", "B"]);
  await ev(alice.id, "cells", "quiz", 1, 1, ["attempt", "B"]);
  await ev(alice.id, "lesson idea", "lesson_check", 1, 1, ["study_set", board.id]);
  await ev(alice.id, "lesson idea", "lesson_check", 1, 1, ["study_set", board.id]);
  await ev(bob.id, "lesson idea", "lab", 1, 2, ["study_set", board.id]);
  await ev(alice.id, "cells", "practice", 1, 1, ["practice", "r1"]);
  await ev(alice.id, "cells", "practice", 1, 1, ["practice", "r1"]);
  await ev(alice.id, "fractions", "practice", 0.6, 1, ["practice", "r2"]);
  // Ideas the tutor's answers touched.
  await ev(alice.id, "fractions", "chat", null, 1, ["chat_message", "m1"]);
  await ev(bob.id, "fractions", "chat", null, 2, ["chat_message", "m2"]);
  await ev(alice.id, "ratios", "reteach", null, 1, ["chat_message", "m1"]);
  // Activity in the other course doesn't leak into this one.
  await ev(alice.id, "fractions", "quiz", 0, 1, ["attempt", "X"], course2);

  const concept = (u: string, key: string, mastery: number, attempts: number, mistake: string | null, mistakeDays: number | null) =>
    sql`insert into learner_concepts (user_id, space_id, concept_key, label, mastery, attempts, misconception, misconception_at)
      values (${u}, ${course}, ${key}, ${key}, ${mastery}, ${attempts}, ${mistake}, ${mistakeDays === null ? null : ago(mistakeDays)})`;
  // Typed answers are the student's own words: the class view shows them merged, without those words.
  await concept(alice.id, "fractions", 0.2, 3, 'Wrote "3/7 because my teacher Eve said so" instead of "5/6".', 1);
  await concept(alice.id, "cells", 0.3, 2, null, null);
  await concept(bob.id, "fractions", 0.5, 1, 'Wrote "2/5" instead of "5/6".', 3);
  await concept(bob.id, "ratios", 0.6, 1, 'Chose "3:2" instead of "2:3".', 2);
  await concept(chantal.id, "ratios", 0.1, 1, 'Chose "3:2" instead of "2:3".', 20); // too old to be this week's mistake

  // Tutor chats: three student questions this week, one the week before, and a lecturer's that doesn't count.
  const chat = async (u: string, at: number[], space = course) => {
    const [c] = await sql<{ id: string }[]>`insert into chats (space_id, user_id) values (${space}, ${u}) returning id`;
    for (const d of at) {
      await sql`insert into messages (chat_id, role, content, created_at) values (${c.id}, 'user', 'zq-private-question', ${ago(d)})`;
      await sql`insert into messages (chat_id, role, content, created_at) values (${c.id}, 'assistant', 'an answer', ${ago(d)})`;
    }
  };
  await chat(alice.id, [1, 2]);
  await chat(bob.id, [2]);
  await chat(eve.id, [12]);
  await chat(teacherId, [1]);

  // Tests and quizzes: Bob's last three average 40% (an older 100% is left out); Alice's test; Eve's old quiz.
  const attempt = async (u: string, ref: { set?: string; exam?: string }, mark: number, days: number) =>
    sql`insert into attempts (user_id, space_id, set_id, exam_id, started_at, submitted_at, score, max_score)
      values (${u}, ${course}, ${ref.set ?? null}, ${ref.exam ?? null}, ${ago(days)}, ${ago(days)}, ${mark * 10}, 10)`;
  await attempt(bob.id, { set: quiz.id }, 0.4, 1);
  await attempt(bob.id, { set: quiz.id }, 0.3, 2);
  await attempt(bob.id, { set: quiz.id }, 0.5, 3);
  await attempt(bob.id, { set: quiz.id }, 1, 20);
  await attempt(alice.id, { exam: exam.id }, 0.8, 1);
  await attempt(eve.id, { set: quiz.id }, 0.2, 11);
  // Eve last opened the course's notes 9 days ago.
  await sql`insert into document_views (document_id, user_id, first_viewed_at, last_viewed_at) values (${doc.id}, ${eve.id}, ${ago(20)}, ${ago(9)})`;
});

const dayIn = (tz: string, daysAgo: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - daysAgo * 86_400_000));

describe("a course's week", () => {
  it("counts the ideas, students who need help and AI use exactly", async () => {
    const r = await teacher.get(`/api/spaces/${course}/class-week`);
    expect(r.status).toBe(200);
    const w = r.body;
    expect(JSON.stringify(w)).not.toContain("Eve said");
    expect(w.window.days).toBe(7);
    expect(Date.parse(w.window.end) - Date.parse(w.window.start)).toBe(7 * 86_400_000);

    expect(w.ideas).toHaveLength(2);
    expect(w.ideas[0]).toMatchObject({
      key: "fractions", wrong: 3, students: 2, repeat: 2, wrongLastWeek: 1, change: 2, isNew: false,
      misconception: { text: 'Wrote a different answer instead of "5/6".', students: 2 },
      practiceHref: `/app/spaces/${course}/practice?concepts=fractions&n=5`,
    });
    expect(w.ideas[1]).toMatchObject({
      key: "ratios", wrong: 2, students: 2, repeat: 0, wrongLastWeek: 0, change: 2, isNew: true,
      misconception: { text: 'Chose "3:2" instead of "2:3".', students: 1 }, practiceHref: null,
    });

    expect(w.help.note).toMatch(/not ranking/);
    expect(w.help.students.map((s: { name: string; reasons: { text: string }[] }) => [s.name, s.reasons.map((x) => x.text)])).toEqual([
      ["=Eve", ["No activity in 9 days", "Last test 20%"]],
      ["Alice", ["Mastery 25%"]],
      ["Bob", ["Last 3 tests average 40%"]],
      ["Dan", ["No activity since joining 30 days ago"]],
    ]);
    expect(w.help.students.some((s: { email?: string }) => s.email)).toBe(false);

    expect(w.aiUse).toMatchObject({
      enrolled: 5, tutorQuestions: 3, tutorQuestionsLastWeek: 1, studentsUsingTutor: 2, studentsUsingTutorLastWeek: 1,
      markedAnswers: 13, lessonsUsed: 2, quizAttempts: 3, practiceRounds: 3, examAttempts: 1,
      topics: [
        { key: "fractions", students: 2, times: 2 },
        { key: "ratios", students: 1, times: 1 },
      ].map((t) => expect.objectContaining(t)),
    });
    expect(w.aiUse.busiestDay).toEqual({ day: dayIn(w.window.timeZone, 1), actions: 10 });
    // Students' questions themselves are never in the summary.
    expect(JSON.stringify(w)).not.toContain("zq-private-question");
    expect(w.definitions.wrong).toBeTruthy();
  });

  it("is only for the course's lecturers and coordinators", async () => {
    expect((await teacher2.get(`/api/spaces/${course}/class-week`)).status).toBe(403);
    expect((await S.alice.client.get(`/api/spaces/${course}/class-week`)).status).toBe(403);
    expect((await new Client().get(`/api/spaces/${course}/class-week`)).status).toBe(401);
    expect((await coordinator.get(`/api/spaces/${course}/class-week`)).status).toBe(200);
  });

  it("is recorded in the activity log", async () => {
    const rows = await sql<{ detail: Record<string, string> }[]>`
      select detail from audit_log where user_id = ${teacherId} and action = 'student.view' and detail->>'what' = 'class this week'`;
    expect(rows).toEqual([{ detail: { what: "class this week", spaceId: course } }]);
  });

  it("downloads as a CSV in three sections, without emails for a lecturer and without formulas", async () => {
    const r = await teacher.get(`/api/spaces/${course}/class-week?format=csv`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    const csv = r.body as string;
    for (const h of ["Section 1: Most misunderstood ideas", "Section 2: Students who need help", "Section 3: AI use"]) expect(csv).toContain(h);
    expect(csv).toContain("\nname,reasons\n");
    expect(csv).not.toMatch(/@test\.elimora\.rw/);
    expect(csv).toContain("'=Eve");
    expect(csv.split("\n").some((l) => /^[=+\-@]/.test(l))).toBe(false);
    expect(csv).toContain("tutor_questions,3,1,");
    // The student's own typed words never reach the class view or its spreadsheet.
    expect(csv).not.toContain("Eve said");
    expect(csv).toContain('Wrote a different answer instead of ""5/6"".');
  });

  it("includes emails for staff allowed to export student details", async () => {
    const r = await A.owner.get(`/api/spaces/${course}/class-week?format=csv`);
    expect(r.status).toBe(200);
    expect(r.body).toContain("\nname,email,reasons\n");
    expect(r.body).toMatch(/@test\.elimora\.rw/);
  });

  it("limits how often the CSV can be downloaded", async () => {
    let limited = false;
    for (let i = 0; i < 12 && !limited; i++) limited = (await A.owner.get(`/api/spaces/${course}/class-week?format=csv`)).status === 429;
    expect(limited).toBe(true);
    await sql`delete from rate_limits where key like 'app:class-week-csv:%'`;
  });
});

describe("the institution's week", () => {
  it("a coordinator sees every course, with a department filter", async () => {
    const r = await coordinator.get("/api/institution/class-week");
    expect(r.status).toBe(200);
    expect(r.body.scope).toBe("institution");
    expect(r.body.departments).toEqual(["Humanities", "Sciences"]);
    const ids = r.body.courses.map((c: { id: string }) => c.id);
    expect(ids).toEqual(expect.arrayContaining([course, course2]));
    const maths = r.body.courses.find((c: { id: string }) => c.id === course);
    expect(maths.ideas.map((i: { key: string }) => i.key)).toEqual(["fractions", "ratios"]);
    expect(maths.needingHelp).toBe(4);
    expect(maths.aiUse).toMatchObject({ enrolled: 5, tutorQuestions: 3, studentsUsingTutor: 2, lessonsUsed: 2, quizAttempts: 3, examAttempts: 1 });
    expect(JSON.stringify(r.body)).not.toContain("Alice"); // counts only

    const sci = await coordinator.get(`/api/institution/class-week?department=Sciences`);
    expect(sci.body.courses.map((c: { id: string }) => c.id)).toEqual([course]);

    const csv = await coordinator.get("/api/institution/class-week?format=csv");
    expect(csv.status).toBe(200);
    expect(csv.body).toMatch(/^course,code,department/);
    expect(csv.body).toContain("Maths 101");
  });

  it("a teacher sees only their own courses, and students can't see it", async () => {
    const r = await teacher2.get("/api/institution/class-week");
    expect(r.status).toBe(200);
    expect(r.body.scope).toBe("my_courses");
    expect(r.body.courses.map((c: { id: string }) => c.id)).toEqual([course2]);
    expect((await S.bob.client.get("/api/institution/class-week")).status).toBe(403);
  });
});
