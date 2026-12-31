import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { isStuck, kindState, median, missingKinds, parsePrepareFlag, PREPARE_KINDS, SETUP_STUCK_MS, shouldPrepareOnUpload, timeToReadyMs, type PrepareChoice } from "@/lib/setup";
import { SETUP_TIMING_SQL } from "@/lib/schema-0019";
import { formatDuration, ofMaterials } from "@/components/setup/format";

const lecturer: PrepareChoice = { spaceKind: "class", access: "manage", purpose: "material", aiAllowed: true, requested: true };

describe("who gets material prepared on upload", () => {
  it("prepares a course lecturer's class material when they left the box ticked", () => {
    expect(shouldPrepareOnUpload(lecturer)).toBe(true);
  });
  it("never prepares when the box was unticked", () => {
    expect(shouldPrepareOnUpload({ ...lecturer, requested: false })).toBe(false);
  });
  it("never prepares a personal library, even its owner's", () => {
    expect(shouldPrepareOnUpload({ ...lecturer, spaceKind: "personal" })).toBe(false);
  });
  it("never prepares a student's or a contributor's upload", () => {
    expect(shouldPrepareOnUpload({ ...lecturer, access: "learn" })).toBe(false);
    expect(shouldPrepareOnUpload({ ...lecturer, access: "contribute" })).toBe(false);
  });
  it("never prepares a syllabus or past paper", () => {
    expect(shouldPrepareOnUpload({ ...lecturer, purpose: "syllabus" })).toBe(false);
    expect(shouldPrepareOnUpload({ ...lecturer, purpose: "past_paper" })).toBe(false);
  });
  it("never prepares for someone whose work may not go to the AI yet", () => {
    expect(shouldPrepareOnUpload({ ...lecturer, aiAllowed: false })).toBe(false);
  });
  it("reads the upload's flag from a form field or JSON", () => {
    for (const yes of [true, "1", "on", "true"]) expect(parsePrepareFlag(yes)).toBe(true);
    for (const no of [false, "0", "", null, undefined, "yes please", 1]) expect(parsePrepareFlag(no)).toBe(false);
  });
});

describe("which sets are made", () => {
  it("prepares a lesson, a quiz and flashcards", () => {
    expect([...PREPARE_KINDS]).toEqual(["whiteboard", "quiz", "flashcards"]);
  });
  it("reads one kind's state from its sets", () => {
    expect(kindState([])).toBe("none");
    expect(kindState(["failed"])).toBe("failed");
    expect(kindState(["failed", "queued"])).toBe("making");
    expect(kindState(["running"])).toBe("making");
    expect(kindState(["failed", "running", "ready"])).toBe("ready");
  });
  it("makes only the kinds with no set or only failed ones", () => {
    expect(missingKinds({ whiteboard: "ready", quiz: "making", flashcards: "none" })).toEqual(["flashcards"]);
    expect(missingKinds({ whiteboard: "failed", quiz: "none", flashcards: "ready" })).toEqual(["whiteboard", "quiz"]);
    expect(missingKinds({ whiteboard: "ready", quiz: "ready", flashcards: "making" })).toEqual([]);
  });
});

describe("time to ready", () => {
  const t0 = new Date("2027-01-10T08:00:00Z");
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  it("runs from upload to the last of the document and its three sets being ready", () => {
    expect(timeToReadyMs({ createdAt: t0, readyAt: at(30) }, { whiteboard: at(200), quiz: at(90), flashcards: at(120) })).toBe(200_000);
  });
  it("accepts ISO strings", () => {
    expect(timeToReadyMs({ createdAt: t0.toISOString(), readyAt: at(30).toISOString() }, { whiteboard: at(40).toISOString(), quiz: at(50).toISOString(), flashcards: at(60).toISOString() })).toBe(60_000);
  });
  it("is unknown until everything is ready", () => {
    expect(timeToReadyMs({ createdAt: t0, readyAt: null }, { whiteboard: at(1), quiz: at(1), flashcards: at(1) })).toBeNull();
    expect(timeToReadyMs({ createdAt: t0, readyAt: at(5) }, { whiteboard: at(1), quiz: at(1) })).toBeNull();
    expect(timeToReadyMs({ createdAt: null, readyAt: at(5) }, { whiteboard: at(1), quiz: at(1), flashcards: at(1) })).toBeNull();
  });
  it("never goes below zero (clock skew between servers)", () => {
    expect(timeToReadyMs({ createdAt: t0, readyAt: at(-2) }, { whiteboard: at(-1), quiz: at(-1), flashcards: at(-1) })).toBe(0);
  });
  it("takes the median of odd and even counts, and none of nothing", () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("how times are shown", () => {
  it("puts durations in plain words", () => {
    expect(formatDuration(null)).toBe("–");
    expect(formatDuration(400)).toBe("1 s");
    expect(formatDuration(42_000)).toBe("42 s");
    expect(formatDuration(4 * 60_000 + 10_000)).toBe("4 min");
    expect(formatDuration(15 * 60_000)).toBe("15 min");
    expect(formatDuration(65 * 60_000)).toBe("1 h 5 min");
    expect(formatDuration(120 * 60_000)).toBe("2 h");
  });
  it("counts materials", () => {
    expect(ofMaterials(2, 3)).toBe("2 of 3 materials");
    expect(ofMaterials(1, 1)).toBe("1 material");
    expect(ofMaterials(0, 1)).toBe("0 of 1 material");
  });
});

describe("migration 0019 at runtime", () => {
  it("matches db/migrations/0019_setup_timing.sql", () => {
    expect(SETUP_TIMING_SQL).toBe(fs.readFileSync("db/migrations/0019_setup_timing.sql", "utf8"));
  });
});

describe("stuck sets", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  it("a set queued or running for more than 10 minutes is stuck", () => {
    expect(SETUP_STUCK_MS).toBe(10 * 60_000);
    expect(isStuck("queued", new Date(now - 11 * 60_000), now)).toBe(true);
    expect(isStuck("running", new Date(now - 11 * 60_000).toISOString(), now)).toBe(true);
    expect(isStuck("running", new Date(now - 9 * 60_000), now)).toBe(false);
    expect(isStuck("ready", new Date(now - 60 * 60_000), now)).toBe(false);
    expect(isStuck("failed", new Date(now - 60 * 60_000), now)).toBe(false);
    expect(isStuck("queued", null, now)).toBe(false);
  });
  it("a stuck set counts after one being made and before a failed one, and is made again", () => {
    expect(kindState(["stuck"])).toBe("stuck");
    expect(kindState(["stuck", "failed"])).toBe("stuck");
    expect(kindState(["stuck", "queued"])).toBe("making");
    expect(kindState(["stuck", "ready"])).toBe("ready");
    expect(missingKinds({ whiteboard: "stuck", quiz: "making", flashcards: "ready" })).toEqual(["whiteboard"]);
  });
});
