import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { INVITATION_BIRTH_YEAR_SQL } from "@/lib/schema-0022";

describe("migration 0022 at runtime", () => {
  it("matches db/migrations/0022_invitation_birth_year.sql", () => {
    expect(INVITATION_BIRTH_YEAR_SQL).toBe(fs.readFileSync("db/migrations/0022_invitation_birth_year.sql", "utf8"));
  });
});
