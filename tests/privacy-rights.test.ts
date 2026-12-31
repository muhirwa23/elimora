import { describe, expect, it } from "vitest";
import {
  clearedSessionCookies, confirmMatches, detailMentions, EXPORT_LIMIT_NOTE, EXPORT_LIMITS, exportFileName, holdsEmail, keepsActor,
  mailboxOf, RECENT_SIGN_IN_MS, rateLimitKeyIsTheirs, scrubAuditDetail, sessionIsRecent, soleOwnerMessage, withoutSecrets,
} from "@/lib/privacy/rights";
import { STUDENT_VIEW_KINDS } from "@/lib/privacy/access-log";
import { mailboxKey } from "@/lib/onboarding/organisations";
import { actorText, studentViewText } from "@/lib/privacy/view-text";

describe("exportFileName", () => {
  it("dates the file in the app's time zone", () => {
    // 23:30 UTC on Dec 31 is already Jan 1 in Kigali (UTC+2).
    expect(exportFileName(new Date("2026-12-31T23:30:00Z"), "Africa/Kigali")).toBe("algojua-my-data-2027-01-01.json");
    expect(exportFileName(new Date("2026-03-05T08:00:00Z"), "UTC")).toBe("algojua-my-data-2026-03-05.json");
  });
});

describe("confirmMatches", () => {
  it("accepts the account email, ignoring case and spaces", () => {
    expect(confirmMatches("  Ana@School.RW ", "ana@school.rw")).toBe(true);
  });
  it("refuses anything else", () => {
    expect(confirmMatches("ana@school.r", "ana@school.rw")).toBe(false);
    expect(confirmMatches("", "ana@school.rw")).toBe(false);
    expect(confirmMatches("   ", "")).toBe(false);
    expect(confirmMatches(undefined, "ana@school.rw")).toBe(false);
    expect(confirmMatches(42, "ana@school.rw")).toBe(false);
  });
});

describe("sessionIsRecent", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  it("allows a sign-in within 30 minutes", () => {
    expect(sessionIsRecent(new Date(now - 5 * 60_000), now)).toBe(true);
    expect(sessionIsRecent(new Date(now - RECENT_SIGN_IN_MS).toISOString(), now)).toBe(true);
  });
  it("refuses an older, missing or nonsense time", () => {
    expect(sessionIsRecent(new Date(now - RECENT_SIGN_IN_MS - 1000), now)).toBe(false);
    expect(sessionIsRecent(null, now)).toBe(false);
    expect(sessionIsRecent("not a date", now)).toBe(false);
    expect(sessionIsRecent(new Date(now + 60 * 60_000), now)).toBe(false);
  });
});

describe("scrubAuditDetail", () => {
  const who = { userId: "11111111-2222-3333-4444-555555555555", email: "Ana@School.rw" };
  it("drops identifying keys and values, keeps the rest", () => {
    const out = scrubAuditDetail(
      { courseId: "c1", name: "Ana", email: "ana@school.rw", role: "teacher", userId: who.userId, studentId: who.userId, count: 3, mode: "personal" },
      who,
    );
    expect(out).toEqual({ courseId: "c1", role: "teacher", count: 3, mode: "personal" });
  });
  it("walks nested objects and arrays", () => {
    const out = scrubAuditDetail({ to: { seats: 5, contactName: "A" }, ids: [who.userId, "other"], note: "x", list: [{ ip: "1.2.3.4", n: 1 }] }, who);
    expect(out).toEqual({ to: { seats: 5 }, ids: ["other"], list: [{ n: 1 }] });
  });
  it("drops any string that holds their email", () => {
    expect(scrubAuditDetail({ subject: "Invite for ana@school.rw" , kind: "x" }, who)).toEqual({ kind: "x" });
  });
  it("leaves another person's longer address alone", () => {
    const a = { userId: who.userId, email: "a@b.co" };
    expect(scrubAuditDetail({ invited: "aa@b.co", other: "a@b.com", dotted: "x.a@b.co", kind: "x" }, a)).toEqual({
      invited: "aa@b.co", other: "a@b.com", dotted: "x.a@b.co", kind: "x",
    });
    expect(scrubAuditDetail({ invited: "A@B.CO", kind: "x" }, a)).toEqual({ kind: "x" });
  });
  it("always returns an object", () => {
    expect(scrubAuditDetail(null, who)).toEqual({});
    expect(scrubAuditDetail([1], who)).toEqual({});
  });
});

describe("withoutSecrets", () => {
  it("removes password, token and key fields at any depth, and keeps dates", () => {
    const d = new Date();
    const out = withoutSecrets({ a: 1, password: "h", nested: [{ accessToken: "t", refreshToken: "r", idToken: "i", token: "s", ok: d }], apiKeyEnc: "k", bytes: "b" });
    expect(out).toEqual({ a: 1, nested: [{ ok: d }] });
  });
});

describe("limits and cookies", () => {
  it("states every cap in the export note", () => {
    for (const n of Object.values(EXPORT_LIMITS)) expect(EXPORT_LIMIT_NOTE).toContain(n.toLocaleString("en"));
  });
  it("clears Better Auth's session cookies, with the secure prefix on https", () => {
    const plain = clearedSessionCookies(false);
    expect(plain).toContain("elimora.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
    expect(plain.some((c) => c.startsWith("__Secure-"))).toBe(false);
    const secure = clearedSessionCookies(true);
    expect(secure).toContain("__Secure-elimora.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure");
    expect(secure.every((c) => /Max-Age=0/.test(c))).toBe(true);
  });
});

describe("holdsEmail", () => {
  it("matches the whole address, ignoring case", () => {
    expect(holdsEmail("a@b.co", "a@b.co")).toBe(true);
    expect(holdsEmail(" A@B.Co ".trim(), "a@b.co")).toBe(true);
    expect(holdsEmail("Invite for a@b.co.", "a@b.co")).toBe(true);
    expect(holdsEmail("to: a@b.co, c@d.rw", "a@b.co")).toBe(true);
    expect(holdsEmail("<a@b.co>", "a@b.co")).toBe(true);
  });
  it("never matches a longer address that contains it", () => {
    expect(holdsEmail("aa@b.co", "a@b.co")).toBe(false);
    expect(holdsEmail("a@b.com", "a@b.co")).toBe(false);
    expect(holdsEmail("a@b.co.uk", "a@b.co")).toBe(false);
    expect(holdsEmail("x.a@b.co", "a@b.co")).toBe(false);
    expect(holdsEmail("x+a@b.co", "a@b.co")).toBe(false);
    expect(holdsEmail("aa@b.co and a@b.co", "a@b.co")).toBe(true);
    expect(holdsEmail("anything", "")).toBe(false);
  });
});

describe("detailMentions", () => {
  const who = { userId: "11111111-2222-3333-4444-555555555555", email: "a@b.co" };
  it("finds their id or email at any depth", () => {
    expect(detailMentions({ x: [{ studentId: who.userId }] }, who)).toBe(true);
    expect(detailMentions({ to: "A@b.co" }, who)).toBe(true);
  });
  it("ignores someone else's longer address", () => {
    expect(detailMentions({ email: "aa@b.co", ids: ["other"] }, who)).toBe(false);
  });
});

describe("mailboxOf", () => {
  it("agrees with the organisation-request mailbox key", () => {
    for (const e of ["A.B+x@Gmail.com", "a.b@googlemail.com", "ana+1@school.rw", "plain@b.co", "no-at-sign"]) expect(mailboxOf(e), e).toBe(mailboxKey(e));
  });
});

describe("rateLimitKeyIsTheirs", () => {
  const who = { userId: "11111111-2222-3333-4444-555555555555", email: "a.b+x@gmail.com" };
  it("compares whole ':' parts", () => {
    expect(rateLimitKeyIsTheirs(`app:privacy-delete:${who.userId}`, who)).toBe(true);
    expect(rateLimitKeyIsTheirs("app:signup-exists:A.B+x@gmail.com", who)).toBe(true);
    expect(rateLimitKeyIsTheirs("app:org-request-email:ab@gmail.com", who)).toBe(true);
    expect(rateLimitKeyIsTheirs("app:signup-exists:aa.b+x@gmail.com", who)).toBe(false);
    expect(rateLimitKeyIsTheirs(`app:x:${who.userId}0`, who)).toBe(false);
  });
});

describe("who is kept on a deleted staff member's lines", () => {
  it("keeps the actor on staff actions on other people only", () => {
    for (const a of ["student.view", "guardian_consent.record", "member.role", "report.export", "attempt.mark"]) expect(keepsActor(a), a).toBe(true);
    for (const a of ["privacy.export", "signup", "code.redeem", "invitation.accept", "memory.delete"]) expect(keepsActor(a), a).toBe(false);
  });
  it("shows a former staff member when the name is gone", () => {
    expect(actorText("Jean Mugisha", { actorRole: "teacher" })).toBe("Jean Mugisha");
    expect(actorText(null, { actorRole: "teacher" })).toBe("A former staff member");
    expect(actorText(null, {})).toBe("Someone");
    expect(actorText("  ", null)).toBe("Someone");
  });
  it("names both co-owned organisations in the sole-owner message", () => {
    expect(soleOwnerMessage(["A", "B"])).toBe("You are the only owner of A and B. Hand the organisation to another administrator first.");
  });
});

describe("activity words for every logged view", () => {
  it("has its own line for each kind", () => {
    for (const k of STUDENT_VIEW_KINDS) expect(studentViewText({ what: k }), k).not.toBe("viewed students' work");
    expect(studentViewText({ what: "exam answers" }, { studentName: "Alice", spaceName: "Biology" })).toBe("opened the written test answers of Alice in Biology");
    expect(studentViewText({ what: "test results" })).toBe("viewed the class's test results");
    expect(studentViewText({ what: "course results" }, { spaceName: "Chem" })).toBe("viewed each student's results in Chem");
  });
});
