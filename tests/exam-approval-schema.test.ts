import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { EXAM_REVIEW_SQL } from "@/lib/schema-0018";

describe("migration 0018 at runtime", () => {
  it("matches db/migrations/0018_exam_review.sql", () => {
    expect(EXAM_REVIEW_SQL).toBe(fs.readFileSync("db/migrations/0018_exam_review.sql", "utf8"));
  });
});
