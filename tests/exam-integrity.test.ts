import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEvents, cleanEvents, emptySummary, MAX_EVENTS_PER_REQUEST, MAX_KEPT_EVENTS, needsLook, resolveIntegrity } from "@/lib/exam-integrity";
import { EXAM_INTEGRITY_SQL } from "@/lib/schema-0024";

describe("exam integrity watch", () => {
  it("keeps the migration and its runtime copy equal", () => {
    expect(EXAM_INTEGRITY_SQL).toBe(fs.readFileSync("db/migrations/0024_exam_integrity.sql", "utf8"));
  });
  it("records a class exam by default and never a personal or own practice exam", () => {
    expect(resolveIntegrity({ personalSpace: false, learnerOwn: false })).toBe("record");
    expect(resolveIntegrity({ exam: "strict", personalSpace: false, learnerOwn: false })).toBe("strict");
    expect(resolveIntegrity({ exam: "off", personalSpace: false, learnerOwn: false })).toBe("off");
    expect(resolveIntegrity({ exam: "strict", personalSpace: true, learnerOwn: false })).toBe("off");
    expect(resolveIntegrity({ exam: "strict", personalSpace: false, learnerOwn: true })).toBe("off");
    expect(resolveIntegrity({ exam: "nonsense", personalSpace: false, learnerOwn: false })).toBe("record");
  });
  it("keeps only known events with numbers in range, and never text", () => {
    const out = cleanEvents([
      { k: "left", t: 30, ms: 12_000, q: 3 },
      { k: "left", t: 31, ms: 400 }, // a blink: not leaving
      { k: "paste", t: 40, n: 250, q: 4, text: "the answer" },
      { k: "copy", t: 41, n: -5 },
      { k: "hack", t: 1 },
      { k: "fullscreen_exit", t: 50 },
      null,
      "x",
    ]);
    expect(out).toEqual([
      { k: "left", t: 30, ms: 12_000, q: 3 },
      { k: "paste", t: 40, n: 250, q: 4 },
      { k: "copy", t: 41, n: 0 },
      { k: "fullscreen_exit", t: 50 },
    ]);
    expect(JSON.stringify(out)).not.toContain("the answer");
    expect(cleanEvents(Array.from({ length: 200 }, (_, i) => ({ k: "blocked", t: i })))).toHaveLength(MAX_EVENTS_PER_REQUEST);
    expect(cleanEvents("nope")).toEqual([]);
  });
  it("adds up totals and keeps the latest events only", () => {
    let s = emptySummary("record");
    expect(needsLook(s)).toBe(false);
    s = applyEvents(s, [{ k: "left", t: 1, ms: 5000 }, { k: "left", t: 9, ms: 2000 }, { k: "paste", t: 12, n: 40 }, { k: "copy", t: 13, n: 10 }]);
    expect(s).toMatchObject({ leftCount: 2, leftMs: 7000, pasteCount: 1, pasteChars: 40, copyCount: 1 });
    expect(needsLook(s)).toBe(true);
    s = applyEvents(s, Array.from({ length: 300 }, (_, i) => ({ k: "blocked" as const, t: 100 + i })));
    expect(s.blockedCount).toBe(300);
    expect(s.events).toHaveLength(MAX_KEPT_EVENTS);
    expect(s.events.at(-1)).toEqual({ k: "blocked", t: 399 });
  });
});
