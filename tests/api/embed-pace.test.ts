// The shared per-minute count for embeddings, in the real database: uploads stop at their share and wait for the
// next minute, a question still fits, and the last minute slides out gradually.
import { afterAll, describe, expect, it } from "vitest";
import { takeEmbedSlots } from "../../src/lib/ai/embed-pace";
import { sql } from "./helpers";

// The app's own database client reads DATABASE_URL when first used; the same local default as the helpers.
process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";

const pace = { key: `app:embed-pace:test-${Date.now()}`, perMinute: 95, forUploads: 71 };
const t0 = 1_800_000_000_000 + 10_000; // 10 s into a minute

afterAll(async () => {
  await sql`delete from rate_limits where key like ${pace.key + "%"}`;
});

describe("takeEmbedSlots", () => {
  it("lets uploads use their share, then waits for the next minute", async () => {
    expect(await takeEmbedSlots(pace, 23, pace.forUploads, t0)).toBe(0);
    expect(await takeEmbedSlots(pace, 23, pace.forUploads, t0 + 1)).toBe(0);
    expect(await takeEmbedSlots(pace, 23, pace.forUploads, t0 + 2)).toBe(0);
    const wait = await takeEmbedSlots(pace, 23, pace.forUploads, t0 + 3);
    expect(wait).toBeGreaterThan(49_000);
    expect(wait).toBeLessThanOrEqual(50_250);
  });
  it("still has room for a student's question", async () => {
    expect(await takeEmbedSlots(pace, 1, pace.perMinute, t0 + 4)).toBe(0);
  });
  it("counts the part of the last minute still inside the past 60 s", async () => {
    const wait = await takeEmbedSlots(pace, 23, pace.forUploads, t0 + 55_000); // 5 s into the next minute
    expect(wait).toBeGreaterThan(12_000);
    expect(wait).toBeLessThan(16_000);
    expect(await takeEmbedSlots(pace, 23, pace.forUploads, t0 + 75_000)).toBe(0);
  });
});
