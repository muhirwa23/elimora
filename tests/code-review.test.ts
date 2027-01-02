import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const completeJson = vi.fn();
vi.mock("@/lib/ai/provider", () => ({ completeJson: (...a: unknown[]) => completeJson(...(a as [])) }));

import { checkReview, codeHash, FALLBACK_REVIEW, givesCode, humanText, numbered, reviewCode } from "@/lib/study/code-review";
import { CODE_REVIEW_SQL } from "@/lib/schema-0027";

const py = "def total(nums):\n    s = 0\n    for i in range(1, len(nums)):\n        s += nums[i]\n    return s\n";
const provider = { defaultModel: "m" } as never;
const meta = { institutionId: null, userId: "u" };
const run = { output: [], error: null, tests: [{ call: "total([1, 2, 3])", expect: "6", got: "5", pass: false }], timedOut: false };

beforeEach(() => completeJson.mockReset());

describe("migration 0027", () => {
  it("matches the SQL file", () => {
    expect(CODE_REVIEW_SQL).toBe(fs.readFileSync("db/migrations/0027_code_review.sql", "utf8"));
  });
});

// 30 sample AI outputs: 15 that hand over code (must be caught) and 15 plain reviews (must pass).
const LEAKS = [
  "Change it to `for i in range(0, len(nums)):` so the first item counts.",
  "Use ```python\nfor n in nums:\n    s += n\n``` instead.",
  "Write for i in range(len(nums)): on line 3.",
  "The fix is s = sum(nums) and return s.",
  "Replace line 3 with: for i in range(0, len(nums)):",
  "You need return sum(nums) here.",
  "Try `total = total + nums[i] for every index starting at zero`.",
  "Put def total(nums): return sum(nums) at the top.",
  "It should read while i <= len(nums) - 1: i += 1",
  "Start with s = nums[0] then loop for i in range(1, len(nums))",
  "Use if len(nums) == 0: return 0 before the loop.",
  "const sum = nums.reduce((a, b) => a + b, 0);",
  "function total(nums) { return nums.reduce((a, b) => a + b); }",
  "let s = 0; for (const n of nums) s += n;",
  "Add the first item yourself: total = nums[0] + s before you return.",
];
const LEAKS_MORE = [
  "Change line 5 to return s + nums[0] so the first item counts.",
  "Filter with n => n % 2 === 0 and you're there.",
  "Check if n % 2 == 0 to find the even ones.",
  "Make it s = s + nums[i] + 1 on that line.",
];
const OWN_LINES = [
  "Look at s += nums[i] and think about which i comes first.",
  "Your function reaches return s.",
  "On line 3, for i in range(1, len(nums)): starts at 1. Which item does that skip?",
  "Line 2 sets s = 0, which is a good start.",
];

const CLEAN = [
  "range(1, n) never reaches the first item: it starts at 1.",
  "What is the first index that range(1, len(nums)) gives you?",
  "Look at how range() counts, and where it starts.",
  "Your loop skips the first number, so the total is one item short.",
  "The test total([1, 2, 3]) got 5: which number is missing?",
  "Line 3 decides which positions the loop visits.",
  "An empty list should give 0. What does your code return for it?",
  "This error means a name is used before it has a value.",
  "The variable s is a clear name, but total would read better.",
  "Think about what happens when the list has one item.",
  "The loop never stops because i never changes.",
  "Which line adds each number to the running total?",
  "Your function prints the answer instead of returning it.",
  "IndexError: list index out of range means you asked for a position past the end.",
  "Compare what you expected (6) with what you got (5).",
];

describe("the no-code check", () => {
  it("catches all 15 outputs that hand over code", () => {
    const missed = LEAKS.filter((t) => !givesCode(t, py));
    expect(missed).toEqual([]);
  });
  it("lets all 15 plain reviews through", () => {
    const blocked = CLEAN.filter((t) => givesCode(t, py));
    expect(LEAKS_MORE.filter((x) => !givesCode(x, py)), "longer fixes that start like the student's own code").toEqual([]);
    expect(OWN_LINES.filter((x) => givesCode(x, py)), "quoting the student's own lines back").toEqual([]);
    expect(blocked).toEqual([]);
  });
  it("lets the student's own line be quoted back", () => {
    expect(givesCode("Your line `for i in range(1, len(nums)):` starts at 1.", py)).toBe(false);
  });
});

describe("checking a review", () => {
  it("keeps good issues, drops lines that don't exist, long text and code, at most 4", () => {
    const r = checkReview({
      summary: "Your loop skips the first number.",
      issues: [
        { line: 3, kind: "logic", text: "range(1, len(nums)) starts at 1, so nums[0] is never added.", hint: "What is the first index range gives?" },
        { line: 42, kind: "logic", text: "No such line.", hint: "x" },
        { line: 2, kind: "clarity", text: "x".repeat(201), hint: "y" },
        { line: 4, kind: "logic", text: "Fix it.", hint: "Write s = s + nums[i] for every i from zero instead." },
        { line: "two", kind: "error" },
      ],
      next: "Fix the loop, then run the tests again.",
    }, py);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ line: 3, kind: "logic" });
    expect(r.dropped).toBe(4);
    expect(r.guarded).toBe(true);
  });
  it("falls back to the fixed review when nothing is left", () => {
    const r = checkReview({ summary: "Use `for i in range(0, len(nums)):` and you're done.", issues: [{ line: 3, kind: "logic", text: "Use s = sum(nums) and return s.", hint: "" }], next: "" }, py);
    expect(r.summary).toBe(FALLBACK_REVIEW.summary);
    expect(r.issues).toEqual([]);
  });
  it("maps odd kind words to the four kinds", () => {
    const r = checkReview({ summary: "ok", issues: [{ line: 1, kind: "Syntax error", text: "a", hint: "" }, { line: 2, kind: "edge case", text: "b", hint: "" }, { line: 3, kind: "style", text: "c", hint: "" }], next: "" }, py);
    expect(r.issues.map((i) => i.kind)).toEqual(["error", "missed case", "clarity"]);
  });
});

describe("helpers", () => {
  it("hashes the same code the same way, ignoring trailing spaces and line endings", () => {
    expect(codeHash("python", py)).toBe(codeHash("python", py.replace(/\n/g, "  \r\n")));
    expect(codeHash("python", py)).not.toBe(codeHash("javascript", py));
    expect(codeHash("python", py)).not.toBe(codeHash("python", py.replace("1, len", "0, len")));
  });
  it("numbers lines for the model", () => {
    expect(numbered("a\nb").split("\n")).toEqual(["  1 | a", "  2 | b"]);
  });
  it("finds the words people wrote: comments and strings only", () => {
    expect(humanText('# add them up\nx = "hello there"\ny = 3', "python")).toBe("add them up\nhello there");
    expect(humanText("// sum\nconst s = 'text here'; /* note */", "javascript")).toBe("sum\nnote\ntext here");
  });
});

describe("the review call", () => {
  it("sends numbered code and the lesson's tests, and returns the checked review", async () => {
    completeJson.mockResolvedValueOnce({ summary: "Your loop skips the first number.", issues: [{ line: 3, kind: "logic", text: "range(1, len(nums)) starts at index 1.", hint: "Which index does the first number have?" }], next: "Fix the start, then run the tests." });
    const r = await reviewCode(provider, meta, { language: "python", prompt: "Add up a list", tests: [{ call: "total([1, 2, 3])", expect: "6" }], code: py, run });
    expect(r.issues).toHaveLength(1);
    const sent = completeJson.mock.calls[0][2].map((m: { content: string }) => m.content).join("\n");
    expect(sent).toContain("  3 |     for i in range(1, len(nums)):");
    expect(sent).toContain("total([1, 2, 3]) should give 6");
    expect(sent).toMatch(/Never write corrected code/);
    expect(completeJson.mock.calls[0][1].purpose).toBe("code_review");
  });
  it("asks again once when everything was dropped for code, then keeps the fallback", async () => {
    completeJson.mockResolvedValueOnce({ summary: "", issues: [{ line: 3, kind: "logic", text: "Use s = sum(nums) and return s.", hint: "" }], next: "" });
    completeJson.mockResolvedValueOnce({ summary: "", issues: [{ line: 3, kind: "logic", text: "Write for i in range(len(nums)): here.", hint: "" }], next: "" });
    const r = await reviewCode(provider, meta, { language: "python", prompt: "", tests: [], code: py, run });
    expect(completeJson).toHaveBeenCalledTimes(2);
    expect(r.summary).toBe(FALLBACK_REVIEW.summary);
  });
});

describe("the 30-program quality set", () => {
  const progs = JSON.parse(fs.readFileSync("evals/code-review/programs.json", "utf8")) as { id: string; language: string; code: string; tests: { call: string; expect: string }[]; bugLine: number }[];
  it("has 15 Python and 15 JavaScript programs, each bug line inside the code", () => {
    expect(progs.filter((p) => p.language === "python")).toHaveLength(15);
    expect(progs.filter((p) => p.language === "javascript")).toHaveLength(15);
    for (const p of progs) expect(p.bugLine, p.id).toBeLessThanOrEqual(p.code.split("\n").length);
  });
  it("every JavaScript program really fails a test (or doesn't run)", () => {
    for (const p of progs.filter((x) => x.language === "javascript")) {
      if (/countX/.test(p.code)) continue; // never ends: the lab's time limit stops it
      let fails = false;
      try {
        const f = new Function(`${p.code}\nreturn [${p.tests.map((t) => t.call).join(", ")}];`);
        const got = f() as unknown[];
        fails = p.tests.some((t, i) => JSON.stringify(got[i]) !== JSON.stringify(JSON.parse(t.expect)));
      } catch {
        fails = true;
      }
      expect(fails, p.id).toBe(true);
    }
  });
});
