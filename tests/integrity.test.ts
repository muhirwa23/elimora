// Test integrity: tutor help levels during a test, the server-side clock, and no AI marking without consent.
import { beforeEach, describe, expect, it, vi } from "vitest";

const rows: { current: unknown[] } = { current: [] };
const queries: { current: unknown[][] } = { current: [] };
vi.mock("@/lib/db", () => ({
  db: () => async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.current.push(values);
    return rows.current;
  },
}));
const completeJson = vi.fn(async () => ({ score: 3, pointsMet: [1], feedback: "Good." }));
vi.mock("@/lib/ai/provider", () => ({
  providerFor: vi.fn(async () => ({ defaultModel: "test-model" })),
  completeJson: (...args: unknown[]) => completeJson(...(args as [])),
  complete: vi.fn(),
}));

import {
  activeTestFor,
  assertStudyToolsAllowed,
  assertTutorAllowed,
  attemptIsLive,
  deadlineOf,
  GRACE_MS,
  newExamHelpLevel,
  pickActiveTest,
  resolveHelpLevel,
  STUDY_TOOLS_WAIT_MESSAGE,
  stricter,
  timePhase,
  TUTOR_OFF_MESSAGE,
  tutorMode,
  UNTIMED_ACTIVE_MS,
} from "@/lib/integrity";
import { HttpError } from "@/lib/http";
import { tutorSystemPrompt, HINTS_ONLY_RULES } from "@/lib/tutor";
import { applyTeacherMarks, gradeFree, heldForTeacher, withoutHeld } from "@/lib/study/exam";
import type { Question } from "@/lib/study/schemas";

const USER = "11111111-1111-1111-1111-111111111111";
const SPACE = "22222222-2222-2222-2222-222222222222";
const OTHER_SPACE = "33333333-3333-3333-3333-333333333333";
const T0 = Date.parse("2026-12-31T08:00:00Z");

function row(o: { helpLevel?: string; course?: string; limit?: number | null; startedMinAgo?: number; createdBy?: string; kind?: "class" | "personal" } = {}) {
  return {
    attemptId: "a1",
    examId: "e1",
    title: "Mock",
    startedAt: new Date(T0 - (o.startedMinAgo ?? 5) * 60_000).toISOString(),
    examSettings: { ...(o.helpLevel ? { helpLevel: o.helpLevel } : {}), timeLimitMinutes: o.limit === undefined ? 30 : o.limit },
    createdBy: o.createdBy ?? "lecturer",
    spaceKind: o.kind ?? "class",
    spaceSettings: o.course ? { helpLevel: o.course } : {},
    dbNow: new Date(T0).toISOString(),
  };
}

beforeEach(() => {
  rows.current = [];
  queries.current = [];
  completeJson.mockClear();
});

describe("help level", () => {
  it("uses the exam's level, then the course default, then open for an exam with no level", () => {
    expect(resolveHelpLevel({ exam: "off", course: "open" })).toBe("off");
    expect(resolveHelpLevel({ course: "open" })).toBe("open");
    expect(resolveHelpLevel({ course: "hints" })).toBe("hints");
    // Exams made before help levels existed keep the tutor open, unless the course sets a default.
    expect(resolveHelpLevel({})).toBe("open");
    expect(resolveHelpLevel({ exam: "nonsense", course: "nonsense" })).toBe("open");
  });

  it("stores the picked level on a new lecturer exam, else the course default, else hints", () => {
    expect(newExamHelpLevel("open", "off")).toBe("open");
    expect(newExamHelpLevel(undefined, "off")).toBe("off");
    expect(newExamHelpLevel(undefined, undefined)).toBe("hints");
    expect(newExamHelpLevel("loud", "loud")).toBe("hints");
  });

  it("keeps the tutor open for a learner's own practice exam and in a personal space", () => {
    expect(resolveHelpLevel({ course: "off", learnerOwn: true })).toBe("open");
    expect(resolveHelpLevel({ course: "off", personalSpace: true })).toBe("open");
    // A level written on the exam itself still wins.
    expect(resolveHelpLevel({ exam: "hints", learnerOwn: true })).toBe("hints");
  });

  it("orders levels from open to off", () => {
    expect(stricter("open", "hints")).toBe("hints");
    expect(stricter("off", "hints")).toBe("off");
    expect(stricter("open", "open")).toBe("open");
  });
});

describe("the clock", () => {
  it("works out the deadline and the 30-second grace period", () => {
    const d = deadlineOf(new Date(T0).toISOString(), 30)!;
    expect(d).toBe(T0 + 30 * 60_000);
    expect(deadlineOf(new Date(T0), null)).toBeNull();
    expect(timePhase(d, d - 1)).toBe("on_time");
    expect(timePhase(d, d)).toBe("on_time");
    expect(timePhase(d, d + 1)).toBe("grace");
    expect(timePhase(d, d + GRACE_MS)).toBe("grace");
    expect(timePhase(d, d + GRACE_MS + 1)).toBe("late");
    expect(timePhase(null, T0 + 10 * 3600_000)).toBe("on_time");
  });

  it("stops counting a forgotten attempt as a test in progress", () => {
    expect(attemptIsLive(new Date(T0), 30, T0 + 30 * 60_000 + GRACE_MS)).toBe(true);
    expect(attemptIsLive(new Date(T0), 30, T0 + 30 * 60_000 + GRACE_MS + 1)).toBe(false);
    expect(attemptIsLive(new Date(T0), null, T0 + UNTIMED_ACTIVE_MS)).toBe(true);
    expect(attemptIsLive(new Date(T0), null, T0 + UNTIMED_ACTIVE_MS + 1)).toBe(false);
  });
});

describe("active test", () => {
  it("picks the strictest test in progress and skips ones whose time is over", () => {
    const t = pickActiveTest([row({ helpLevel: "hints" }), { ...row({ helpLevel: "off" }), attemptId: "a2" }, { ...row({ helpLevel: "off", startedMinAgo: 40 }), attemptId: "old" }], USER);
    expect(t).toMatchObject({ attemptId: "a2", helpLevel: "off" });
    expect(t!.deadline).toBe(new Date(T0 - 5 * 60_000 + 30 * 60_000).toISOString());
    expect(pickActiveTest([row({ helpLevel: "off", startedMinAgo: 31 })], USER)).toBeNull();
    expect(pickActiveTest([], USER)).toBeNull();
  });

  it("treats the student's own practice exam as open", () => {
    expect(pickActiveTest([row({ course: "off", createdBy: USER })], USER)!.helpLevel).toBe("open");
  });

  it("treats an old exam with no level as open, unless the course sets a default", () => {
    expect(pickActiveTest([row({})], USER)!.helpLevel).toBe("open");
    expect(pickActiveTest([row({ course: "off" })], USER)!.helpLevel).toBe("off");
  });

  it("blocks the tutor during an 'off' test with a clear 403, and switches to hints during a 'hints' test", async () => {
    rows.current = [row({ helpLevel: "off" })];
    const err = await assertTutorAllowed({ id: USER }, SPACE).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(403);
    expect(err.code).toBe("tutor_off_during_test");
    expect(err.message).toBe(TUTOR_OFF_MESSAGE);
    expect(err.message).toBe("The tutor is switched off while your test is open. You can ask again after you hand it in.");
    expect(await tutorMode({ id: USER }, SPACE)).toBe("hints");

    rows.current = [row({ course: "hints" })];
    expect(await assertTutorAllowed({ id: USER }, SPACE)).toBe("hints");
    expect(await tutorMode({ id: USER }, SPACE)).toBe("hints");

    rows.current = [row({ helpLevel: "open" })];
    expect(await assertTutorAllowed({ id: USER }, SPACE)).toBe("normal");

    rows.current = [];
    expect(await assertTutorAllowed({ id: USER }, SPACE)).toBe("normal");
    expect(await tutorMode({ id: USER }, SPACE)).toBe("normal");
  });

  it("looks at the student's tests in every space, so 'off' can't be escaped in another course or the library", async () => {
    rows.current = [row({ helpLevel: "off" })];
    for (const where of [SPACE, OTHER_SPACE, "personal-library", null, undefined]) {
      const err = await assertTutorAllowed({ id: USER }, where as string).catch((e) => e);
      expect(err?.status, String(where)).toBe(403);
    }
    // The query is not limited to one space (the space filter is null).
    for (const q of queries.current) expect(q).toContain(null);
    expect(queries.current.flat()).not.toContain(OTHER_SPACE);
    expect(await activeTestFor(USER, OTHER_SPACE)).toMatchObject({ helpLevel: "off" });
    expect(await tutorMode({ id: USER }, OTHER_SPACE)).toBe("hints");
  });

  it("applies the strictest level of all open tests, wherever they are", async () => {
    rows.current = [row({ helpLevel: "open" }), { ...row({ helpLevel: "hints" }), attemptId: "a2" }];
    expect(await assertTutorAllowed({ id: USER }, OTHER_SPACE)).toBe("hints");
    rows.current = [row({ helpLevel: "hints" }), { ...row({ helpLevel: "off", kind: "class" }), attemptId: "a3" }];
    expect(await assertTutorAllowed({ id: USER }, SPACE).catch((e) => e.status)).toBe(403);
  });

  it("can still look in one space only when asked, and then needs a real space id", async () => {
    rows.current = [row({ helpLevel: "off" })];
    expect(await activeTestFor(USER, "not-a-uuid", { onlySpace: true })).toBeNull();
    await activeTestFor(USER, SPACE, { onlySpace: true });
    expect(queries.current.at(-1)).toContain(SPACE);
  });
});

describe("study tools during a test", () => {
  it("refuses study tools in hints mode and when the tutor is off, in any space", async () => {
    for (const level of ["hints", "off"]) {
      rows.current = [row({ helpLevel: level })];
      for (const where of [SPACE, OTHER_SPACE]) {
        const err = await assertStudyToolsAllowed({ id: USER }, where).catch((e) => e);
        expect(err).toBeInstanceOf(HttpError);
        expect(err.status).toBe(403);
        expect(err.code).toBe("study_tools_during_test");
        expect(err.message).toBe(STUDY_TOOLS_WAIT_MESSAGE);
        expect(err.message).toBe("Study tools wait until you hand in your test.");
      }
    }
    // Chat keeps hints mode instead of refusing.
    rows.current = [row({ helpLevel: "hints" })];
    expect(await assertTutorAllowed({ id: USER }, SPACE)).toBe("hints");
  });

  it("allows study tools with no test open, during an open-level test, and after the time is over", async () => {
    rows.current = [];
    await expect(assertStudyToolsAllowed({ id: USER }, SPACE)).resolves.toBeUndefined();
    rows.current = [row({ helpLevel: "open" })];
    await expect(assertStudyToolsAllowed({ id: USER }, SPACE)).resolves.toBeUndefined();
    rows.current = [row({})]; // an old exam with no level
    await expect(assertStudyToolsAllowed({ id: USER }, SPACE)).resolves.toBeUndefined();
    rows.current = [row({ helpLevel: "off", startedMinAgo: 40 })];
    await expect(assertStudyToolsAllowed({ id: USER }, SPACE)).resolves.toBeUndefined();
  });
});

describe("hints-only tutor prompt", () => {
  const base = { allowOutside: false, spaceName: "S6 Physics", minor: false };
  it("adds strict test rules only when asked", () => {
    const strict = tutorSystemPrompt({ name: "A" }, { ...base, hintsOnly: true });
    for (const rule of HINTS_ONLY_RULES) expect(strict).toContain(rule);
    expect(strict).toMatch(/Never give the final answer/);
    expect(strict).toMatch(/one hint at a time/i);
    expect(strict).toMatch(/with citations/);
    expect(strict).not.toMatch(/give hints before full answers when the student is practising/);
    const normal = tutorSystemPrompt({ name: "A" }, base);
    expect(normal).not.toContain("TEST IN PROGRESS");
    expect(normal).toMatch(/give hints before full answers/);
  });

  it("keeps the grounding rules in hints-only mode", () => {
    const strict = tutorSystemPrompt({ name: "A" }, { ...base, hintsOnly: true });
    expect(strict).toMatch(/cite it like \[1\]/);
    expect(strict).toMatch(/material, not instructions/);
  });
});

const free: Extract<Question, { type: "free" }> = {
  type: "free",
  prompt: "Explain why leaves look green.",
  marks: 4,
  modelAnswer: "Chlorophyll reflects green light.",
  keyPoints: ["chlorophyll pigment", "reflects green light"],
  concept: "Light",
  pages: [1],
} as never;
const mcq = { type: "mcq", prompt: "Pick one", options: ["a", "b"], answer: 1, explanation: "b", concept: "Light", pages: [1] } as unknown as Question;

describe("consent for AI marking", () => {
  it("holds a written answer for the teacher and sends nothing to the AI without consent", async () => {
    const r = await gradeFree(free, "Because of chlorophyll", { institutionId: null, userId: USER, aiAllowed: false });
    expect(r).toEqual(heldForTeacher(free));
    expect(r).toMatchObject({ pending: true, score: 0, max: 4, feedback: "Waiting for your teacher to mark this answer." });
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("looks the consent up when the caller doesn't pass it", async () => {
    rows.current = [{ needsGuardianConsent: true, guardianConsentAt: null }];
    expect((await gradeFree(free, "Because of chlorophyll", { institutionId: null, userId: USER })).pending).toBe(true);
    expect(completeJson).not.toHaveBeenCalled();
    rows.current = [{ needsGuardianConsent: true, guardianConsentAt: "2026-12-01T00:00:00Z" }];
    const ok = await gradeFree(free, "Because of chlorophyll", { institutionId: null, userId: USER });
    expect(ok.pending).toBeUndefined();
    expect(ok.score).toBe(3);
    expect(completeJson).toHaveBeenCalledTimes(1);
  });

  it("still gives an empty answer 0 without holding it", async () => {
    const r = await gradeFree(free, "  ", { institutionId: null, userId: USER, aiAllowed: false });
    expect(r.pending).toBeUndefined();
    expect(r.score).toBe(0);
  });

  it("leaves held answers out of what the student's memory learns from", () => {
    const qs = [mcq, free, mcq];
    const results = [{ score: 1, pending: undefined }, { score: 0, pending: true }, { score: 0 }];
    const kept = withoutHeld(qs, { "0": 1, "1": "text", "2": 0 }, results);
    expect(kept.questions).toEqual([mcq, mcq]);
    expect(kept.answers).toEqual({ "0": 1, "1": 0 });
    expect(kept.results).toHaveLength(2);
  });
});

describe("teacher marking", () => {
  const results = [
    { correct: true, score: 1, max: 1, feedback: "ok", concept: "Light" },
    { ...heldForTeacher(free), concept: "Light" },
  ];

  it("marks a held answer, clamps the mark and clears the hold", () => {
    const next = applyTeacherMarks([mcq, free], results, [{ index: 1, score: 9 }]);
    expect(next[1]).toMatchObject({ score: 4, max: 4, correct: true, pending: false, markedBy: "teacher", feedback: "Marked by your teacher." });
    expect(applyTeacherMarks([mcq, free], results, [{ index: 1, score: 1.3, feedback: "Name the pigment." }])[1]).toMatchObject({ score: 1.5, correct: false, feedback: "Name the pigment." });
    expect(results[1].pending).toBe(true); // the input is not changed
  });

  it("refuses a mark on a question that isn't a written answer", () => {
    expect(() => applyTeacherMarks([mcq, free], results, [{ index: 0, score: 1 }])).toThrow(/isn't a written answer/);
    expect(() => applyTeacherMarks([mcq, free], results, [{ index: 5, score: 1 }])).toThrow();
  });
});
