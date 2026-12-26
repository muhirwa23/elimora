// Lab answers in a lesson: checked on the server against the lesson's own key, and remembered.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, newInstitution, sql } from "./helpers";

afterAll(() => sql.end());

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, student: Person, outsider: Person;
let course = "", lesson = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

const LESSON = {
  title: "Lines",
  sections: [
    { title: "Straight-line graphs", steps: [{ say: "Try it", board: [], pages: [], lab: { kind: "graph", title: "Line", functions: [{ expr: "m*x + c" }], params: [{ name: "m", min: -5, max: 5, value: 2 }, { name: "c", min: -5, max: 5, value: 1 }], task: { prompt: "y at x = 3?", atX: 3, answer: 7 } } }] },
    { title: "A first function in code", steps: [{ say: "Code it", board: [], pages: [], lab: { kind: "code", language: "javascript", starter: "", tests: [{ call: "add(1,2)", expect: "3" }, { call: "add(0,0)", expect: "0" }] } }] },
    { title: "Plain", steps: [{ say: "No lab here", board: [], pages: [] }] },
  ],
};

beforeAll(async () => {
  const A = await newInstitution("university", "Lab University");
  teacher = await addPerson(A.owner, "teacher");
  student = await addPerson(A.owner, "student");
  outsider = await addPerson((await newInstitution("university", "Other Uni")).owner, "student");
  course = (await A.owner.post("/api/institution/courses", { name: "Maths", courseCode: "M1", teacherIds: [await uid(teacher)] })).body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(student)] });
  const t = await uid(teacher);
  [{ id: lesson }] = await sql<{ id: string }[]>`insert into study_sets (space_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, 'whiteboard', 'Lines lesson', 'ready', ${sql.json(LESSON)}, ${t}, now(), ${t}) returning id`;
});

const events = async (p: Person) => sql`select label, outcome, detail from learner_events where user_id = ${await uid(p)} and kind = 'lab' order by id`;

describe("lab answers", () => {
  it("checks a number answer against the lesson's key, whatever the browser says", async () => {
    // The browser claims "right" for a wrong number: the server checks it and remembers a mistake.
    const r = await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s0-0", status: "right", value: "8", work: "m*x + c with m=2" });
    expect(r.body).toMatchObject({ remembered: true, correct: false });
    const ok = await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s0-0", status: "wrong", value: "7" });
    expect(ok.body.correct).toBe(true);
    const ev = await events(student);
    expect(ev.map((e) => [e.label, e.outcome])).toEqual([["Straight-line graphs", 0], ["Straight-line graphs", 1]]);
    expect(ev[0].detail).toMatchObject({ mistake: "Got 8 instead of 7 in the graph lab.", work: "m*x + c with m=2" });
  });

  it("counts code tests (run in the browser) for half, and nothing for a skipped lab", async () => {
    expect((await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s1-0", status: "wrong", passed: 1, total: 2 })).body.remembered).toBe(true);
    expect((await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s1-0", status: "right", passed: 5, total: 5 })).body.correct).toBe(true);
    expect((await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s0-0", status: "skipped" })).body.remembered).toBe(false);
    const ev = await events(student);
    expect(ev.slice(2).map((e) => e.outcome)).toEqual([0.5, 1]);
    const [c] = await sql`select attempts from learner_concepts where user_id = ${await uid(student)} and concept_key = 'first function in code'`;
    expect(c.attempts).toBe(2);
  });

  it("refuses steps without a lab, other lessons' steps and people outside the class", async () => {
    expect((await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s2-0", status: "done" })).status).toBe(400);
    expect((await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "s9-0", status: "done" })).status).toBe(400);
    expect((await student.client.post(`/api/study-sets/${lesson}/lab`, { step: "../x", status: "done" })).status).toBe(400);
    expect([403, 404]).toContain((await outsider.client.post(`/api/study-sets/${lesson}/lab`, { step: "s0-0", status: "right", value: "7" })).status);
  });
});
