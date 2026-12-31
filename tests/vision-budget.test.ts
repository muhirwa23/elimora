import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";

// The local database only; every key here is a fresh random id and is removed afterwards.
process.env.DATABASE_URL ??= "postgres://elimora:elimora@localhost/elimora";

import { budgetDay, budgetKey, reserveVisionPages, visionLimits, VISION_BUDGET_KEY_PREFIX } from "@/lib/ingest/vision-budget";
import { VisionReadError } from "@/lib/ingest/vision";
import { db } from "@/lib/db";

const ids: string[] = [];
const fresh = () => {
  const id = randomUUID();
  ids.push(id);
  return id;
};

afterAll(async () => {
  for (const id of ids) await db()`delete from rate_limits where key like ${VISION_BUDGET_KEY_PREFIX + "%" + id}`;
  await db().end();
});

describe("daily limit on reading photos and scans", () => {
  it("reads its limits from settings, with defaults, and 0 turning one off", () => {
    expect(visionLimits({})).toEqual({ perUser: 150, perInstitution: 2000 });
    expect(visionLimits({ VISION_PAGES_PER_USER_DAY: "40", VISION_PAGES_PER_INSTITUTION_DAY: "0" })).toEqual({ perUser: 40, perInstitution: 0 });
    expect(visionLimits({ VISION_PAGES_PER_USER_DAY: "lots", VISION_PAGES_PER_INSTITUTION_DAY: "-3" })).toEqual({ perUser: 150, perInstitution: 2000 });
  });

  it("starts a new day at midnight in Rwanda", () => {
    expect(budgetDay(Date.UTC(2026, 11, 31, 21, 59))).toBe("2026-12-31");
    expect(budgetDay(Date.UTC(2026, 11, 31, 22, 0))).toBe("2027-01-01");
    // The person's id is a part of the key on its own, so deleting their data removes it.
    expect(budgetKey("user", "abc", Date.UTC(2026, 0, 2)).split(":")).toContain("abc");
  });

  it("counts pages per person and per school, and stops at either limit with a plain message", async () => {
    const env = { VISION_PAGES_PER_USER_DAY: "20", VISION_PAGES_PER_INSTITUTION_DAY: "30" };
    const school = fresh();
    const ana = { userId: fresh(), institutionId: school };
    const ben = { userId: fresh(), institutionId: school };
    await reserveVisionPages(ana, 15, { env });
    await expect(reserveVisionPages(ana, 6, { env })).rejects.toThrow(/You have used today's limit .*20 pages a day/);
    await reserveVisionPages(ana, 5, { env });
    await reserveVisionPages(ben, 10, { env });
    // The school is at 30: Ben's next page is refused, and his own count doesn't move.
    const err = await reserveVisionPages(ben, 1, { env }).catch((e) => e);
    expect(err).toBeInstanceOf(VisionReadError);
    expect(err.message).toMatch(/Your school has used today's limit/);
    const [row] = await db()<{ count: number }[]>`select count from rate_limits where key = ${budgetKey("user", ben.userId, Date.now())}`;
    expect(row.count).toBe(10);
  });

  it("says when one file alone is more than a day's limit, and has no limit for a space without a school", async () => {
    const env = { VISION_PAGES_PER_USER_DAY: "20" };
    await expect(reserveVisionPages({ userId: fresh(), institutionId: null }, 25, { env })).rejects.toThrow(/more than the 20 pages/);
    await reserveVisionPages({ userId: null, institutionId: null }, 500, { env });
    await reserveVisionPages({ userId: fresh(), institutionId: fresh() }, 5, { env: { VISION_PAGES_PER_USER_DAY: "0", VISION_PAGES_PER_INSTITUTION_DAY: "0" } });
  });
});
