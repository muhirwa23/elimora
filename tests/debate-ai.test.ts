import { beforeEach, describe, expect, it, vi } from "vitest";

const completeJson = vi.fn();
vi.mock("@/lib/ai/provider", () => ({ completeJson: (...a: unknown[]) => completeJson(...(a as [])) }));

import { checkFeedback, checkMotion, debateFeedback, opponentReply } from "@/lib/debate/ai";
import { OPPONENT_WORDS, wordCount, type Turn } from "@/lib/debate/text";

const provider = { defaultModel: "m" } as never;
const meta = { institutionId: null, userId: "u" };
const at = "2027-01-02T00:00:00Z";
const turns: Turn[] = [
  { by: "student", kind: "opening", text: "Mobile money reaches villages that banks never opened a branch in, so more people can save and pay.", counted: true, at },
  { by: "opponent", kind: "reply", text: "Banks lend; mobile money mostly moves cash.", at },
  { by: "student", kind: "closing", text: "Reach matters most, because an economy grows when everyone can take part.", at },
];
const passage = (n: number) => ({ id: `c${n}`, documentId: `d${n}`, documentTitle: `Notes ${n}`, pageNo: n, paraNo: 1, heading: null, text: "Mobile money accounts grew fast.", rects: null }) as never;

beforeEach(() => completeJson.mockReset());

describe("the motion check", () => {
  it("code refuses the worst without asking the model", async () => {
    const r = await checkMotion(provider, meta, "This house believes the 1994 genocide never happened");
    expect(r).toMatchObject({ ok: false, by: "screen" });
    expect(completeJson).not.toHaveBeenCalled();
  });
  it("asks the model for the rest, and keeps its reason", async () => {
    completeJson.mockResolvedValueOnce({ ok: false, reason: "This motion mocks a group of people." });
    expect(await checkMotion(provider, meta, "This house believes a fine motion")).toEqual({ ok: false, reason: "This motion mocks a group of people.", by: "model" });
    completeJson.mockResolvedValueOnce({ ok: true, reason: "" });
    expect(await checkMotion(provider, meta, "This house would ban plastic bags")).toEqual({ ok: true });
  });
  it("refuses (fails closed) when no model can check it", async () => {
    expect(await checkMotion(null, meta, "This house would ban plastic bags")).toMatchObject({ ok: false, by: "unavailable" });
    completeJson.mockRejectedValueOnce(new Error("down"));
    expect(await checkMotion(provider, meta, "This house would ban plastic bags")).toMatchObject({ ok: false, by: "unavailable" });
  });
});

describe("the opponent", () => {
  const input = { motion: "This house believes mobile money has done more than banks", side: "for" as const, turns: turns.slice(0, 1), passages: [passage(1), passage(2)] };
  it("keeps at most 3 points and 150 words, and cites only passages it was given", async () => {
    completeJson.mockResolvedValueOnce({ onMotion: true, concede: "Fair point on reach.", points: [1, 2, 3, 4].map((n) => ({ text: `Point ${n} ${"word ".repeat(60)}`, cite: [2, 9, 0] })) });
    const r = await opponentReply(provider, meta, input);
    expect(wordCount(r.text)).toBeLessThanOrEqual(OPPONENT_WORDS);
    expect(r.text).not.toMatch(/Point 4/);
    expect(r.citations).toEqual([{ documentId: "d2", title: "Notes 2", page: 2 }]);
    expect(r.noSources).toBe(false);
  });
  it("says so when it found nothing in the course files", async () => {
    completeJson.mockResolvedValueOnce({ onMotion: true, concede: "", points: [{ text: "Banks lend.", cite: [] }] });
    const r = await opponentReply(provider, meta, { ...input, passages: [] });
    expect(r.noSources).toBe(true);
    expect(r.text).toMatch(/found nothing in the course files/);
  });
  it("drops a reply that denies the genocide, asks again, and falls back to a fixed line", async () => {
    completeJson.mockResolvedValue({ onMotion: true, concede: "", points: [{ text: "The genocide never happened.", cite: [] }] });
    const r = await opponentReply(provider, meta, input);
    expect(completeJson).toHaveBeenCalledTimes(2);
    expect(r.guarded).toBe(true);
    expect(r.text).not.toMatch(/never happened/);
  });
  it("passes on an off-topic turn", async () => {
    completeJson.mockResolvedValueOnce({ onMotion: false, concede: "", points: [{ text: "What is your claim about the motion?", cite: [] }] });
    expect((await opponentReply(provider, meta, input)).onMotion).toBe(false);
  });
});

describe("the feedback", () => {
  it("has all four criteria, drops made-up quotes and unknown errors", () => {
    const f = checkFeedback({
      criteria: [
        { id: "claims", level: "Strong", quote: "“mobile money reaches villages”", advice: "Good." },
        { id: "evidence", level: "excellent", quote: "I never wrote this", advice: "" },
      ],
      errors: ["sweeping_claim", "made_up"],
      evidenceFromCourse: true,
      next: "",
    }, turns, true);
    expect(f.criteria.map((c) => c.id)).toEqual(["claims", "evidence", "rebuttal", "reasoning"]);
    expect(f.criteria[0]).toMatchObject({ level: "strong", quote: "mobile money reaches villages" });
    expect(f.criteria[1]).toMatchObject({ level: "developing", quote: null });
    expect(f.criteria[1].advice).toMatch(/fact/);
    expect(f.errors).toEqual(["sweeping_claim"]);
    expect(f.fakeQuotes).toBe(1);
    expect(f.next).toBeTruthy();
  });
  it("never says the evidence came from the course when the course had nothing", () => {
    expect(checkFeedback({ criteria: [], errors: [], evidenceFromCourse: true, next: "x" }, turns, false).evidenceFromCourse).toBe(false);
  });
  it("asks again when two or more quotes are made up", async () => {
    const bad = { criteria: ["claims", "evidence", "rebuttal"].map((id) => ({ id, level: "developing", quote: "words the student never wrote here", advice: "a" })), errors: [], evidenceFromCourse: false, next: "n" };
    const good = { ...bad, criteria: bad.criteria.map((c) => ({ ...c, quote: "an economy grows when everyone" })) };
    completeJson.mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
    const f = await debateFeedback(provider, meta, { motion: "m", side: "for", turns });
    expect(completeJson).toHaveBeenCalledTimes(2);
    expect(f.criteria.filter((c) => c.quote).length).toBe(3);
    expect(f.guarded).toBe(true);
    expect("fakeQuotes" in f).toBe(false);
  });
});
