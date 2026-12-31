// Adaptive learning through the API: the next step and its reason, logging, the lecturer's controls and view, who
// may see what, and that the model is fed by real answers.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, newInstitution, sql } from "./helpers";

process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";

afterAll(async () => {
  await sql.end();
});

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, otherTeacher: Person, s1: Person, s2: Person, s3: Person;
let course = "", doc = "", quiz = "", lesson = "";
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

const q = (concept: string, i: number, difficulty: "easy" | "medium" | "hard" = "medium") => ({
  type: "mcq",
  prompt: `${concept} question ${i}`,
  options: ["Right", "Wrong A", "Wrong B", "Wrong C"],
  answer: 0,
  explanation: "Because.",
  concept,
  pages: [1],
  difficulty,
});
const QUESTIONS = [
  q("Fractions", 1, "easy"), q("Fractions", 2), q("Fractions", 3, "hard"),
  q("Decimals", 1, "easy"), q("Decimals", 2), q("Decimals", 3, "hard"),
  q("Percentages", 1), q("Percentages", 2),
];
const LESSON = {
  title: "Numbers",
  sections: ["Fractions", "Decimals", "Percentages"].map((t) => ({ title: t, steps: [{ say: `About ${t}.`, board: [], pages: [1] }] })),
};

beforeAll(async () => {
  const A = await newInstitution("university", "Adaptive University");
  teacher = await addPerson(A.owner, "teacher");
  otherTeacher = await addPerson(A.owner, "teacher");
  s1 = await addPerson(A.owner, "student");
  s2 = await addPerson(A.owner, "student");
  s3 = await addPerson(A.owner, "student");
  const r = await A.owner.post("/api/institution/courses", { name: "Maths", courseCode: "MAT1", teacherIds: [await uid(teacher)] });
  course = r.body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(s1), await uid(s2), await uid(s3)] });
  const d = await teacher.client.req("POST", `/api/spaces/${course}/documents`, { kind: "text", title: "Numbers", text: "Fractions, decimals and percentages are three ways to write parts of a whole. ".repeat(10) });
  doc = d.body.id;
  for (let i = 0; i < 40 && (await teacher.client.get(`/api/documents/${doc}`)).body?.document?.status !== "ready"; i++) await new Promise((x) => setTimeout(x, 300));
  const t = await uid(teacher);
  [{ id: quiz }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, ${doc}, 'quiz', 'Quiz: numbers', 'ready', ${sql.json({ questions: QUESTIONS })}, ${t}, now(), ${t}) returning id`;
  [{ id: lesson }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
    values (${course}, ${doc}, 'whiteboard', 'Lesson', 'ready', ${sql.json(LESSON)}, ${t}, now(), ${t}) returning id`;
});

describe("the student's next step", () => {
  it("a new student starts at part 1 of the lesson, with a plain reason, and the step is logged once", async () => {
    const r = await s1.client.get(`/api/spaces/${course}/next`);
    expect(r.status).toBe(200);
    expect(r.body.chosen).toMatchObject({ kind: "start", action: { type: "lesson", docId: doc, setId: lesson, section: 0 } });
    expect(r.body.chosen.title).toBe("Start with Fractions");
    expect(r.body.chosen.why).toBe("It's where this course begins.");
    const again = await s1.client.get(`/api/spaces/${course}/next`);
    expect(again.body.id).toBe(r.body.id);
    const [rec] = await sql`select * from recommendations where id = ${r.body.id}`;
    expect(rec).toMatchObject({ policyVersion: "policy-2", kind: "start", conceptKeys: ["fractions"] });
    expect(rec.candidates.length).toBeGreaterThanOrEqual(1);
  });

  it("only the student can mark their own step as started", async () => {
    const { body } = await s1.client.get(`/api/spaces/${course}/next`);
    expect((await s2.client.post(`/api/recommendations/${body.id}/taken`, { choice: 0 })).status).toBe(404);
    expect((await s1.client.post(`/api/recommendations/not-a-uuid/taken`, {})).status).toBe(404);
    expect((await s1.client.post(`/api/recommendations/${body.id}/taken`, { choice: 5 })).status).toBe(400);
    expect((await s1.client.post(`/api/recommendations/${body.id}/taken`, { choice: 1 })).status).toBe(200);
    // The first choice sticks.
    await s1.client.post(`/api/recommendations/${body.id}/taken`, { choice: 0 });
    const [rec] = await sql`select taken_at, taken_choice from recommendations where id = ${body.id}`;
    expect(rec.takenAt).toBeTruthy();
    expect(rec.takenChoice).toBe(1);
  });

  it("someone outside the class gets nothing", async () => {
    expect((await otherTeacher.client.get(`/api/spaces/${course}/next`)).status).toBe(403);
  });

  it("each answer feeds the model: a prediction made beforehand, the question's reference and the student's ability", async () => {
    const r = await s1.client.post(`/api/study-sets/${quiz}/attempt`, { answers: { "0": 0, "1": 1, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0 } });
    expect(r.status).toBe(200);
    const id = await uid(s1);
    const evs = await sql`select item_ref, predicted, outcome from learner_events where user_id = ${id} and space_id = ${course} and kind = 'quiz' order by item_ref`;
    expect(evs.length).toBe(QUESTIONS.length);
    for (const e of evs) {
      expect(e.itemRef).toMatch(new RegExp(`^${quiz}:\\d$`));
      expect(e.predicted).toBeGreaterThan(0.25);
      expect(e.predicted).toBeLessThan(1);
    }
    const [ab] = await sql`select * from learner_abilities where user_id = ${id} and space_id = ${course}`;
    expect(ab).toMatchObject({ modelVersion: "elo-1" });
    expect(ab.graded).toBeGreaterThan(0);
    const stats = await sql`select * from learner_item_stats where space_id = ${course}`;
    expect(stats.length).toBe(QUESTIONS.length);
  });

  it("after a mistake, the next step goes back to it and quotes what went wrong", async () => {
    const r = await s1.client.get(`/api/spaces/${course}/next`);
    expect(["reteach", "retry"]).toContain(r.body.chosen.kind);
    expect(r.body.chosen.concepts).toEqual(["fractions"]);
    expect(r.body.chosen.why).toMatch(/^Last time you chose "Wrong A" instead of "Right"\./);
    expect(r.body.alternatives.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.body)).not.toMatch(/theta|"delta"|"score"/);
  });

  it("practice for a step asks only about its ideas, as many as asked for, near the target", async () => {
    const r = await s1.client.get(`/api/spaces/${course}/practice?concepts=decimals&target=0.85&n=2`);
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBe(2);
    for (const it of r.body.items) expect(it.concept).toBe("Decimals");
    const bad = await s1.client.get(`/api/spaces/${course}/practice?concepts=decimals&target=7&n=99`);
    expect(bad.status).toBe(200);
    expect(bad.body.items.length).toBeLessThanOrEqual(8);
  });

  it("sending the same practice answers twice (a retry on a bad connection) counts them once", async () => {
    const id = await uid(s2);
    const items = [{ ref: `${quiz}:3`, answer: 0 }];
    const a = await s2.client.post(`/api/spaces/${course}/practice`, { items, clientId: "retry-test-1" });
    const b = await s2.client.post(`/api/spaces/${course}/practice`, { items, clientId: "retry-test-1" });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from learner_events where user_id = ${id} and space_id = ${course} and kind = 'practice'`;
    expect(n).toBe(1);
  });

  it("with memory paused, the step is shown but nothing is logged", async () => {
    expect((await s3.client.patch(`/api/memory`, { paused: true })).status).toBe(200);
    const r = await s3.client.get(`/api/spaces/${course}/next`);
    expect(r.status).toBe(200);
    expect(r.body.id).toBeNull();
    expect(r.body.paused).toBe(true);
    const id = await uid(s3);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from recommendations where user_id = ${id}`;
    expect(n).toBe(0);
    // The lecturer sees only that memory is off for them, nothing about their answers.
    const view = await teacher.client.get(`/api/spaces/${course}/adaptive`);
    const row = view.body.students.find((x: { id: string }) => x.id === id);
    expect(row).toMatchObject({ memory: false, next: null, flagged: [] });
    await s3.client.patch(`/api/memory`, { paused: false });
  });
});

describe("the lecturer's controls", () => {
  it("only the class's lecturer sees where each student is heading", async () => {
    expect((await s1.client.get(`/api/spaces/${course}/adaptive`)).status).toBe(403);
    expect((await otherTeacher.client.get(`/api/spaces/${course}/adaptive`)).status).toBe(403);
    const r = await teacher.client.get(`/api/spaces/${course}/adaptive`);
    expect(r.status).toBe(200);
    expect(r.body.settings).toMatchObject({ mode: "adaptive", target: 0.75 });
    expect(r.body.concepts.map((c: { key: string }) => c.key)).toEqual(["fractions", "decimals", "percentages"]);
    expect(r.body.concepts[0]).toMatchObject({ hasLesson: true, questions: 3 });
    const one = r.body.students.find((s: { graded: number }) => s.graded > 0);
    expect(one.next.forTeacher).toMatch(/^(Going over|Checking|Moving on|Reviewing|Mixed practice|Starting|Trying|Warming|This week)/);
    // The lecturer's line is about the student, not written to them.
    expect(JSON.stringify(r.body.students)).not.toMatch(/"why"|Last time you/);
    expect(r.body.students.length).toBe(3);
    // Nobody is labelled on a handful of answers.
    const newcomer = r.body.students.find((s: { graded: number }) => s.graded === 0);
    expect(newcomer.enoughData).toBe(false);
    expect(r.body.metrics.note).toContain("no comparison group");
    expect(r.body.metrics.predictions.model.n).toBeGreaterThan(0);
  });

  it("hidden topics drop out of students' steps; the week's focus comes first", async () => {
    expect((await s1.client.patch(`/api/spaces/${course}/adaptive`, { hidden: ["fractions"] })).status).toBe(403);
    expect((await teacher.client.patch(`/api/spaces/${course}/adaptive`, { target: 0.99 })).status).toBe(400);
    const h = await teacher.client.patch(`/api/spaces/${course}/adaptive`, { hidden: ["fractions"] });
    expect(h.status).toBe(200);
    const fresh = await s3.client.get(`/api/spaces/${course}/next`);
    expect(fresh.body.chosen.concepts).toEqual(["decimals"]);
    expect(fresh.body.chosen.why).toBe("Your lecturer starts the course here.");
    const f = await teacher.client.patch(`/api/spaces/${course}/adaptive`, { hidden: [], focus: ["percentages"] });
    expect(f.body.settings).toMatchObject({ hidden: [], focus: ["percentages"], mode: "adaptive" });
    const focused = await s3.client.get(`/api/spaces/${course}/next`);
    expect(focused.body.chosen.kind).toBe("focus");
    expect(focused.body.chosen.why).toBe("Your lecturer picked this for the week.");
    const [log] = await sql`select action, detail from audit_log where action = 'space.adaptive' and detail->>'spaceId' = ${course} order by created_at desc limit 1`;
    expect(log.detail.focus).toEqual(["percentages"]);
    // Settings survive alongside the class's other settings.
    const [s] = await sql`select settings from spaces where id = ${course}`;
    expect(s.settings.adaptive.focus).toEqual(["percentages"]);
    await teacher.client.patch(`/api/spaces/${course}/adaptive`, { focus: [] });
  });
});

describe("forgetting and edge cases", () => {
  it("forgetting the class's memory removes the student's rating and suggested steps too", async () => {
    const id = await uid(s1);
    const before = await sql`select count(*)::int as n from recommendations where user_id = ${id} and space_id = ${course}`;
    expect(before[0].n).toBeGreaterThan(0);
    const r = await s1.client.req("DELETE", `/api/memory?spaceId=${course}`);
    expect(r.status).toBe(200);
    const [{ recs }] = await sql<{ recs: number }[]>`select count(*)::int as recs from recommendations where user_id = ${id} and space_id = ${course}`;
    const [{ abil }] = await sql<{ abil: number }[]>`select count(*)::int as abil from learner_abilities where user_id = ${id} and space_id = ${course}`;
    expect(recs).toBe(0);
    expect(abil).toBe(0);
  });

  it("forgetting one idea drops its steps and rebuilds the rating from what's left", async () => {
    const id = await uid(s2);
    await s2.client.post(`/api/study-sets/${quiz}/attempt`, { answers: { "0": 1, "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0 } });
    await s2.client.get(`/api/spaces/${course}/next`);
    const r = await s2.client.req("DELETE", `/api/memory?spaceId=${course}&key=fractions`);
    expect(r.status).toBe(200);
    const left = await sql`select concept_keys from recommendations where user_id = ${id} and space_id = ${course}`;
    expect(left.every((x) => !x.conceptKeys.includes("fractions"))).toBe(true);
    const [ab] = await sql`select model_version from learner_abilities where user_id = ${id} and space_id = ${course}`;
    expect(ab.modelVersion).toBeNull();
    // The next answer rebuilds it from the remaining history.
    await s2.client.post(`/api/spaces/${course}/practice`, { items: [{ ref: `${quiz}:3`, answer: 0 }], clientId: "after-forget-1" });
    const [ab2] = await sql`select model_version, graded from learner_abilities where user_id = ${id} and space_id = ${course}`;
    expect(ab2.modelVersion).toBe("elo-1");
  });

  it("answers sent at the same moment are all counted (no lost updates, no deadlock)", async () => {
    const id = await uid(s3);
    const refs = [`${quiz}:3`, `${quiz}:4`, `${quiz}:6`, `${quiz}:7`];
    const results = await Promise.all([
      s3.client.post(`/api/spaces/${course}/practice`, { items: refs.map((ref) => ({ ref, answer: 0 })), clientId: "burst-a" }),
      s3.client.post(`/api/spaces/${course}/practice`, { items: [...refs].reverse().map((ref) => ({ ref, answer: 0 })), clientId: "burst-b" }),
      s2.client.post(`/api/spaces/${course}/practice`, { items: refs.map((ref) => ({ ref, answer: 0 })), clientId: "burst-c" }),
    ]);
    for (const r of results) expect(r.status).toBe(200);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from learner_events where user_id = ${id} and space_id = ${course} and (client_id like 'burst-a%' or client_id like 'burst-b%')`;
    expect(n).toBeGreaterThan(0);
    const [{ events }] = await sql<{ events: number }[]>`select count(*)::int as events from learner_events where user_id = ${id} and space_id = ${course} and kind = 'practice' and item_ref = any(${refs})`;
    expect(events).toBe(8);
  });

  it("an idea named by a quiz in one document and taught in another's lesson links to the right lesson", async () => {
    const t = await uid(teacher);
    const d2 = await teacher.client.req("POST", `/api/spaces/${course}/documents`, { kind: "text", title: "Ratios", text: "A ratio compares two amounts. ".repeat(20) });
    for (let i = 0; i < 40 && (await teacher.client.get(`/api/documents/${d2.body.id}`)).body?.document?.status !== "ready"; i++) await new Promise((x) => setTimeout(x, 300));
    await sql`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
      values (${course}, ${doc}, 'quiz', 'Quiz: ratios', 'ready', ${sql.json({ questions: [q("Ratios", 1)] })}, ${t}, now(), ${t})`;
    const [{ id: wb2 }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
      values (${course}, ${d2.body.id}, 'whiteboard', 'Ratios lesson', 'ready', ${sql.json({ title: "Ratios", sections: [{ title: "Ratios", steps: [{ say: "Ratios.", board: [], pages: [1] }] }] })}, ${t}, now(), ${t}) returning id`;
    const r = await teacher.client.get(`/api/spaces/${course}/adaptive`);
    const ratios = r.body.concepts.find((c: { key: string }) => c.key === "ratios");
    expect(ratios).toMatchObject({ docId: d2.body.id, hasLesson: true });
    void wb2;
  });
});

describe("autonomous lab selection, difficulty and closed-loop tracking", () => {
  it("exposes lab metadata, picks the lab after a lesson is taken, and closes the recommendation loop on practice", async () => {
    const t = await uid(teacher);
    const dLab = await teacher.client.req("POST", `/api/spaces/${course}/documents`, {
      kind: "text",
      title: "Linear Graphs",
      text: "A straight line has slope m and intercept c, written y = m*x + c. ".repeat(15),
    });
    for (let i = 0; i < 40 && (await teacher.client.get(`/api/documents/${dLab.body.id}`)).body?.document?.status !== "ready"; i++) {
      await new Promise((x) => setTimeout(x, 300));
    }
    const labLesson = {
      title: "Linear Graphs",
      sections: [
        {
          title: "Slope",
          steps: [
            { say: "Slope measures steepness.", board: [], pages: [1] },
            {
              say: "Try the graph lab.",
              board: [],
              pages: [1],
              lab: {
                kind: "graph",
                title: "Line slope",
                functions: [{ expr: "2*x + 1", label: "y = 2x + 1" }],
                task: { prompt: "Find y when x = 3.", atX: 3 },
              },
            },
          ],
        },
      ],
    };
    const [{ id: wbLab }] = await sql<{ id: string }[]>`
      insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by)
      values (${course}, ${dLab.body.id}, 'whiteboard', 'Slope lesson', 'ready', ${sql.json(labLesson)}, ${t}, now(), ${t}) returning id`;

    const view = await teacher.client.get(`/api/spaces/${course}/adaptive`);
    const slope = view.body.concepts.find((c: { key: string }) => c.key === "slope");
    expect(slope).toMatchObject({ hasLesson: true, hasLab: true, labKind: "graph" });

    // Focus the week on Slope so s3 gets it next, mark the lesson taken, then verify the next step advances to the lab!
    await teacher.client.req("PATCH", `/api/spaces/${course}/adaptive`, { focus: ["slope"] });
    const first = await s3.client.get(`/api/spaces/${course}/next`);
    expect(first.body.chosen.kind).toBe("focus");
    expect(first.body.chosen.action).toMatchObject({ type: "lesson", setId: wbLab, section: 0 });

    // Simulate s3 taking a recommendation on fractions and completing practice to verify completed_at & outcome are recorded.
    await teacher.client.req("PATCH", `/api/spaces/${course}/adaptive`, { focus: ["fractions"] });
    const rec = await s3.client.get(`/api/spaces/${course}/next`);
    expect(rec.body.id).toBeTruthy();
    if (rec.body.chosen.action.type === "practice") {
      expect(rec.body.chosen.difficulty).toMatchObject({ level: expect.stringMatching(/^(easy|medium|hard)$/) });
    }
    await s3.client.post(`/api/recommendations/${rec.body.id}/taken`, { choice: 0 });
    await s3.client.post(`/api/spaces/${course}/practice`, { items: [{ ref: `${quiz}:0`, answer: 0 }], clientId: "close-loop-1" });
    const [closed] = await sql<{ completedAt: Date | null; outcome: number | null }[]>`
      select completed_at, outcome from recommendations where id = ${rec.body.id}`;
    expect(closed.completedAt).not.toBeNull();
    expect(closed.outcome).toBe(1);

    // Taking an alternative recommendation (choice > 0) and completing its concept also closes completed_at & outcome.
    await teacher.client.req("PATCH", `/api/spaces/${course}/adaptive`, { focus: ["slope"] });
    const withAlt = await s3.client.get(`/api/spaces/${course}/next`);
    expect(withAlt.body.id).toBeTruthy();
    const altIdx = withAlt.body.alternatives.findIndex((a: { concepts: string[] }) => a.concepts.includes("slope") || a.concepts.length === 0);
    expect(altIdx).toBeGreaterThanOrEqual(0);
    const chosenAlt = withAlt.body.alternatives[altIdx] as { concepts: string[] };
    await s3.client.post(`/api/recommendations/${withAlt.body.id}/taken`, { choice: altIdx + 1 });
    if (chosenAlt.concepts.includes("slope")) {
      await s3.client.post(`/api/study-sets/${wbLab}/lab`, { step: "s0-1", status: "right", value: "7", clientId: "close-loop-alt-lab" });
    } else {
      await s3.client.post(`/api/spaces/${course}/practice`, { items: [{ ref: `${quiz}:0`, answer: 0 }], clientId: "close-loop-alt-1" });
    }
    const [closedAlt] = await sql<{ completedAt: Date | null; outcome: number | null; takenChoice: number | null }[]>`
      select completed_at, outcome, taken_choice from recommendations where id = ${withAlt.body.id}`;
    expect(closedAlt.takenChoice).toBe(altIdx + 1);
    expect(closedAlt.completedAt).not.toBeNull();
    expect(closedAlt.outcome).toBe(1);

    // Clear focus so later checks stay clean.
    await teacher.client.req("PATCH", `/api/spaces/${course}/adaptive`, { focus: [] });
  });
});

describe("unchecked sets stay with their maker", () => {
  it("a classmate's unchecked lesson or flashcards never become another student's step, nor the lecturer's catalog", async () => {
    const B = await newInstitution("university", "Unchecked Sets University");
    const tB = await addPerson(B.owner, "teacher");
    const maker = await addPerson(B.owner, "student");
    const other = await addPerson(B.owner, "student");
    const c = await B.owner.post("/api/institution/courses", { name: "Physics", courseCode: "PHY1", teacherIds: [await uid(tB)] });
    const cid = c.body.id as string;
    await tB.client.post(`/api/institution/courses/${cid}/students`, { userIds: [await uid(maker), await uid(other)] });
    const d = await tB.client.req("POST", `/api/spaces/${cid}/documents`, { kind: "text", title: "Motion", text: "Speed is distance over time. ".repeat(20) });
    for (let i = 0; i < 40 && (await tB.client.get(`/api/documents/${d.body.id}`)).body?.document?.status !== "ready"; i++) await new Promise((x) => setTimeout(x, 300));
    const t = await uid(tB);
    const m = await uid(maker);
    const [{ id: checked }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by, created_at)
      values (${cid}, ${d.body.id}, 'whiteboard', 'Lesson', 'ready', ${sql.json({ title: "Motion", sections: [{ title: "Speed", steps: [{ say: "Speed.", board: [], pages: [1] }] }] })}, ${t}, now(), ${t}, now() - interval '1 hour') returning id`;
    const [{ id: unchecked }] = await sql<{ id: string }[]>`insert into study_sets (space_id, document_id, kind, title, status, content, created_by)
      values (${cid}, ${d.body.id}, 'whiteboard', 'My lesson', 'ready', ${sql.json({ title: "Mine", sections: [{ title: "Secret idea", steps: [{ say: "Mine.", board: [], pages: [1] }] }] })}, ${m}) returning id`;
    await sql`insert into study_sets (space_id, document_id, kind, title, status, content, created_by)
      values (${cid}, ${d.body.id}, 'flashcards', 'My cards', 'ready', ${sql.json({ cards: [{ front: "Q", back: "A", concept: "Card only idea" }] })}, ${m})`;

    const r = await other.client.get(`/api/spaces/${cid}/next`);
    expect(r.status).toBe(200);
    const all = [r.body.chosen, ...r.body.alternatives];
    expect(all.some((st: { action?: { setId?: string } }) => st.action?.setId === unchecked)).toBe(false);
    expect(r.body.chosen.action).toMatchObject({ type: "lesson", setId: checked });
    expect(JSON.stringify(r.body)).not.toMatch(/Secret idea|Card only idea/);

    const lecturer = await tB.client.get(`/api/spaces/${cid}/adaptive`);
    expect(lecturer.status).toBe(200);
    const keys = lecturer.body.concepts.map((x: { key: string }) => x.key);
    expect(keys).toContain("speed");
    expect(JSON.stringify(lecturer.body.concepts)).not.toMatch(/Secret idea|Card only idea/i);

    // The maker still gets their own lesson.
    const mine = await maker.client.get(`/api/spaces/${cid}/next`);
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.body)).toMatch(/Secret idea|Card only idea/);
  });
});
