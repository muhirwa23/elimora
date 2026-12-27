import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { USER_DELETION_AND_INDEXES_SQL } from "@/lib/schema-0014";

describe("migration 0014 at runtime", () => {
  it("matches db/migrations/0014_user_deletion_and_indexes.sql", () => {
    expect(USER_DELETION_AND_INDEXES_SQL).toBe(fs.readFileSync("db/migrations/0014_user_deletion_and_indexes.sql", "utf8"));
  });
});
