import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLEARED_BODY, LONG_RATE_LIMIT_PREFIXES, MAIL_KEEP_DAYS, RATE_LIMIT_KEEP_MS, mailDecision, rateLimitExpired,
} from "@/lib/privacy/retention";
import { STUDENT_VIEW_ACTION, viewDetail, viewLockKey } from "@/lib/privacy/access-log";
import { studentViewText } from "@/lib/privacy/view-text";
import { EMBED_MAX_TRIES, EMBED_RETRY_DAYS, EMBED_TRY_KEY_PREFIX, nextEmbedTryAt, uploaderAiAllowed, VIDEO_CONSENT_MESSAGE } from "@/lib/ingest";

const now = new Date("2027-01-31T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 864e5);

describe("mail retention", () => {
  it("keeps every email for 30 days", () => {
    for (const status of ["sent", "failed", "kept", "queued"]) {
      expect(mailDecision({ status, createdAt: daysAgo(MAIL_KEEP_DAYS - 1), bodyText: "Sign in: https://x/y" }, now)).toBe("keep");
    }
  });
  it("clears the body of old sent, failed and stuck emails, and deletes old kept ones", () => {
    expect(mailDecision({ status: "sent", createdAt: daysAgo(31), bodyText: "reset link" }, now)).toBe("clear");
    expect(mailDecision({ status: "failed", createdAt: daysAgo(31), bodyText: "reset link" }, now)).toBe("clear");
    expect(mailDecision({ status: "queued", createdAt: daysAgo(31), bodyText: "reset link" }, now)).toBe("clear");
    expect(mailDecision({ status: "kept", createdAt: daysAgo(31), bodyText: "reset link" }, now)).toBe("delete");
  });
  it("leaves an already cleared body alone (idempotent)", () => {
    expect(mailDecision({ status: "sent", createdAt: daysAgo(90), bodyText: CLEARED_BODY }, now)).toBe("keep");
  });
});

describe("rate limit retention", () => {
  const ms = now.getTime();
  it("deletes rows whose last window started more than 2 days ago", () => {
    expect(rateLimitExpired({ key: "app:register:1.2.3.4", lastRequest: ms - RATE_LIMIT_KEEP_MS - 1 }, ms)).toBe(true);
    expect(rateLimitExpired({ key: "app:register:1.2.3.4", lastRequest: ms - RATE_LIMIT_KEEP_MS + 1000 }, ms)).toBe(false);
    expect(rateLimitExpired({ key: "/sign-in/email1.2.3.4", lastRequest: ms - 3 * 864e5 }, ms)).toBe(true);
  });
  it("never deletes the voice pause, whose time is in the future while it runs", () => {
    expect(rateLimitExpired({ key: "app:tts-pause", lastRequest: ms + 60_000 }, ms)).toBe(false);
    expect(rateLimitExpired({ key: "app:tts-pause", lastRequest: ms - 10 * 864e5 }, ms)).toBe(false);
    expect(LONG_RATE_LIMIT_PREFIXES).toContain("app:tts-pause");
  });
  it("is longer than every limit window written in the app's code", () => {
    // Each rateLimit(key, max, windowMs) call with a literal window, e.g. 24 * 3600 * 1000.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(path.resolve(__dirname, "../src"));
    const windows: number[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/rateLimit\([^,]+,\s*[^,]+,\s*([0-9_ *]+)\)/g)) {
        windows.push(m[1].split("*").map((x) => Number(x.trim().replace(/_/g, ""))).reduce((a, b) => a * b, 1));
      }
    }
    expect(windows.length).toBeGreaterThan(10);
    for (const w of windows) expect(w).toBeLessThan(RATE_LIMIT_KEEP_MS);
  });
});

describe("staff view log", () => {
  it("keeps ids and the kind of view, never content", () => {
    expect(viewDetail({ studentId: "s1", institutionId: "i1", what: "student profile" })).toEqual({ what: "student profile", studentId: "s1" });
    expect(viewDetail({ spaceId: "c1", institutionId: "i1", what: "course questions" })).toEqual({ what: "course questions", spaceId: "c1" });
    expect(STUDENT_VIEW_ACTION).toBe("student.view");
  });
  it("locks per viewer, view and target", () => {
    const a = viewLockKey("u1", { spaceId: "c1", institutionId: "i", what: "course questions" });
    expect(a).toBe(viewLockKey("u1", { spaceId: "c1", institutionId: "i", what: "course questions" }));
    expect(a).not.toBe(viewLockKey("u2", { spaceId: "c1", institutionId: "i", what: "course questions" }));
    expect(a).not.toBe(viewLockKey("u1", { spaceId: "c1", institutionId: "i", what: "student next steps" }));
  });
  it("reads plainly in the activity log", () => {
    expect(studentViewText({ what: "student profile" }, { studentName: "Alice Uwase" })).toBe("opened the record of Alice Uwase");
    expect(studentViewText({ what: "student profile" })).toBe("opened the record of a student");
    expect(studentViewText({ what: "course questions" }, { spaceName: "Biology S5" })).toBe("viewed the class list and students' questions in Biology S5");
    expect(studentViewText({ what: "student next steps" })).toBe("viewed each student's next steps");
    expect(studentViewText({ what: "something new" })).toBe("viewed students' work");
  });
});

describe("consent before uploads go to the AI", () => {
  it("follows the same rule as aiAllowed", () => {
    expect(uploaderAiAllowed({ needsGuardianConsent: true, guardianConsentAt: null })).toBe(false);
    expect(uploaderAiAllowed({ needsGuardianConsent: true, guardianConsentAt: new Date() })).toBe(true);
    expect(uploaderAiAllowed({ needsGuardianConsent: false, guardianConsentAt: null })).toBe(true);
    expect(uploaderAiAllowed(null)).toBe(true);
  });
  it("says plainly why a video waits", () => {
    expect(VIDEO_CONSENT_MESSAGE).toBe("Video reading waits for a parent's or guardian's consent.");
  });
});

describe("embedding after consent gives up on documents that never embed", () => {
  const ms = now.getTime();
  const day = 864e5;
  it("waits 7 days after a failed try, and about 10 years after the third", () => {
    expect(EMBED_RETRY_DAYS).toBe(7);
    expect(EMBED_MAX_TRIES).toBe(3);
    expect(nextEmbedTryAt(1, ms)).toBe(ms + 7 * day);
    expect(nextEmbedTryAt(2, ms)).toBe(ms + 7 * day);
    expect(nextEmbedTryAt(3, ms)).toBeGreaterThan(ms + 3000 * day);
  });
  it("the 2-day purge of rate limits keeps a try's row while it waits, and a given-up row for good", () => {
    const key = EMBED_TRY_KEY_PREFIX + "00000000-0000-0000-0000-000000000000";
    const waiting = nextEmbedTryAt(1, ms);
    expect(rateLimitExpired({ key, lastRequest: waiting }, ms + 7 * day)).toBe(false);
    expect(rateLimitExpired({ key, lastRequest: waiting }, ms + 8 * day)).toBe(false);
    const givenUp = nextEmbedTryAt(EMBED_MAX_TRIES, ms);
    expect(rateLimitExpired({ key, lastRequest: givenUp }, ms + 5 * 365 * day)).toBe(false);
  });
});
