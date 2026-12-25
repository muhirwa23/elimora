import { describe, expect, it } from "vitest";
import { tutorSystemPrompt, withoutIntro } from "@/lib/tutor";

const base = { allowOutside: false, spaceName: "S6 Physics", minor: false };

describe("chat greeting", () => {
  it("allows one short greeting only at the start of a chat", () => {
    expect(tutorSystemPrompt({ name: "A" }, { ...base, firstTurn: true })).toMatch(/first message in this chat/);
    const later = tutorSystemPrompt({ name: "A" }, { ...base, firstTurn: false });
    expect(later).toMatch(/do not greet the student, introduce yourself/);
    expect(tutorSystemPrompt({ name: "A" }, base)).toMatch(/do not greet/);
  });

  it("takes a self-introduction off earlier answers before they go back to the model", () => {
    const a = "Hello! I am Algojua, your friendly tutor for S6 Physics. Ohm's law says V = IR [1].";
    expect(withoutIntro(a)).toBe("Ohm's law says V = IR [1].");
    expect(withoutIntro("Hi there! I'm Algojua.\nCurrent is the flow of charge through a wire [2].")).toBe("Current is the flow of charge through a wire [2].");
    const plain = "Ohm's law says V = IR [1]. Algojua notes are in chapter 2.";
    expect(withoutIntro(plain)).toBe(plain);
  });
});
