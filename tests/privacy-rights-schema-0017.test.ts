import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { INVITATIONS_KEEP_INVITER_SQL } from "@/lib/privacy/schema-0017";

describe("migration 0017 at runtime", () => {
  it("matches db/migrations/0017_invitations_keep_inviter.sql", () => {
    expect(INVITATIONS_KEEP_INVITER_SQL).toBe(fs.readFileSync("db/migrations/0017_invitations_keep_inviter.sql", "utf8"));
  });
  it("keeps the invitation and clears who sent it", () => {
    expect(INVITATIONS_KEEP_INVITER_SQL).toMatch(/inviter_id drop not null/);
    expect(INVITATIONS_KEEP_INVITER_SQL).toMatch(/on delete set null/);
  });
});
