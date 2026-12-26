import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ORGANISATIONS_SQL } from "../src/lib/onboarding/schema";

// No Algojua team accounts in the database, as on a fresh install.
const teamRows: { email: string }[] = [];
vi.mock("../src/lib/db", () => ({ db: () => async () => teamRows }));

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

describe("who hears about a new organisation request", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    teamRows.length = 0;
  });

  it("with no team account and no TEAM_EMAIL, the mailbox Algojua sends from", async () => {
    const { teamNoticeAddresses } = await import("@/lib/onboarding/organisations");
    delete process.env.TEAM_EMAIL;
    delete process.env.MAIL_FROM;
    delete process.env.SMTP_URL;
    process.env.SMTP_USER = "sender@school.rw";
    expect(await teamNoticeAddresses()).toEqual(["sender@school.rw"]);
  });

  it("TEAM_EMAIL and team accounts together, without repeats", async () => {
    const { teamNoticeAddresses } = await import("@/lib/onboarding/organisations");
    process.env.TEAM_EMAIL = "Team@school.rw, not-an-address";
    teamRows.push({ email: "team@school.rw" }, { email: "lead@school.rw" });
    expect(await teamNoticeAddresses()).toEqual(["team@school.rw", "lead@school.rw"]);
  });
});
