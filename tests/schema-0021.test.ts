import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { DEPARTMENT_HEADS_SQL } from "@/lib/schema-0021";

describe("migration 0021 at runtime", () => {
  it("matches db/migrations/0021_department_heads.sql", () => {
    expect(DEPARTMENT_HEADS_SQL).toBe(fs.readFileSync("db/migrations/0021_department_heads.sql", "utf8"));
  });
});
