// Timed mock exams taken more than once: when a handed-in attempt's answers open, and when a new attempt may start.
import { describe, expect, it } from "vitest";
import { mockAttemptOpen, mockFeedbackState, mockRetryAt } from "../src/lib/study/exam";

const mock = { mock: true, timeLimitMinutes: 30 };
const t = (iso: string) => new Date(iso).getTime();
const first = { id: "a1", startedAt: "2026-12-31T08:00:00Z", submittedAt: "2026-12-31T08:05:00Z" };

describe("mock attempts: feedback and trying again", () => {
  it("opens a handed-in attempt's answers once its own time is up", () => {
    expect(mockFeedbackState(mock, first, [first], t("2026-12-31T08:10:00Z"))).toEqual({ hidden: true, at: "2026-12-31T08:30:00.000Z" });
    expect(mockFeedbackState(mock, first, [first], t("2026-12-31T08:30:01Z"))).toEqual({ hidden: false, at: "2026-12-31T08:30:00.000Z" });
  });

  it("closes them again while another attempt on the same mock is being taken, until that one's time is up", () => {
    const second = { id: "a2", startedAt: "2026-12-31T09:00:00Z", submittedAt: null };
    const all = [first, second];
    expect(mockAttemptOpen(mock, all, t("2026-12-31T09:10:00Z"))).toBe(true);
    expect(mockFeedbackState(mock, first, all, t("2026-12-31T09:10:00Z"))).toEqual({ hidden: true, at: "2026-12-31T09:30:00.000Z" });
    // In the 30 s after the time the attempt can still be handed in, so the answers stay closed.
    expect(mockFeedbackState(mock, first, all, t("2026-12-31T09:30:20Z")).hidden).toBe(true);
    // After that the open attempt can't change any more.
    expect(mockAttemptOpen(mock, all, t("2026-12-31T09:31:00Z"))).toBe(false);
    expect(mockFeedbackState(mock, first, all, t("2026-12-31T09:31:00Z")).hidden).toBe(false);
    // A second attempt handed in early opens with its own time.
    const handed = { ...second, submittedAt: "2026-12-31T09:05:00Z" };
    expect(mockFeedbackState(mock, first, [first, handed], t("2026-12-31T09:10:00Z")).hidden).toBe(false);
    expect(mockFeedbackState(mock, handed, [first, handed], t("2026-12-31T09:10:00Z")).hidden).toBe(true);
  });

  it("lets a new attempt start only when no attempt's time is still running", () => {
    expect(mockRetryAt(mock, [first], t("2026-12-31T08:10:00Z"))).toBe("2026-12-31T08:30:00.000Z");
    expect(mockRetryAt(mock, [first], t("2026-12-31T08:30:00Z"))).toBeNull();
    expect(mockRetryAt(mock, [], t("2026-12-31T08:10:00Z"))).toBeNull();
  });

  it("changes nothing for an exam that isn't a mock", () => {
    const plain = { timeLimitMinutes: 30 };
    const open = { id: "a2", startedAt: "2026-12-31T08:06:00Z", submittedAt: null };
    expect(mockFeedbackState(plain, first, [first, open], t("2026-12-31T08:10:00Z"))).toEqual({ hidden: false, at: null });
    expect(mockAttemptOpen(plain, [open], t("2026-12-31T08:10:00Z"))).toBe(false);
    expect(mockRetryAt(plain, [first], t("2026-12-31T08:10:00Z"))).toBeNull();
  });
});
