// A mock exam's wrong answers: kept without the answer at hand-in, filled in with the usual text once they open.
import { describe, expect, it } from "vitest";
import { attemptMistakes, conceptKey, MOCK_HIDDEN_MISTAKE, MOCK_REVEALED_FALLBACK } from "../src/lib/memory/core";
import { questionSchema } from "../src/lib/study/schemas";

const base = { explanation: "Because.", pages: [1], difficulty: "easy" as const };
const mcq = questionSchema.parse({ type: "mcq", prompt: "Where is ATP made?", options: ["Nucleus", "Mitochondria"], answer: 1, concept: "Respiration", ...base });
const tf = questionSchema.parse({ type: "tf", prompt: "Anaerobic makes 38 ATP.", answer: false, concept: "Respiration", ...base });
const fill = questionSchema.parse({ type: "fill", prompt: "Green pigment: ____", answer: "chlorophyll", accept: [], concept: "Photosynthesis", ...base });

describe("mock exam mistakes in memory", () => {
  it("names no answer in the text kept at hand-in", () => {
    for (const word of ["Mitochondria", "chlorophyll", "true", "false", "answer is"]) expect(MOCK_HIDDEN_MISTAKE.toLowerCase()).not.toContain(word.toLowerCase());
    expect(MOCK_REVEALED_FALLBACK.toLowerCase()).not.toContain("answer");
  });

  it("gives the first mistake per idea, keyed like memory, with the same words as a normal exam", () => {
    const results = [
      { score: 0, max: 1, feedback: "", concept: "Respiration" },
      { score: 0, max: 1, feedback: "", concept: "Respiration" },
      { score: 1, max: 1, feedback: "", concept: "Photosynthesis" },
    ];
    const m = attemptMistakes([mcq, tf, fill], { "0": 0, "1": true, "2": "chlorophyll" }, results);
    expect([...m.keys()]).toEqual([conceptKey("Respiration")]);
    expect(m.get(conceptKey("Respiration"))).toBe('Chose "Nucleus" instead of "Mitochondria".');
  });

  it("skips a question it can't describe and uses the next wrong one on the same idea", () => {
    const free = questionSchema.parse({ type: "free", prompt: "Explain.", modelAnswer: "X", keyPoints: ["X"], marks: 2, concept: "Respiration", ...base });
    const m = attemptMistakes([free, tf], { "0": "", "1": true }, [
      { score: 0, max: 2, feedback: "", concept: "Respiration" },
      { score: 0, max: 1, feedback: "", concept: "Respiration" },
    ]);
    expect(m.get(conceptKey("Respiration"))).toBe("Said true when it is false.");
  });
});
