import { describe, expect, it } from "vitest";
import {
  busiestDay, buildIdeas, classWeekCsv, commonMistakes, daysBetween, DEFINITIONS, HELP_RULE, HELP_RULE_TEXT, helpReasons, institutionWeekCsv,
  mergeDays, practiceHref, rankIdeas, rankTopics, safeMistakeText, studentsNeedingHelp, weekOf, weekWindow, windowLabel,
  type ClassWeek, type IdeaCounts, type StudentSignals,
} from "@/lib/classview";
import { studentViewText } from "@/lib/privacy/view-text";
import { MOCK_HIDDEN_MISTAKE, MOCK_REVEALED_FALLBACK } from "@/lib/memory/core";

const NOW = new Date("2026-12-31T10:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

describe("week window", () => {
  it("is the last 7 days, with the 7 days before it", () => {
    const w = weekWindow(NOW);
    expect(w.end).toBe("2026-12-31T10:00:00.000Z");
    expect(w.start).toBe("2026-12-24T10:00:00.000Z");
    expect(w.previousStart).toBe("2026-12-17T10:00:00.000Z");
    expect(w.days).toBe(7);
  });
  it("puts the edges in the right week", () => {
    const w = weekWindow(NOW);
    expect(weekOf(w.start, w)).toBe("this"); // start is inclusive
    expect(weekOf(new Date(Date.parse(w.start) - 1), w)).toBe("last");
    expect(weekOf(w.previousStart, w)).toBe("last");
    expect(weekOf(new Date(Date.parse(w.previousStart) - 1), w)).toBeNull();
    expect(weekOf(w.end, w)).toBeNull(); // end is exclusive
    expect(weekOf(daysAgo(3), w)).toBe("this");
  });
  it("has a readable label in the app's time zone", () => {
    expect(windowLabel({ ...weekWindow(NOW), timeZone: "Africa/Kigali" })).toBe("24 Dec – 31 Dec 2026");
  });
  it("counts whole days", () => {
    expect(daysBetween(daysAgo(9.5), NOW)).toBe(9);
    expect(daysBetween(NOW, daysAgo(2))).toBe(0);
  });
});

const student = (over: Partial<StudentSignals> = {}): StudentSignals => ({
  id: over.id ?? "s1", name: "Aline", joinedAt: daysAgo(30), lastActiveAt: daysAgo(1), mastery: 0.8, markedAnswers: 20, recentMarks: [0.9, 0.8], ...over,
});

describe("falling-behind rule", () => {
  it("lists nobody who is active, strong and passing", () => {
    expect(helpReasons(student(), NOW)).toEqual([]);
  });
  it("no activity for 7+ days", () => {
    expect(helpReasons(student({ lastActiveAt: daysAgo(9) }), NOW)).toEqual([{ code: "inactive", text: "No activity in 9 days" }]);
    expect(helpReasons(student({ lastActiveAt: daysAgo(7) }), NOW).map((r) => r.code)).toEqual(["inactive"]);
    expect(helpReasons(student({ lastActiveAt: daysAgo(6.9) }), NOW)).toEqual([]);
  });
  it("never active since joining", () => {
    expect(helpReasons(student({ lastActiveAt: null, joinedAt: daysAgo(12) }), NOW)).toEqual([{ code: "inactive", text: "No activity since joining 12 days ago" }]);
  });
  it("leaves out inactivity for students who joined in the last 7 days", () => {
    expect(helpReasons(student({ lastActiveAt: null, joinedAt: daysAgo(7) }), NOW)).toEqual([]);
    expect(helpReasons(student({ lastActiveAt: null, joinedAt: daysAgo(3) }), NOW)).toEqual([]);
    expect(helpReasons(student({ lastActiveAt: null, joinedAt: daysAgo(8) }), NOW)).toHaveLength(1);
  });
  it("mastery below 45% needs at least 5 marked answers", () => {
    expect(helpReasons(student({ mastery: 0.38 }), NOW)).toEqual([{ code: "mastery", text: "Mastery 38%" }]);
    expect(helpReasons(student({ mastery: 0.38, markedAnswers: 4 }), NOW)).toEqual([]);
    expect(helpReasons(student({ mastery: 0.38, markedAnswers: HELP_RULE.minMarkedAnswers }), NOW)).toHaveLength(1);
    expect(helpReasons(student({ mastery: 0.45 }), NOW)).toEqual([]);
    expect(helpReasons(student({ mastery: null }), NOW)).toEqual([]);
  });
  it("average of the last 3 tests below 50%", () => {
    expect(helpReasons(student({ recentMarks: [0.4, 0.5, 0.3] }), NOW)).toEqual([{ code: "tests", text: "Last 3 tests average 40%" }]);
    expect(helpReasons(student({ recentMarks: [0.2] }), NOW)).toEqual([{ code: "tests", text: "Last test 20%" }]);
    // Only the newest 3 count: an old fail doesn't keep them on the list.
    expect(helpReasons(student({ recentMarks: [0.6, 0.6, 0.6, 0] }), NOW)).toEqual([]);
    expect(helpReasons(student({ recentMarks: [0.5, 0.5] }), NOW)).toEqual([]);
    expect(helpReasons(student({ recentMarks: [] }), NOW)).toEqual([]);
  });
  it("gives every reason that applies, in a fixed order", () => {
    const r = helpReasons(student({ lastActiveAt: daysAgo(10), mastery: 0.3, recentMarks: [0.1, 0.2, 0.3] }), NOW);
    expect(r.map((x) => x.code)).toEqual(["inactive", "mastery", "tests"]);
  });
  it("orders by most reasons, then by name, and is never a ranking by marks", () => {
    const list = studentsNeedingHelp(
      [
        student({ id: "a", name: "Zawadi", mastery: 0.1 }),
        student({ id: "b", name: "bosco", lastActiveAt: daysAgo(8), mastery: 0.4 }),
        student({ id: "c", name: "Aline", mastery: 0.44 }),
        student({ id: "d", name: "Claude", mastery: 0.9 }),
        student({ id: "e", name: "Aline", recentMarks: [0.1] }),
      ],
      NOW,
    );
    expect(list.map((s) => s.id)).toEqual(["b", "c", "e", "a"]);
    expect(list[0].reasons.map((r) => r.text)).toEqual(["No activity in 8 days", "Mastery 40%"]);
    expect(list.every((s) => s.email === undefined)).toBe(true);
  });
  it("adds emails only when asked", () => {
    const list = studentsNeedingHelp([student({ mastery: 0.1, email: "a@x.rw" })], NOW, true);
    expect(list[0].email).toBe("a@x.rw");
  });
  it("states the rule in plain words with the same numbers", () => {
    expect(HELP_RULE_TEXT).toContain("7 days or more");
    expect(HELP_RULE_TEXT).toContain("below 45%");
    expect(HELP_RULE_TEXT).toContain("at least 5 marked answers");
    expect(HELP_RULE_TEXT).toContain("below 50% on their last 3 tests");
  });
});

const idea = (key: string, wrong: number, students: number, over: Partial<IdeaCounts> = {}): IdeaCounts => ({ key, label: key, wrong, students, repeat: 0, wrongLastWeek: 0, ...over });

describe("top misunderstood ideas", () => {
  it("takes the 5 with most wrong answers, ignoring ideas with none this week", () => {
    const rows = [idea("a", 3, 1), idea("b", 9, 2), idea("c", 1, 1), idea("d", 4, 4), idea("e", 6, 1), idea("f", 2, 2), idea("g", 0, 0, { wrongLastWeek: 8 })];
    expect(rankIdeas(rows).map((r) => r.key)).toEqual(["b", "e", "d", "a", "f"]);
  });
  it("breaks ties by students affected, then by label", () => {
    const rows = [idea("x", 4, 1, { label: "Osmosis" }), idea("y", 4, 3, { label: "Zebra" }), idea("z", 4, 1, { label: "algebra" })];
    expect(rankIdeas(rows).map((r) => r.key)).toEqual(["y", "z", "x"]);
  });
  it("shows the change against last week and the common mistake", () => {
    const out = buildIdeas(
      "sp",
      [idea("fractions", 5, 3, { wrongLastWeek: 2, repeat: 1 }), idea("ratios", 2, 2)],
      [
        { key: "fractions", text: 'Chose "2/5" instead of "1/2".', students: 2 },
        { key: "fractions", text: 'Said true when it is false.', students: 1 },
      ],
      new Set(["fractions"]),
    );
    expect(out[0]).toMatchObject({ key: "fractions", change: 3, isNew: false, misconception: { text: 'Chose "2/5" instead of "1/2".', students: 2 } });
    expect(out[0].practiceHref).toBe(practiceHref("sp", "fractions"));
    expect(out[1]).toMatchObject({ key: "ratios", change: 2, isNew: true, misconception: null, practiceHref: null });
  });
  it("picks the common mistake by students, then the shorter text", () => {
    const m = commonMistakes([
      { key: "k", text: 'Chose "a longer option" instead of "b".', students: 2 },
      { key: "k", text: "Said true when it is false.", students: 2 },
      { key: "k", text: "Didn't remember this flashcard.", students: 1 },
      { key: "j", text: "  ", students: 5 },
    ]);
    expect(m.get("k")).toEqual({ text: "Said true when it is false.", students: 2 });
    expect(m.has("j")).toBe(false);
  });
  it("adds together typed answers that read the same once the student's words are dropped", () => {
    const m = commonMistakes([
      { key: "k", text: 'Wrote "two sixths" instead of "1/3".', students: 1 },
      { key: "k", text: 'Wrote "my friend said 0.3" instead of "1/3".', students: 1 },
      { key: "k", text: 'Chose "1/6" instead of "1/3".', students: 1 },
    ]);
    expect(m.get("k")).toEqual({ text: 'Wrote a different answer instead of "1/3".', students: 2 });
  });
  it("never shows the AI's feedback on a written answer, which can quote the student", () => {
    const m = commonMistakes([{ key: "k", text: "You wrote that your mum Alice thinks cells are alive, but the question asked about energy.", students: 3 }]);
    expect(m.has("k")).toBe(false);
  });
  it("builds a practice link that targets one idea", () => {
    expect(practiceHref("abc", "cell division")).toBe("/app/spaces/abc/practice?concepts=cell+division&n=5");
  });
});

describe("AI use", () => {
  it("finds the busiest day, the more recent one on a tie", () => {
    const days = mergeDays([{ day: "2026-12-28", n: 3 }, { day: "2026-12-29", n: 1 }], [{ day: "2026-12-29", n: 2 }, { day: "2026-12-30", n: 0 }]);
    expect(days).toEqual([{ day: "2026-12-28", actions: 3 }, { day: "2026-12-29", actions: 3 }, { day: "2026-12-30", actions: 0 }]);
    expect(busiestDay(days)).toEqual({ day: "2026-12-29", actions: 3 });
    expect(busiestDay([{ day: "2026-12-30", actions: 0 }])).toBeNull();
  });
  it("ranks topics by students, then by how often", () => {
    const t = rankTopics([
      { key: "a", label: "A", students: 1, times: 9 },
      { key: "b", label: "B", students: 2, times: 2 },
      { key: "c", label: "C", students: 2, times: 5 },
    ]);
    expect(t.map((x) => x.key)).toEqual(["c", "b", "a"]);
  });
});

function sampleWeek(): ClassWeek {
  const w = weekWindow(NOW);
  return {
    spaceId: "sp", spaceName: "=HYPERLINK(\"x\")", window: { ...w, label: windowLabel(w) },
    ideas: buildIdeas("sp", [idea("k", 2, 1, { label: "+cmd" })], [{ key: "k", text: 'Chose "@SUM(1)" instead of "=2".', students: 1 }], null),
    help: { rule: HELP_RULE_TEXT, note: "note", students: [{ id: "u", name: "-Eve", email: "eve@x.rw", reasons: [{ code: "mastery", text: "Mastery 10%" }] }] },
    aiUse: {
      enrolled: 3, tutorQuestions: 4, tutorQuestionsLastWeek: 1, studentsUsingTutor: 2, studentsUsingTutorLastWeek: 1, markedAnswers: 7,
      lessonsUsed: 1, quizAttempts: 2, practiceRounds: 1, examAttempts: 1, busiestDay: { day: "2026-12-30", actions: 5 }, topics: [{ key: "t", label: "=1+1", students: 1, times: 1 }],
    },
    definitions: DEFINITIONS,
  };
}

describe("safe mistake text", () => {
  it("keeps the app's own descriptions", () => {
    for (const t of [
      'Chose "Mitosis" instead of "Meiosis".',
      'Chose "Mitosis" instead of "Meiosis". Mitosis makes two identical cells.',
      'Also picked "A" and missed "B".',
      'Missed "B", "C".',
      "Said false when it is true.",
      'Left it blank; the answer is "ATP".',
      "Left it blank; it is true.",
      "Didn't remember this flashcard.",
      "Code passed 2 of 5 tests in the lab.",
      MOCK_HIDDEN_MISTAKE,
      MOCK_REVEALED_FALLBACK,
    ]) expect(safeMistakeText(t)).toBe(t);
  });
  it("drops what the student typed and keeps the right answer", () => {
    expect(safeMistakeText('Wrote "call me on 0788 123 456" instead of "ATP".')).toBe('Wrote a different answer instead of "ATP".');
    expect(safeMistakeText('Wrote "x" instead of "y" instead of "ATP".')).toBe('Wrote a different answer instead of "ATP".');
    expect(safeMistakeText("Got my name is Eve instead of 12 m in the graph lab.")).toBe("Got a different answer instead of 12 m in the graph lab.");
    expect(safeMistakeText("Got no answer instead of 4 in the spreadsheet lab.")).toBe("Got a different answer instead of 4 in the spreadsheet lab.");
  });
  it("hides any other text", () => {
    expect(safeMistakeText("The answer mixed up speed and velocity, as the student said: 'I hate physics'.")).toBeNull();
    expect(safeMistakeText("")).toBeNull();
    expect(safeMistakeText(null)).toBeNull();
  });
});

describe("CSV", () => {
  it("keeps negative numbers as numbers", () => {
    const week = sampleWeek();
    week.ideas = buildIdeas("sp", [idea("k", 1, 1, { label: "Cells", wrongLastWeek: 4 })], [], null);
    const csv = classWeekCsv(week, { withEmail: false });
    expect(csv).toContain("\nCells,1,1,0,4,-3,,\n");
    expect(csv).not.toContain("'-3");
  });
  it("has three sections with headers and guards against formulas", () => {
    const csv = classWeekCsv(sampleWeek(), { withEmail: false });
    expect(csv).toContain("Section 1: Most misunderstood ideas");
    expect(csv).toContain("Section 2: Students who need help");
    expect(csv).toContain("Section 3: AI use");
    expect(csv).toContain("idea,wrong_answers,students,repeat_mistakes");
    expect(csv).toContain("\nname,reasons\n");
    expect(csv).not.toContain("eve@x.rw");
    for (const cell of csv.split(/[\n,]/)) expect(cell.replace(/^"/, "")).not.toMatch(/^[=+\-@]/);
    expect(csv).toContain("'-Eve");
  });
  it("adds the email column only for export rights", () => {
    const csv = classWeekCsv(sampleWeek(), { withEmail: true });
    expect(csv).toContain("\nname,email,reasons\n");
    expect(csv).toContain("eve@x.rw");
  });
  it("institution CSV is one table, one row per course", () => {
    const w = weekWindow(NOW);
    const csv = institutionWeekCsv({
      window: { ...w, label: "" }, rule: HELP_RULE_TEXT,
      courses: [{ id: "1", name: "=Bio", courseCode: null, department: "Science", ideas: [{ key: "k", label: "Cells", wrong: 3, students: 2, change: 1 }], needingHelp: 2, aiUse: { ...sampleWeek().aiUse } }],
    });
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0].startsWith("course,code,department")).toBe(true);
    expect(lines[1].startsWith("'=Bio,,Science,")).toBe(true);
  });
});

describe("activity log text", () => {
  it("reads the new view kind in plain words", () => {
    expect(studentViewText({ what: "class this week" }, { spaceName: "Biology" })).toBe("viewed this week's summary and the students who need help in Biology");
  });
});
