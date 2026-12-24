import { describe, expect, it } from "vitest";
import { cardCounts, comesBackThisSession, formatWhen, mergeProgress, parsePages, studyQueue } from "../src/components/study/flashcardQueue";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const DAY = 86_400_000;

const progress = [
  { cardNo: 0, dueAt: iso(2 * DAY), reps: 2, lapses: 0 }, // learned
  { cardNo: 2, dueAt: iso(-DAY), reps: 1, lapses: 0 }, // due (1 day late)
  { cardNo: 3, dueAt: iso(-3 * DAY), reps: 4, lapses: 1 }, // due (3 days late)
  { cardNo: 9, dueAt: iso(-DAY), reps: 1, lapses: 0 }, // card no longer exists
];

describe("flashcard queue", () => {
  it("counts new, due and learned cards, ignoring removed cards", () => {
    expect(cardCounts(5, progress, NOW)).toEqual({ fresh: 2, due: 2, learned: 1 });
    expect(cardCounts(3, undefined, NOW)).toEqual({ fresh: 3, due: 0, learned: 0 });
  });

  it("puts most overdue first, then new cards, and skips cards not due", () => {
    expect(studyQueue(5, progress, { now: NOW })).toEqual([3, 2, 1, 4]);
  });

  it("adds not-yet-due cards at the end when studying all", () => {
    expect(studyQueue(5, progress, { now: NOW, all: true })).toEqual([3, 2, 1, 4, 0]);
  });

  it("is empty when nothing is due and there are no new cards", () => {
    expect(studyQueue(1, [{ cardNo: 0, dueAt: iso(DAY), reps: 1 }], { now: NOW })).toEqual([]);
  });

  it("merges ratings from this session", () => {
    const merged = mergeProgress(progress, new Map([[1, iso(DAY)], [2, iso(3 * DAY)]]));
    expect(cardCounts(5, merged, NOW)).toEqual({ fresh: 1, due: 1, learned: 3 });
    expect(merged.find((p) => p.cardNo === 2)?.reps).toBe(2);
  });
});

describe("formatWhen", () => {
  it("reads like a person would say it", () => {
    expect(formatWhen(iso(30_000), NOW)).toBe("in a minute");
    expect(formatWhen(iso(10 * 60_000), NOW)).toBe("in 10 minutes");
    expect(formatWhen(iso(3_600_000), NOW)).toBe("in an hour");
    expect(formatWhen(iso(5 * 3_600_000), NOW)).toBe("in 5 hours");
    expect(formatWhen(iso(DAY), NOW)).toBe("tomorrow");
    expect(formatWhen(iso(3 * DAY), NOW)).toBe("in 3 days");
    expect(formatWhen(iso(21 * DAY), NOW)).toBe("in 3 weeks");
    expect(formatWhen(iso(90 * DAY), NOW)).toBe("in 3 months");
  });

  it("knows when a card comes back in this sitting", () => {
    expect(comesBackThisSession(iso(5 * 60_000), NOW)).toBe(true);
    expect(comesBackThisSession(iso(DAY), NOW)).toBe(false);
  });
});

describe("parsePages", () => {
  it("reads lists and ranges", () => {
    expect(parsePages("3, 5-7 9")).toEqual([3, 5, 6, 7, 9]);
    expect(parsePages("7–5, x, 0, 3, 3")).toEqual([5, 6, 7, 3]);
    expect(parsePages("")).toEqual([]);
  });
});
