// The test page's clock and the automatic hand-in's back-off.
import { describe, expect, it } from "vitest";
import { AUTO_HAND_IN_RETRY_MESSAGE, clockOffset, createHandInBackoff, handInRetryDelay, isFreshFetch } from "@/components/exams/attempt-timing";

describe("test page clock", () => {
  it("measures the offset from when the response arrived, not when the page drew it", () => {
    const server = "2026-12-31T08:00:00.000Z";
    const arrived = Date.parse(server) - 2_000; // the phone is 2 seconds behind
    expect(clockOffset(server, arrived)).toBe(2_000);
    // The same response shown later from the cache gives the same offset.
    expect(clockOffset(server, arrived)).toBe(2_000);
    expect(clockOffset(undefined, arrived)).toBe(0);
    expect(clockOffset("not a date", arrived)).toBe(0);
  });

  it("only treats a response fetched after the page opened as fresh", () => {
    expect(isFreshFetch(1_000, 1_000)).toBe(true);
    expect(isFreshFetch(1_500, 1_000)).toBe(true);
    expect(isFreshFetch(999, 1_000)).toBe(false);
    expect(isFreshFetch(undefined, 1_000)).toBe(false);
  });
});

describe("automatic hand-in back-off", () => {
  it("waits 5, 10, 20, then 30 seconds between failed tries", () => {
    expect([0, 1, 2, 3, 4, 5, 50].map(handInRetryDelay)).toEqual([0, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000]);
  });

  it("lets one try through per wait instead of one each second", () => {
    let now = 0;
    const b = createHandInBackoff(() => now);
    const tries: number[] = [];
    for (now = 0; now <= 120_000; now += 1_000) {
      if (b.ready()) {
        tries.push(now / 1000);
        b.failed();
      }
    }
    expect(tries).toEqual([0, 5, 15, 35, 65, 95]);
    expect(b.failures).toBe(6);
  });

  it("has one calm message", () => {
    expect(AUTO_HAND_IN_RETRY_MESSAGE).toMatch(/Time is up/);
    expect(AUTO_HAND_IN_RETRY_MESSAGE).toMatch(/saved answers are safe/);
  });
});
