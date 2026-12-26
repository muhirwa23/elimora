import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ORGANISATIONS_SQL } from "../src/lib/onboarding/schema";

describe("organisation onboarding schema", () => {
  it("the runtime copy matches migration 0012 exactly", () => {
    const file = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "0012_organisations.sql"), "utf8");
    expect(ORGANISATIONS_SQL).toBe(file);
  });
});

describe("mailboxKey", () => {
  it("treats +tags and Gmail dots as the same inbox", async () => {
    const { mailboxKey } = await import("@/lib/onboarding/organisations");
    expect(mailboxKey("Jo.Doe+x@Gmail.com")).toBe("jodoe@gmail.com");
    expect(mailboxKey("j.o@googlemail.com")).toBe("jo@gmail.com");
    expect(mailboxKey("a.b+1@school.rw")).toBe("a.b@school.rw");
  });
});
