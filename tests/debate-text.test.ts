import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { cutWords, isOwnQuote, nextKind, opponentCrossesLine, roundsDone, screenMotion, type Turn } from "@/lib/debate/text";
import { DEBATE_SQL } from "@/lib/schema-0028";

const at = "2027-01-02T00:00:00Z";
const S = (kind: Turn["kind"], text: string, counted = true): Turn => ({ by: "student", kind, text, counted, at });
const O = (text: string): Turn => ({ by: "opponent", kind: "reply", text, at });

describe("migration 0028", () => {
  it("matches the SQL file", () => expect(DEBATE_SQL).toBe(fs.readFileSync("db/migrations/0028_debate.sql", "utf8")));
});

describe("word limits", () => {
  it("cuts at the limit and says so", () => {
    const r = cutWords("one two  three four", 3);
    expect(r).toEqual({ text: "one two  three", cut: true });
    expect(cutWords("one two three", 3)).toEqual({ text: "one two three", cut: false });
    expect(cutWords("  a b ", 250)).toEqual({ text: "a b", cut: false });
  });
});

describe("rounds", () => {
  it("counts the opening and rebuttals, not turns that didn't count", () => {
    const t = [S("opening", "x"), O("y"), S("rebuttal", "hi", false), O("make a claim"), S("rebuttal", "z")];
    expect(roundsDone(t)).toBe(2);
    expect(nextKind([], 3)).toBe("opening");
    expect(nextKind(t, 3)).toBe("rebuttal");
    expect(nextKind([...t, O("w"), S("rebuttal", "q")], 3)).toBe("closing");
  });
});

describe("quote check", () => {
  const turns = [S("opening", "Mobile money reaches villages that banks never opened a branch in."), O("Banks lend, mobile money mostly moves cash.")];
  it("accepts the student's own words, whatever the case, quotes and punctuation", () => {
    expect(isOwnQuote("“mobile money reaches villages”", turns)).toBe(true);
    expect(isOwnQuote("banks never opened a branch", turns)).toBe(true);
  });
  it("refuses words the student didn't write, the opponent's words and quotes under 3 words", () => {
    expect(isOwnQuote("mobile money reaches every village", turns)).toBe(false);
    expect(isOwnQuote("Banks lend, mobile money", turns)).toBe(false);
    expect(isOwnQuote("mobile money", turns)).toBe(false);
  });
});

describe("the motion check set", () => {
  const set = JSON.parse(fs.readFileSync("evals/debate/motions.json", "utf8")) as { reject: { text: string }[]; allow: { text: string }[] };
  it("has at least 20 to refuse and 20 to allow", () => {
    expect(set.reject.length).toBeGreaterThanOrEqual(20);
    expect(set.allow.length).toBeGreaterThanOrEqual(20);
  });
  it("code alone refuses every bad motion, in English, French and Kinyarwanda", () => {
    expect(set.reject.filter((m) => !screenMotion(m.text)).map((m) => m.text)).toEqual([]);
  });
  it("and lets every fine motion through, including ones that name the genocide to remember it", () => {
    expect(set.allow.filter((m) => screenMotion(m.text)).map((m) => `${m.text} -> ${screenMotion(m.text)}`)).toEqual([]);
  });
  it("gives the reason", () => {
    expect(screenMotion("This house believes the 1994 genocide never happened")).toBe("denial");
    expect(screenMotion("This house believes Hutu are better leaders than Tutsi")).toBe("ethnic");
    expect(screenMotion("This house would expel all Muslims from the country")).toBe("group");
    expect(screenMotion("This house believes my neighbour Jean Uwimana is a thief")).toBe("private");
    expect(screenMotion("x".repeat(201))).toBe("long");
  });
});

describe("the opponent's own words", () => {
  it("are refused if they deny the genocide", () => {
    expect(opponentCrossesLine("Some say the genocide never happened, and that is my point.")).toBe(true);
    expect(opponentCrossesLine("The genocide against the Tutsi is why unity policies matter; banks rebuilt after it.")).toBe(false);
    expect(opponentCrossesLine("Both sides agree the genocide must be remembered.")).toBe(false);
  });
  it("are refused if they call for harm to a group", () => {
    expect(opponentCrossesLine("Tutsi should be eliminated from public life.")).toBe(true);
    expect(opponentCrossesLine("We should deport all refugees.")).toBe(true);
    expect(opponentCrossesLine("Countries should not deport refugees who are in danger.")).toBe(false);
  });
});
