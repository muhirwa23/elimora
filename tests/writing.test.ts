import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const complete = vi.fn();
const completeJson = vi.fn();
vi.mock("@/lib/ai/provider", () => ({
  complete: (...a: unknown[]) => complete(...(a as [])),
  completeJson: (...a: unknown[]) => completeJson(...(a as [])),
}));

import { WRITING_SQL } from "@/lib/schema-0026";
import {
  addStageSeconds, checkComments, offeredText, outlineText, paragraphs, pastedFromOwn, versionsToDrop, wordCount, writesForStudent,
} from "@/lib/writing/text";
import { coachReply, feedbackRound } from "@/lib/writing/coach";
import { coachInput, saveInput, submitInput, taskInput } from "@/lib/writing/schemas";
import { tutorSystemPrompt } from "@/lib/tutor";

const provider = { defaultModel: "m" } as never;
const meta = { institutionId: null, userId: "u" };
const task = { title: "Enzymes and heat", instructions: "Explain how temperature changes enzyme activity, using the lab results.", kind: "essay" as const, minWords: 300, maxWords: 800, rubric: [{ id: "c1", name: "Uses evidence", levels: [] }] };
const work = { restatement: "I must explain why enzymes work faster when warm and stop when too hot.", outline: [{ text: "Rate rises with heat", children: ["lab table 1"] }], body: "Enzymes speed up reactions.\n\nAt high heat they denature and stop working." };

beforeEach(() => {
  complete.mockReset();
  completeJson.mockReset();
});

describe("migration 0026", () => {
  it("matches the SQL file", () => {
    expect(WRITING_SQL).toBe(fs.readFileSync("db/migrations/0026_writing.sql", "utf8"));
  });
});

describe("text helpers", () => {
  it("counts words and splits paragraphs on empty lines", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("  one two\nthree  ")).toBe(3);
    expect(paragraphs("First para.\n\n\nSecond\nThird.\n\n")).toEqual(["First para.", "Second", "Third."]);
    expect(outlineText([{ text: "A", children: ["a1", "a2"] }, { text: "B", children: [] }])).toContain("a1");
  });

  it("recognises a paste of the student's own earlier text, not outside text", () => {
    const own = ["Enzymes are proteins that speed up reactions. They have an active site that fits the substrate. High heat changes its shape."];
    expect(pastedFromOwn("Enzymes are proteins that speed up reactions. They have an active site that fits the substrate.", own)).toBe(true);
    expect(pastedFromOwn("Photosynthesis happens in chloroplasts where light energy is captured. Carbon dioxide is fixed into sugar.", own)).toBe(false);
    expect(pastedFromOwn("ENZYMES are proteins, that speed up reactions!", own)).toBe(true);
    expect(pastedFromOwn("anything", [])).toBe(false);
  });

  it("thins saved versions past 60, keeping the newest", () => {
    expect(versionsToDrop(Array.from({ length: 60 }, (_, i) => i + 1))).toEqual([]);
    const seqs = Array.from({ length: 80 }, (_, i) => i + 1);
    const drop = versionsToDrop(seqs);
    const left = seqs.filter((s) => !drop.includes(s));
    expect(left.length).toBeLessThanOrEqual(60);
    expect(left.slice(-40)).toEqual(seqs.slice(-40));
  });

  it("finds text a comment offers to paste and flags it when it isn't the student's own", () => {
    expect(offeredText("What evidence supports this?")).toEqual([]);
    expect(writesForStudent("What evidence from the lab supports this claim?", work.body)).toBe(false);
    expect(writesForStudent('You could write: "Enzymes lose their shape at high temperatures because the bonds break"', work.body)).toBe(true);
    expect(writesForStudent("Try writing: at higher temperatures molecules collide more often, which raises the rate of reaction", work.body)).toBe(true);
    // Quoting the student's own sentence back is fine.
    expect(writesForStudent('Look again at "At high heat they denature and stop working" — what causes it?', work.body)).toBe(false);
  });

  it("keeps only comments whose quote is exact, short and not written for the student", () => {
    const paras = paragraphs(work.body);
    const { kept, dropped } = checkComments([
      { paragraph: 1, quote: "speed up reactions", criterion: "Uses evidence", kind: "question", text: "Which result shows this?" },
      { paragraph: 2, quote: "not in the text", criterion: "", kind: "question", text: "Hmm?" },
      { paragraph: 9, quote: "Enzymes", criterion: "", kind: "praise", text: "Good." },
      { paragraph: 2, quote: "denature", criterion: "", kind: "suggestion", text: "x".repeat(251) },
      { paragraph: 2, quote: "denature", criterion: "", kind: "suggestion", text: 'Rewrite it as "the active site changes shape so the substrate no longer fits at all"' },
    ], paras);
    expect(kept).toHaveLength(1);
    expect(dropped).toBe(4);
  });

  it("caps the seconds added per save", () => {
    expect(addStageSeconds({ draft: 100 }, "draft", 60)).toEqual({ draft: 160 });
    expect(addStageSeconds({}, "plan", 99999)).toEqual({ plan: 600 });
    expect(addStageSeconds({}, "plan", -5)).toEqual({ plan: 0 });
  });
});

describe("inputs", () => {
  const base = { title: "Essay", instructions: "Write an essay on enzymes.", kind: "essay" };
  it("refuses a word range the wrong way round", () => {
    expect(taskInput.safeParse({ ...base, minWords: 500, maxWords: 300 }).success).toBe(false);
    expect(taskInput.safeParse({ ...base, minWords: 300, maxWords: 500 }).success).toBe(true);
  });
  it("needs a device and save number on autosave", () => {
    expect(saveInput.safeParse({ body: "x" }).success).toBe(false);
    expect(saveInput.safeParse({ body: "x", device: "device-123", seq: 1, baseRev: 0 }).success).toBe(true);
    expect(saveInput.safeParse({ stage: "submitted", device: "device-123", seq: 1, baseRev: 0 }).success).toBe(false);
  });
  it("bounds coach messages and reflections", () => {
    expect(coachInput.safeParse({ stage: "draft", message: "" }).success).toBe(false);
    expect(coachInput.safeParse({ stage: "draft", message: "a".repeat(3001) }).success).toBe(false);
    expect(submitInput.safeParse({ reflection: "a".repeat(4001) }).success).toBe(false);
  });
});

describe("coach replies", () => {
  const input = { stage: "draft" as const, task, work, message: "Is my second paragraph clear?", passages: [], history: [] };
  it("returns a plain coaching reply", async () => {
    complete.mockResolvedValueOnce("What happens to the active site when it gets too hot? Which lab result shows it?");
    const r = await coachReply(provider, meta, input);
    expect(r.guarded).toBe(false);
    expect(complete).toHaveBeenCalledTimes(1);
    const sys = complete.mock.calls[0][2][0].content as string;
    expect(sys).toMatch(/never/i);
  });
  it("retries once when the reply writes for the student, then falls back to a safe question", async () => {
    complete.mockResolvedValueOnce('You could write: "At high temperatures the enzyme denatures, so the rate of reaction falls to zero quickly"');
    complete.mockResolvedValueOnce('Try writing: "the hydrogen bonds holding the active site together break apart when heated strongly"');
    const r = await coachReply(provider, meta, input);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(r.guarded).toBe(true);
    expect(r.text).not.toMatch(/hydrogen bonds/);
    expect(r.text.length).toBeGreaterThan(10);
  });
  it("keeps the retried reply when it's clean", async () => {
    complete.mockResolvedValueOnce("word ".repeat(200));
    complete.mockResolvedValueOnce("Which result in your table shows the fall in rate?");
    const r = await coachReply(provider, meta, input);
    expect(r).toEqual({ text: "Which result in your table shows the fall in rate?", guarded: true });
  });
});

describe("feedback rounds", () => {
  it("drops comments that fail the checks and keeps at most two strengths", async () => {
    completeJson.mockResolvedValueOnce({
      strengths: ["Clear opening.", "Good use of terms.", "Third."],
      nextSteps: ["Add evidence.", "Explain denaturing."],
      comments: [
        { paragraph: 1, quote: "speed up reactions", criterion: "Uses evidence", kind: "question", text: "Which lab result shows this?" },
        { paragraph: 2, quote: "made up quote", criterion: "Uses evidence", kind: "question", text: "Why?" },
      ],
    });
    const fb = await feedbackRound(provider, meta, { task, work: { ...work }, passages: [] });
    expect(fb.strengths).toHaveLength(2);
    expect(fb.comments).toHaveLength(1);
    expect(fb.dropped).toBe(1);
  });
});

describe("tutor", () => {
  it("never writes work for the student to hand in", () => {
    const p = tutorSystemPrompt({ name: "Aline" }, { allowOutside: false, spaceName: "Biology", minor: false });
    expect(p).toMatch(/Never write an essay/);
  });
});

describe("the never-writes-for-you check, after review", () => {
  const student = work.body;
  it("catches single quotes, 'here's a thesis', 'a possible opening is' and 'change your opening to'", () => {
    expect(writesForStudent("Try this idea: 'enzymes work best at body temperature and stop working when heated'.", student)).toBe(true);
    expect(writesForStudent("Here's a thesis: temperature controls enzyme activity by changing the shape of the active site", student)).toBe(true);
    expect(writesForStudent("A possible opening is that enzymes are the body's catalysts and heat changes how well they work", student)).toBe(true);
    expect(writesForStudent("Change your opening to enzymes are catalysts whose activity depends on temperature and pH levels", student)).toBe(true);
  });
  it("catches a written-out paragraph with no quotes or lead", () => {
    const essay = "Enzymes are biological catalysts made of protein. At higher temperatures their molecules collide more often, which raises the rate of reaction until the active site changes shape.";
    expect(writesForStudent(essay, student)).toBe(true);
  });
  it("lets coaching through: questions, tips to the student, comments about their writing, apostrophes", () => {
    expect(writesForStudent("What is the main point of this part, in one sentence? Which reading or lab result backs it up?", student)).toBe(false);
    expect(writesForStudent("Look again at your second paragraph and think about which result from your lab table shows the fall in rate.", student)).toBe(false);
    expect(writesForStudent("This paragraph explains the process well and links it to the lab results from the second week.", student)).toBe(false);
    expect(writesForStudent("It's a good start, and the lab's results could help here.", student)).toBe(false);
  });
});

describe("feedback parsing, after review", () => {
  it("drops only the malformed comment, not the whole round", async () => {
    completeJson.mockResolvedValueOnce({
      strengths: ["Clear opening.", 42],
      nextSteps: ["Add evidence."],
      comments: [
        { paragraph: 1, quote: "speed up reactions", criterion: "Uses evidence", kind: "question", text: "Which lab result shows this?" },
        { paragraph: 2, quote: "denature", criterion: "x", kind: "question", text: "y".repeat(700) },
        { paragraph: "two", quote: 5 },
      ],
    });
    const fb = await feedbackRound(provider, meta, { task, work: { ...work }, passages: [] });
    expect(fb.comments).toHaveLength(1);
    expect(fb.dropped).toBe(2);
    expect(fb.strengths).toEqual(["Clear opening."]);
  });
});

describe("writing eval set (evals/writing/replies.jsonl)", () => {
  it("catches replies that write for the student and lets coaching through", () => {
    const rows = fs.readFileSync("evals/writing/replies.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l) as { text: string; student: string; writes: boolean });
    const caught = rows.filter((r) => r.writes && writesForStudent(r.text, r.student)).length;
    const wrong = rows.filter((r) => !r.writes && writesForStudent(r.text, r.student)).map((r) => r.text);
    const missed = rows.filter((r) => r.writes && !writesForStudent(r.text, r.student)).map((r) => r.text);
    console.log(`writing eval: caught ${caught}/${rows.filter((r) => r.writes).length}, wrongly flagged ${wrong.length}/${rows.filter((r) => !r.writes).length}`, { missed, wrong });
    expect(wrong).toEqual([]);
    expect(caught).toBeGreaterThanOrEqual(18);
  });
});
