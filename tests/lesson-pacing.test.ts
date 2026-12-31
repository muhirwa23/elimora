// The tutor's pacing between steps: a short breath, longer after a question, longest before a new part.
import { describe, expect, it } from "vitest";
import { buildBeats, gapAfter, QUESTION_GAP_MS, SECTION_GAP_MS, STEP_GAP_MS } from "../src/components/study/whiteboard/lesson";

const beats = buildBeats({
  title: "Interest",
  sections: [
    { title: "Why", steps: [{ say: "Why does the bank pay you?", board: [], pages: [] }, { say: "It uses your money.", board: [], pages: [] }] },
    { title: "Simple", steps: [{ say: "Here is the formula.", board: [], pages: [] }] },
  ],
} as never);

describe("gapAfter", () => {
  it("pauses longer after a question, and longest before a new part", () => {
    expect(gapAfter(beats, 0)).toBe(QUESTION_GAP_MS);
    expect(gapAfter(beats, 1)).toBe(SECTION_GAP_MS);
    expect(gapAfter(beats, 2)).toBe(STEP_GAP_MS);
  });

  it("shortens the pauses at faster playback", () => {
    expect(gapAfter(beats, 2, 1.5)).toBe(Math.round(STEP_GAP_MS / 1.5));
  });
});
