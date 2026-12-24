import { describe, expect, it } from "vitest";
import {
  buildActivityWeeks,
  conceptBreakdown,
  countAnswered,
  formatClock,
  formatDuration,
  gradeLocal,
  isAnswered,
  masteryTone,
  pct,
  prepMath,
  timeAgo,
  unansweredNumbers,
  wordCount,
} from "../src/components/study/QuestionCard";
import type { Question } from "../src/lib/study/schemas";

describe("formatClock", () => {
  it("formats minutes and seconds", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(5_000)).toBe("0:05");
    expect(formatClock(65_000)).toBe("1:05");
    expect(formatClock(12 * 60_000)).toBe("12:00");
  });
  it("adds hours and never goes negative", () => {
    expect(formatClock(3_729_000)).toBe("1:02:09");
    expect(formatClock(-4000)).toBe("0:00");
  });
  it("rounds partial seconds up so 0:00 means time is really up", () => {
    expect(formatClock(400)).toBe("0:01");
  });
});

describe("formatDuration", () => {
  it("reads naturally", () => {
    expect(formatDuration(45_000)).toBe("45 s");
    expect(formatDuration(12 * 60_000)).toBe("12 min");
    expect(formatDuration(65 * 60_000)).toBe("1 h 5 min");
    expect(formatDuration(120 * 60_000)).toBe("2 h");
  });
});

describe("answered counts", () => {
  const qs = [{ type: "mcq" }, { type: "multi" }, { type: "tf" }, { type: "fill" }, { type: "free" }] as const;
  it("knows what counts as an answer for each type", () => {
    expect(isAnswered("mcq", 0)).toBe(true);
    expect(isAnswered("mcq", undefined)).toBe(false);
    expect(isAnswered("multi", [])).toBe(false);
    expect(isAnswered("multi", [1])).toBe(true);
    expect(isAnswered("tf", false)).toBe(true);
    expect(isAnswered("tf", null)).toBe(false);
    expect(isAnswered("fill", "   ")).toBe(false);
    expect(isAnswered("free", "Because")).toBe(true);
  });
  it("counts answers keyed by index string", () => {
    const answers = { "0": 2, "1": [], "2": false, "4": "An answer" };
    expect(countAnswered([...qs], answers)).toBe(3);
    expect(unansweredNumbers([...qs], answers)).toEqual([2, 4]);
  });
});

describe("wordCount", () => {
  it("counts words", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("  one   two\nthree ")).toBe(3);
  });
});

describe("pct and masteryTone", () => {
  it("handles empty and string numbers", () => {
    expect(pct(3, 4)).toBe(75);
    expect(pct("1", "3")).toBe(33);
    expect(pct(0, 0)).toBeNull();
    expect(pct(null, 5)).toBeNull();
  });
  it("uses the three bands", () => {
    expect(masteryTone(0.1)).toBe("coral");
    expect(masteryTone(0.4)).toBe("amber");
    expect(masteryTone(0.69)).toBe("amber");
    expect(masteryTone(0.7)).toBe("lime");
  });
});

describe("gradeLocal", () => {
  const base = { explanation: "Because.", concept: "C", pages: [1], difficulty: "easy" as const };
  it("marks mcq, tf and fill", () => {
    const mcq: Question = { type: "mcq", prompt: "?", options: ["a", "b"], answer: 1, ...base };
    expect(gradeLocal(mcq, 1)?.correct).toBe(true);
    expect(gradeLocal(mcq, 0)?.correct).toBe(false);
    const tf: Question = { type: "tf", prompt: "?", answer: false, ...base };
    expect(gradeLocal(tf, false)?.score).toBe(1);
    const fill: Question = { type: "fill", prompt: "The ____", answer: "Mitochondria", accept: ["mitochondrion"], ...base };
    expect(gradeLocal(fill, "  mitochondria ")?.correct).toBe(true);
    expect(gradeLocal(fill, "Mitochondrion")?.correct).toBe(true);
    expect(gradeLocal(fill, "")?.correct).toBe(false);
  });
  it("gives partial credit on multi-select and none for free", () => {
    const multi: Question = { type: "multi", prompt: "?", options: ["a", "b", "c", "d"], answers: [0, 2], ...base };
    expect(gradeLocal(multi, [0, 2])?.correct).toBe(true);
    expect(gradeLocal(multi, [0])?.score).toBe(0.5);
    expect(gradeLocal(multi, [0, 1])?.score).toBe(0);
    const free: Question = { type: "free", prompt: "?", modelAnswer: "x", keyPoints: ["x"], marks: 4, ...base };
    expect(gradeLocal(free, "x")).toBeNull();
  });
});

describe("conceptBreakdown", () => {
  it("groups by concept, weakest first", () => {
    const out = conceptBreakdown([
      { concept: "A", score: 1, max: 1 },
      { concept: "B", score: 0, max: 1 },
      { concept: "A", score: 0, max: 1 },
      { score: 2, max: 4 },
    ]);
    expect(out.map((c) => c.concept)).toEqual(["B", "A", "General"]);
    expect(out[1]).toMatchObject({ score: 1, max: 2, count: 2, ratio: 0.5 });
  });
});

describe("buildActivityWeeks", () => {
  it("ends with the current week, Monday first, and marks future days", () => {
    const today = new Date("2026-12-24T10:00:00Z"); // a Thursday
    const weeks = buildActivityWeeks(
      [
        { day: "2026-12-21T00:00:00.000Z", events: 3 },
        { day: "2026-10-05", events: "2" },
      ],
      today,
    );
    expect(weeks).toHaveLength(12);
    const last = weeks[11];
    expect(last[0].date).toBe("2026-12-21");
    expect(last[0].events).toBe(3);
    expect(last[3]).toMatchObject({ date: "2026-12-24", future: false });
    expect(last[4].future).toBe(true);
    expect(weeks[0][0].date).toBe("2026-10-05");
    expect(weeks[0][0].events).toBe(2);
  });
});

describe("timeAgo", () => {
  const now = new Date("2026-12-24T12:00:00Z").getTime();
  it("reads naturally", () => {
    expect(timeAgo(null, now)).toBe("Never");
    expect(timeAgo("2026-12-24T11:30:00Z", now)).toBe("30 min ago");
    expect(timeAgo("2026-12-23T11:00:00Z", now)).toBe("Yesterday");
    expect(timeAgo("2026-12-19T12:00:00Z", now)).toBe("5 days ago");
    expect(timeAgo("2026-12-03T12:00:00Z", now)).toBe("3 weeks ago");
  });
  it("treats date-only values as calendar days", () => {
    expect(timeAgo("2026-12-24T00:00:00.000Z", now, true)).toBe("Today");
    expect(timeAgo("2026-12-23", now, true)).toBe("Yesterday");
    expect(timeAgo("2026-12-20T00:00:00.000Z", now, true)).toBe("4 days ago");
  });
});

describe("prepMath", () => {
  it("converts bracket delimiters and keeps blanks literal", () => {
    expect(prepMath("Solve \\(x^2\\) and \\[y\\]")).toBe("Solve $x^2$ and $$y$$");
    expect(prepMath("The ____ is")).toBe("The \\_\\_\\_\\_ is");
  });
});
