import { describe, expect, it } from "vitest";
import { DEFAULT_MINUTES, estimatedMinutes, minutesFrom } from "@/lib/time-saved";

describe("time saved", () => {
  it("starts from Algojua's figures and takes the school's own minutes", () => {
    expect(minutesFrom(null)).toEqual(DEFAULT_MINUTES);
    expect(minutesFrom({ timeSavedMinutes: { lesson: 45, flashcard: 0.5 } })).toEqual({ ...DEFAULT_MINUTES, lesson: 45, flashcard: 0.5 });
  });
  it("ignores minutes out of range or not numbers", () => {
    expect(minutesFrom({ timeSavedMinutes: { lesson: -1, quizQuestion: 999, flashcard: "x", examQuestion: null } })).toEqual(DEFAULT_MINUTES);
  });
  it("adds each count times its minutes", () => {
    const counts = { lesson: 2, quizQuestion: 10, flashcard: 20, examQuestion: 5, objectiveMarked: 100, writtenMarked: 10 };
    expect(estimatedMinutes(counts, DEFAULT_MINUTES)).toBe(2 * 30 + 10 * 3 + 20 * 1 + 5 * 6 + 100 * 0.5 + 10 * 3);
  });
});
