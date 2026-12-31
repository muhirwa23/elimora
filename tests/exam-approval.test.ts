// Lecturer review of exam questions, REB topic tags, marks and the mark scheme, and timed mock exams (pure logic).
import { describe, expect, it } from "vitest";
import { questionSchema, quizSchema, type Question } from "../src/lib/study/schemas";
import {
  applyQuestionEdit,
  cleanTopic,
  gradeObjective,
  isSchoolCourse,
  marksOf,
  mockFeedbackAt,
  mockFeedbackHidden,
  questionProblem,
  settleGenerated,
  shareProblem,
  uncheckedCount,
} from "../src/lib/study/exam";
import { hideMockResults, markScheme, redactQuestion, topicAverages, withoutReviewTick } from "../src/lib/study/grading";
import { examTopicRules, replaceQuestionRequest } from "../src/lib/study/prompts";

const base = { explanation: "Because.", concept: "Cells", pages: [1], difficulty: "easy" as const };
const mcq = (o: Partial<Question> = {}) => questionSchema.parse({ type: "mcq", prompt: "Pick B", options: ["A", "B", "C"], answer: 1, ...base, ...o });
const multi = (o: Partial<Question> = {}) => questionSchema.parse({ type: "multi", prompt: "Pick A and C", options: ["A", "B", "C", "D"], answers: [0, 2], ...base, ...o });
const tf = (o: Partial<Question> = {}) => questionSchema.parse({ type: "tf", prompt: "True?", answer: true, ...base, ...o });
const fill = (o: Partial<Question> = {}) => questionSchema.parse({ type: "fill", prompt: "The ____ makes ATP.", answer: "mitochondrion", accept: ["mitochondria", "Mitochondrion"], ...base, ...o });
const free = (o: Partial<Question> = {}) =>
  questionSchema.parse({ type: "free", prompt: "Explain.", modelAnswer: "It does X.", keyPoints: ["X", "Y"], marks: 4, ...base, ...o });

describe("question schema: optional marks, topic and review tick", () => {
  it("keeps old questions exactly as they were (no new fields appear)", () => {
    const q = mcq();
    expect(q).not.toHaveProperty("marks");
    expect(q).not.toHaveProperty("topic");
    expect(q).not.toHaveProperty("reviewed");
    expect(free().marks).toBe(4);
    expect(questionSchema.parse({ type: "free", prompt: "p", modelAnswer: "m", keyPoints: ["k"] }).marks).toBe(4);
  });

  it("accepts marks on every type, a trimmed topic and a boolean tick", () => {
    for (const q of [mcq({ marks: 3 } as never), multi({ marks: 2 } as never), tf({ marks: 2 } as never), fill({ marks: 5 } as never)]) expect(q.marks).toBeGreaterThan(1);
    const q = mcq({ topic: "  Unit 3: Cell structure  ", reviewed: false } as never);
    expect(q.topic).toBe("Unit 3: Cell structure");
    expect(q.reviewed).toBe(false);
  });

  it("drops bad values instead of failing the whole question", () => {
    const q = questionSchema.parse({ type: "tf", prompt: "p", answer: true, marks: -2, topic: 7, reviewed: "yes" });
    expect(q.marks).toBeUndefined();
    expect(q.topic).toBeUndefined();
    expect(q.reviewed).toBeUndefined();
    expect(questionSchema.parse({ type: "tf", prompt: "p", answer: true, topic: "   " }).topic).toBeUndefined();
  });

  it("leaves study-set quizzes working", () => {
    expect(quizSchema.parse({ questions: [{ type: "mcq", prompt: "p", options: ["a", "b"], answer: 0 }] }).questions).toHaveLength(1);
  });
});

describe("grading with marks", () => {
  it("gives 1 mark per objective question when none is set, exactly as before", () => {
    expect(gradeObjective(mcq(), 1)).toMatchObject({ correct: true, score: 1, max: 1 });
    expect(gradeObjective(mcq(), 0)).toMatchObject({ correct: false, score: 0, max: 1 });
    expect(gradeObjective(multi(), [0])).toMatchObject({ correct: false, score: 0.5, max: 1 });
    expect(gradeObjective(tf(), true)).toMatchObject({ score: 1, max: 1 });
    expect(gradeObjective(fill(), "Mitochondria")).toMatchObject({ correct: true, score: 1, max: 1 });
    expect(gradeObjective(free(), "x")).toBeNull();
  });

  it("scales the score by the question's marks", () => {
    expect(gradeObjective(mcq({ marks: 3 } as never), 1)).toMatchObject({ score: 3, max: 3 });
    expect(gradeObjective(multi({ marks: 4 } as never), [0])).toMatchObject({ score: 2, max: 4 });
    expect(gradeObjective(multi({ marks: 4 } as never), [0, 1])).toMatchObject({ score: 0, max: 4 });
    expect(gradeObjective(tf({ marks: 2 } as never), false)).toMatchObject({ score: 0, max: 2 });
    expect(gradeObjective(fill({ marks: 2 } as never), "mitochondrion")).toMatchObject({ score: 2, max: 2 });
    expect(marksOf(free({ marks: 6 }))).toBe(6);
    expect(marksOf(tf())).toBe(1);
  });
});

describe("what students see", () => {
  it("strips answers and the review tick, and keeps the topic and marks", () => {
    const r = redactQuestion(free({ topic: "Unit 2: Respiration", reviewed: true } as never));
    expect(r).not.toHaveProperty("reviewed");
    expect(r).not.toHaveProperty("modelAnswer");
    expect(r).not.toHaveProperty("keyPoints");
    expect(r).not.toHaveProperty("explanation");
    expect(r).toMatchObject({ topic: "Unit 2: Respiration", marks: 4, concept: "Cells" });
    const m = redactQuestion(mcq({ reviewed: false, marks: 2 } as never));
    expect(m).not.toHaveProperty("answer");
    expect(m).not.toHaveProperty("reviewed");
    expect(m.marks).toBe(2);
    const after = withoutReviewTick(fill({ reviewed: true } as never));
    expect(after).not.toHaveProperty("reviewed");
    expect(after).toHaveProperty("answer", "mitochondrion");
  });
});

describe("review before sharing", () => {
  it("counts unchecked questions; older questions with no tick count as checked", () => {
    expect(uncheckedCount([mcq({ reviewed: false } as never), tf({ reviewed: true } as never), fill()])).toBe(1);
    expect(uncheckedCount(null)).toBe(0);
  });

  it("explains in plain words why an exam can't be shared yet", () => {
    expect(shareProblem({ status: "running", questions: null })).toMatch(/still being prepared/);
    expect(shareProblem({ status: "ready", questions: [] })).toMatch(/no questions/);
    expect(shareProblem({ status: "ready", questions: [mcq({ reviewed: false } as never), tf({ reviewed: false } as never), fill({ reviewed: true } as never)] })).toBe(
      "Check every question before you share the exam. 2 of 3 are still unchecked.",
    );
    expect(shareProblem({ status: "ready", questions: [mcq({ reviewed: false } as never)] })).toMatch(/1 of 1 is still unchecked/);
    expect(shareProblem({ status: "ready", questions: [mcq({ reviewed: true } as never)] })).toBeNull();
  });

  it("leaves generated questions of a lecturer's exam unchecked, and a learner's practice exam with no tick", () => {
    const qs = [mcq(), tf({ reviewed: true } as never)];
    expect(settleGenerated(qs, { review: true, syllabus: "" }).map((q) => q.reviewed)).toEqual([false, false]);
    expect(settleGenerated(qs, { review: false, syllabus: "" }).every((q) => !("reviewed" in q))).toBe(true);
  });

  it("validates an edit with the same schema, keeps the type and ticks it as checked", () => {
    const qs = [mcq({ reviewed: false } as never), tf()];
    const next = applyQuestionEdit(qs, 0, { ...qs[0], prompt: "Pick the letter B", topic: "Unit 1: Letters", marks: 2 });
    expect(next[0]).toMatchObject({ prompt: "Pick the letter B", topic: "Unit 1: Letters", marks: 2, reviewed: true });
    expect(next[1]).toBe(qs[1]);
    expect(qs[0].prompt).toBe("Pick B"); // not changed in place
    expect(() => applyQuestionEdit(qs, 0, { ...tf(), prompt: "now a tf" })).toThrow(/type can't be changed/);
    expect(() => applyQuestionEdit(qs, 0, { ...qs[0], answer: 7 })).toThrow(/correct option/);
    expect(() => applyQuestionEdit(qs, 0, { type: "mcq", prompt: "p", options: ["only one"], answer: 0 })).toThrow();
    expect(() => applyQuestionEdit(qs, 5, qs[0])).toThrow(/isn't in this exam/);
  });

  it("names what is wrong with an answer key", () => {
    expect(questionProblem(mcq({ options: ["A", " "] } as never))).toMatch(/every option/);
    expect(questionProblem(multi({ answers: [9] } as never))).toMatch(/every correct option/);
    expect(questionProblem(fill({ answer: " " } as never))).toMatch(/expected answer/);
    expect(questionProblem(free({ modelAnswer: "" }))).toMatch(/model answer/);
    expect(questionProblem(free())).toBeNull();
  });
});

describe("REB topics", () => {
  it("knows a school course", () => {
    expect(isSchoolCourse("school", null)).toBe(true);
    expect(isSchoolCourse("university", "S5")).toBe(true);
    expect(isSchoolCourse("university", "Senior 6 MCB")).toBe(true);
    expect(isSchoolCourse("university", "Year 2")).toBe(false);
    expect(isSchoolCourse(null, null)).toBe(false);
  });

  it("never keeps a unit number the syllabus doesn't show", () => {
    const syllabus = "Unit 3: Cell structure and function. Unit 4: Respiration.";
    expect(cleanTopic("Unit 3: Cell structure and function", syllabus)).toBe("Unit 3: Cell structure and function");
    expect(cleanTopic("Unit 7: Cell structure", syllabus)).toBe("Cell structure");
    expect(cleanTopic("Unit 7: Respiration", "")).toBe("Respiration");
    expect(cleanTopic("Unit 7", "")).toBeUndefined();
    expect(cleanTopic("Photosynthesis", "")).toBe("Photosynthesis");
    expect(cleanTopic("  ", syllabus)).toBeUndefined();
    expect(settleGenerated([mcq({ topic: "Unit 9: Cells" } as never)], { review: false, syllabus: "" })[0].topic).toBe("Cells");
  });

  it("asks for topics only for school courses, from the syllabus when there is one", () => {
    expect(examTopicRules({ school: false })).toBe("");
    const noSyl = examTopicRules({ school: true });
    expect(noSyl).toMatch(/"topic"/);
    expect(noSyl).toMatch(/Never invent unit numbers/);
    const withSyl = examTopicRules({ school: true, syllabus: "Unit 3: Cells" });
    expect(withSyl).toMatch(/SYLLABUS/);
    expect(withSyl).toMatch(/Unit 3: Cells/);
    expect(withSyl).toMatch(/only if the syllabus itself shows/);
  });

  it("asks for one replacement of the same type and concept that repeats none", () => {
    const p = replaceQuestionRequest({ type: "mcq", concept: "Cells", difficulty: "easy", marks: 2, avoid: ["Pick B"] });
    expect(p).toMatch(/exactly 1 new question of type "mcq" on the concept "Cells"/);
    expect(p).toMatch(/- Pick B/);
    expect(p).toMatch(/worth 2 marks/);
  });

  it("averages the class per topic, leaving out answers waiting for the teacher", () => {
    const qs = [mcq({ topic: "Cells" } as never), tf({ topic: "Cells" } as never), free({ topic: "Energy" }), fill()];
    const out = topicAverages(qs, [
      { results: { results: [{ score: 1, max: 1 }, { score: 0, max: 1 }, { score: 2, max: 4 }, { score: 1, max: 1 }] } },
      { results: { results: [{ score: 1, max: 1 }, { score: 1, max: 1 }, { score: 0, max: 4, pending: true }, { score: 0, max: 1 }] } },
      { results: { results: [{ score: 1, max: 1 }] } }, // doesn't line up with the questions: skipped
      { results: null },
    ]);
    expect(out).toEqual([
      { topic: "Energy", percent: 50, answers: 1 },
      { topic: "Cells", percent: 75, answers: 4 },
    ]);
  });
});

describe("mark scheme", () => {
  it("lists every answer, accepted answer, key point and mark, with the total", () => {
    const { rows, total } = markScheme([mcq({ topic: "Cells" } as never), multi({ marks: 2 } as never), tf(), fill(), free()]);
    expect(total).toBe(1 + 2 + 1 + 1 + 4);
    expect(rows[0]).toMatchObject({ number: 1, answer: "B. B", marks: 1, topic: "Cells" });
    expect(rows[1]).toMatchObject({ answer: "A. A; C. C", marks: 2 });
    expect(rows[2].answer).toBe("True");
    expect(rows[3]).toMatchObject({ answer: "mitochondrion", accepted: ["mitochondria"] });
    expect(rows[4]).toMatchObject({ answer: "It does X.", keyPoints: ["X", "Y"], marks: 4 });
    expect(rows[1]).not.toHaveProperty("topic");
  });
});

describe("timed mock mode", () => {
  const start = "2026-12-31T08:00:00Z";
  const t = (iso: string) => new Date(iso).getTime();
  it("hides feedback until the attempt's own time is up (hand-in early or not)", () => {
    const s = { mock: true, timeLimitMinutes: 30 };
    expect(mockFeedbackHidden(s, start, t("2026-12-31T08:10:00Z"))).toBe(true);
    expect(mockFeedbackHidden(s, start, t("2026-12-31T08:30:01Z"))).toBe(false);
    expect(mockFeedbackAt(s, start)).toBe("2026-12-31T08:30:00.000Z");
    expect(mockFeedbackHidden({ timeLimitMinutes: 30 }, start, t("2026-12-31T08:10:00Z"))).toBe(false);
    expect(mockFeedbackHidden({ mock: true, timeLimitMinutes: null }, start, t("2026-12-31T08:10:00Z"))).toBe(false);
    expect(mockFeedbackAt({ mock: false, timeLimitMinutes: 30 }, start)).toBeNull();
  });

  it("keeps the total but removes per-question results while hidden", () => {
    const hidden = hideMockResults({ results: [{ score: 1 }], weakConcepts: [{ concept: "Cells" }], score: 1, maxScore: 2, late: false }, "2026-12-31T08:30:00.000Z");
    expect(hidden).toEqual({ results: [], weakConcepts: [], score: 1, maxScore: 2, late: false, feedbackHidden: true, feedbackAt: "2026-12-31T08:30:00.000Z" });
    expect(hideMockResults(null, null)).toBeNull();
  });
});
