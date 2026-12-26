import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyOutcome,
  conceptKey,
  describeCheckMistake,
  describeMistake,
  learnerBlock,
  recallNow,
  relevance,
  scrub,
  statusOf,
  variantFor,
} from "../src/lib/memory/core";
import { ADAPTIVE_SQL, FSRS_AND_MISTAKE_FIX_SQL, LAB_KIND_SQL, MEMORY_SCHEMA_SQL } from "../src/lib/memory/schema";
import type { Question } from "../src/lib/study/schemas";

const fresh = { mastery: 0.5, attempts: 0, correct: 0, wrong: 0, repeatWrong: 0, streak: 0, lastOutcome: null, intervalDays: 0 };

describe("learner memory: ideas and mistakes", () => {
  it("gives one key to the same idea written differently", () => {
    expect(conceptKey("Photosynthesis.")).toBe(conceptKey("  photosynthesis "));
    expect(conceptKey("The Light Reactions")).toBe(conceptKey("light reactions"));
    expect(conceptKey("Équilibre chimique")).toBe(conceptKey("equilibre chimique"));
    expect(conceptKey("")).toBe("general");
  });

  it("describes a wrong answer from the question's own key, for every question type", () => {
    const base = { prompt: "Q", explanation: "", concept: "C", pages: [], difficulty: "medium" as const };
    expect(describeMistake({ ...base, type: "mcq", options: ["absorbs green", "reflects green"], answer: 1 } as Question, 0)).toBe('Chose "absorbs green" instead of "reflects green".');
    expect(describeMistake({ ...base, type: "tf", answer: true } as Question, false)).toBe("Said false when it is true.");
    expect(describeMistake({ ...base, type: "fill", answer: "chlorophyll", accept: [] } as Question, "glucose")).toBe('Wrote "glucose" instead of "chlorophyll".');
    expect(describeMistake({ ...base, type: "multi", options: ["a", "b", "c"], answers: [0, 1] } as Question, [0, 2])).toBe('Also picked "c" and missed "b".');
    expect(describeMistake({ ...base, type: "free", modelAnswer: "m", keyPoints: ["k"], marks: 4 } as Question, "x", "You left out the role of light.")).toBe("You left out the role of light.");
    expect(describeCheckMistake(["A", "B"], 1, 0, ["A is the product, not the input.", ""])).toBe('Chose "A" instead of "B". A is the product, not the input.');
  });

  it("keeps no contact details or links from what a student typed", () => {
    expect(scrub("mail me at a.b@x.rw or +250 789 000 111 see https://x.y/z")).toBe("mail me at [email] or [number] see [link]");
    expect(scrub("x".repeat(400), 50).length).toBe(50);
  });
});

describe("learner memory: review timing", () => {
  it("spaces right answers out and brings a wrong one back at once", () => {
    let s = applyOutcome(fresh, 1);
    expect(s.intervalDays).toBe(1);
    s = applyOutcome(s, 1);
    expect(s.intervalDays).toBeGreaterThan(2);
    const wrong = applyOutcome(s, 0);
    expect(wrong.intervalDays).toBe(0);
    expect(wrong.streak).toBe(0);
    const again = applyOutcome(wrong, 0);
    expect(again.repeatWrong).toBe(1);
    expect(again.wasWrongBefore).toBe(true);
    const fixed = applyOutcome(again, 1);
    expect(fixed.wasWrongBefore).toBe(true);
    expect(fixed.mastery).toBeGreaterThan(again.mastery);
  });

  it("fades what it knows with time, slower for ideas reviewed many times", () => {
    const last = new Date("2026-01-01");
    const later = new Date("2026-01-11");
    expect(recallNow(0.9, last, 1, later)).toBeLessThan(recallNow(0.9, last, 20, later));
    expect(recallNow(0.9, last, 1, last)).toBeCloseTo(0.9);
  });

  it("labels ideas the way the student page shows them", () => {
    expect(statusOf({ mastery: 0.9, attempts: 3, lastOutcome: 1 })).toBe("strong");
    expect(statusOf({ mastery: 0.9, attempts: 3, lastOutcome: 0 })).toBe("needs_work");
    expect(statusOf({ mastery: 0.6, attempts: 2, lastOutcome: 0.8 })).toBe("learning");
    expect(statusOf({ mastery: 0.5, attempts: 0, lastOutcome: null })).toBe("new");
  });
});

describe("learner memory: what the tutor gets each turn", () => {
  it("matches a question to the ideas it is about, and not to unrelated ones", () => {
    expect(relevance("why does chlorophyll look green?", { label: "Chlorophyll and light" })).toBeGreaterThan(0.4);
    expect(relevance("what is the Calvin cycle?", { label: "Chlorophyll and light" })).toBe(0);
    expect(relevance("photosynthesis equation", { label: "Photosynthesis" })).toBe(1);
  });

  it("writes a short note that targets the last mistake and the student's own choices", () => {
    const block = learnerBlock(
      [{ key: "k", label: "Chlorophyll", mastery: 0.3, lastOutcome: 0, misconception: 'Chose "absorbs green" instead of "reflects green".', helped: null, attempts: 2, due: true }],
      { style: "examples", pace: "slower" },
    );
    expect(block).toContain('Last mistake: Chose "absorbs green"');
    expect(block).toContain("Address this exact mistake");
    expect(block).toContain("worked example");
    expect(block).toContain("go slower");
    expect(block).toMatch(/never guess anything personal/);
    expect(block.length).toBeLessThan(900);
    expect(learnerBlock([], null)).toBe("");
  });

  it("splits the optional comparison group the same way every time, and not at all when it is off", () => {
    expect(variantFor("u1", "k", 0)).toBe("personal");
    const a = variantFor("u1", "photosynthesis", 30);
    expect(variantFor("u1", "photosynthesis", 30)).toBe(a);
    const share = Array.from({ length: 1000 }, (_, i) => variantFor(`u${i}`, "k", 20)).filter((v) => v === "holdout").length;
    expect(share).toBeGreaterThan(130);
    expect(share).toBeLessThan(270);
  });

  it("creates the tables at first use with exactly the migration's statements", () => {
    expect(MEMORY_SCHEMA_SQL).toBe(fs.readFileSync("db/migrations/0009_learner_memory.sql", "utf8"));
    expect(fs.readFileSync("db/migrations/0010_lab_memory.sql", "utf8")).toContain(LAB_KIND_SQL);
    expect(ADAPTIVE_SQL).toBe(fs.readFileSync("db/migrations/0011_adaptive.sql", "utf8"));
    expect(FSRS_AND_MISTAKE_FIX_SQL).toBe(fs.readFileSync("db/migrations/0013_fsrs_and_mistake_fix.sql", "utf8"));
  });
});
