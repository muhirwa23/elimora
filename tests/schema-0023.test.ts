import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanRequestKey, OFFLINE_SAFETY_SQL } from "@/lib/schema-0023";

describe("migration 0023 at runtime", () => {
  it("matches db/migrations/0023_offline_safety.sql", () => {
    expect(OFFLINE_SAFETY_SQL).toBe(fs.readFileSync("db/migrations/0023_offline_safety.sql", "utf8"));
  });
});

describe("cleanRequestKey", () => {
  it("takes a browser id and refuses anything odd", () => {
    expect(cleanRequestKey("3f1c2a9e-1b2c-4d5e-8f90-123456789abc")).toBe("3f1c2a9e-1b2c-4d5e-8f90-123456789abc");
    expect(cleanRequestKey("quiz:abc12345:9z")).toBe("quiz:abc12345:9z");
    expect(cleanRequestKey("")).toBeNull();
    expect(cleanRequestKey(null)).toBeNull();
    expect(cleanRequestKey("short")).toBeNull();
    expect(cleanRequestKey("x".repeat(81))).toBeNull();
    expect(cleanRequestKey("has space in it")).toBeNull();
    expect(cleanRequestKey("drop table; --x")).toBeNull();
  });
});
