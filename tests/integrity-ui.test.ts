// The help-level words students and lecturers see, and the level shown on an exam card.
import { describe, expect, it } from "vitest";
import { cardHelpLevel, HELP_TEXT, isHelp, newExamLevel } from "@/components/exams/HelpLevel";
import { HELP_LABEL, HELP_LEVELS, newExamHelpLevel, resolveHelpLevel } from "@/lib/integrity";

describe("help level on screen", () => {
  it("uses the same words as the server", () => {
    for (const l of HELP_LEVELS) expect(HELP_TEXT[l].label).toBe(HELP_LABEL[l]);
    expect(HELP_TEXT.off.label).toBe("Tutor: off during this test");
    expect(HELP_TEXT.hints.label).toBe("Tutor: hints only");
    expect(HELP_TEXT.open.label).toBe("Tutor: open");
  });

  it("shows the exam's level, else the course default, else open for an exam with no level", () => {
    expect(cardHelpLevel({ settings: { helpLevel: "off" } }, { helpLevel: "open" })).toBe("off");
    expect(cardHelpLevel({ settings: {} }, { helpLevel: "hints" })).toBe("hints");
    // An exam made before help levels existed has no level: it stays open.
    expect(cardHelpLevel({ settings: {} }, null)).toBe("open");
    expect(cardHelpLevel({ settings: null }, {})).toBe("open");
    expect(isHelp("loud")).toBe(false);
  });

  it("shows a learner's own practice exam as open, but not a lecturer's own exam", () => {
    const mine = { settings: {}, createdBy: "u1" };
    expect(cardHelpLevel(mine, { helpLevel: "off" }, { id: "u1" })).toBe("open");
    expect(cardHelpLevel(mine, { helpLevel: "off" }, { id: "u1", manage: true })).toBe("off");
    expect(cardHelpLevel(mine, { helpLevel: "off" }, { id: "u2" })).toBe("off");
    expect(cardHelpLevel(mine, { helpLevel: "off" }, { personalSpace: true })).toBe("open");
  });

  it("gives a new lecturer exam the course default, else hints (with no exam)", () => {
    expect(cardHelpLevel(null, null)).toBe("hints");
    expect(cardHelpLevel(null, { helpLevel: "off" })).toBe("off");
    expect(newExamLevel({})).toBe("hints");
  });

  it("agrees with the server for every case", () => {
    const levels = [undefined, "open", "hints", "off", "loud"];
    for (const exam of levels)
      for (const course of levels)
        for (const own of [false, true]) {
          const server = resolveHelpLevel({ exam, course, learnerOwn: own });
          const card = cardHelpLevel({ settings: exam === undefined ? {} : { helpLevel: exam }, createdBy: own ? "me" : "other" }, { helpLevel: course }, { id: "me" });
          expect(card, `exam=${exam} course=${course} own=${own}`).toBe(server);
          expect(cardHelpLevel(null, { helpLevel: course })).toBe(newExamHelpLevel(undefined, course));
        }
  });
});
