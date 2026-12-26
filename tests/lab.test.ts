import { describe, expect, it } from "vitest";
import { colName, compileMath, evaluateSheet, evalMath, ExprError, formatNumber, parse } from "../src/lib/study/expr";
import { alignRanges, checkLabAnswer, normaliseLab, normaliseStarter, settleLessonLabs } from "../src/lib/study/lab";
import { whiteboardSchema, whiteboardStepSchema } from "../src/lib/study/schemas";
import { answerSteps, echoesBoard } from "../src/lib/study/ask";

describe("formula engine: maths", () => {
  const f = (src: string, vars: Record<string, number> = {}) => evalMath(parse(src), vars);
  it("follows the usual order of operations, powers and brackets", () => {
    expect(f("2 + 3 * 4")).toBe(14);
    expect(f("(2 + 3) * 4")).toBe(20);
    expect(f("2^3^2")).toBe(512);
    expect(f("-2^2")).toBe(-4);
    expect(f("2^-1")).toBe(0.5);
    expect(f("10 / 4")).toBe(2.5);
    expect(f("50%")).toBe(0.5);
  });
  it("reads 2x and 3(x+1) as multiplication, with variables, constants and functions", () => {
    expect(f("2x + 1", { x: 3 })).toBe(7);
    expect(f("3(x+1)", { x: 1 })).toBe(6);
    expect(f("a*x^2 + b", { x: 2, a: 3, b: -1 })).toBe(11);
    expect(f("2sin(x)", { x: Math.PI / 2 })).toBeCloseTo(2);
    expect(f("sqrt(16) + abs(-2) + round(2.456, 2)")).toBeCloseTo(8.46);
    expect(f("2pi")).toBeCloseTo(2 * Math.PI);
    expect(f("3 × 4 ÷ 2")).toBe(6);
  });
  it("refuses anything that isn't a formula, and never runs code", () => {
    expect(() => parse("alert(1)")).not.toThrow(); // parses as a call...
    expect(() => compileMath("alert(1)", ["x"])).toThrow(ExprError); // ...but there is no such function
    expect(() => compileMath("constructor", ["x"])).toThrow(ExprError);
    expect(() => compileMath("toString(x)", ["x"])).toThrow(ExprError);
    expect(evaluateSheet({ A1: "=CONSTRUCTOR(1)" }).errors.A1).toBeTruthy();
    expect(() => compileMath("y + 1", ["x"])).toThrow(/"y" has no value/);
    expect(() => parse("2 +")).toThrow(ExprError);
    expect(() => parse("x; process.exit()")).toThrow(ExprError);
    expect(() => parse("(".repeat(60) + "1" + ")".repeat(60))).toThrow(/brackets/);
    expect(() => parse("1+".repeat(300) + "1")).toThrow(/too long/);
  });
});

describe("formula engine: spreadsheet", () => {
  it("works out formulas with cells, ranges and functions", () => {
    const r = evaluateSheet({ A1: "Item", B1: "Cost", B2: "50,000", B3: "12000", B4: "=B2*10%", B5: "=SUM(B2:B4)", B6: "=AVERAGE(B2:B4)", C1: "=MAX(B2:B4)-MIN(B2:B4)", C2: "=ROUND(B6, -3)", C3: "=COUNT(A1:B5)" });
    expect(r.values.B5).toBe(67000);
    expect(r.values.B6).toBeCloseTo(22333.33, 1);
    expect(r.values.C1).toBe(45000);
    expect(r.values.C2).toBe(22000);
    expect(r.values.C3).toBe(4);
    expect(r.values.A1).toBe("Item");
    expect(Object.keys(r.errors)).toEqual([]);
  });
  it("shows an error for loops, text in sums, unknown functions and division by zero, without hanging", () => {
    const r = evaluateSheet({ A1: "=B1", B1: "=A1", A2: "hello", A3: "=A2+1", A4: "=FOO(1)", A5: "=1/0", A6: "=A5+1" });
    expect(r.errors.B1).toMatch(/itself/);
    expect(r.errors.A1).toBeTruthy();
    expect(r.errors.A3).toMatch(/isn't a number/);
    expect(r.errors.A4).toMatch(/FOO/);
    expect(r.errors.A5).toMatch(/zero/);
    expect(r.errors.A6).toMatch(/A5 has an error/);
  });
  it("names columns and shows numbers without float noise", () => {
    expect([colName(0), colName(25), colName(26)]).toEqual(["A", "Z", "AA"]);
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(67000)).toBe("67,000");
    expect(formatNumber(1234.5678)).toBe("1,234.57");
  });
});

describe("labs in a lesson", () => {
  it("computes a graph task's answer itself instead of trusting the AI's number", () => {
    const lab = normaliseLab({ kind: "graph", title: "Line", functions: [{ expr: "m*x + c" }], params: [{ name: "m", min: -5, max: 5, value: 2 }, { name: "c", min: -5, max: 5, value: 1 }], task: { prompt: "y at x = 3?", atX: 3, answer: 99 } });
    expect(lab?.kind).toBe("graph");
    expect(lab?.kind === "graph" && lab.task?.answer).toBe(7);
  });
  it("computes a sheet task's answer from its solution formula and leaves that cell for the student", () => {
    const lab = normaliseLab({ kind: "sheet", cols: 2, rows: 5, cells: { A1: "Item", B1: "Cost", B2: "100", B3: "250", B4: "50", B5: "999" }, task: { prompt: "Total in B5", cell: "b5", solution: "=SUM(B2:B4)", answer: 1 } });
    expect(lab?.kind === "sheet" && lab.task).toMatchObject({ cell: "B5", answer: 400 });
    expect(lab?.kind === "sheet" && lab.cells.B5).toBeUndefined();
    expect(lab?.kind === "sheet" && checkLabAnswer(lab.task!, "400")).toBe(true);
    expect(lab?.kind === "sheet" && checkLabAnswer(lab.task!, 410)).toBe(false);
  });
  it("drops a lab whose formulas don't work, and keeps the lesson step", () => {
    expect(normaliseLab({ kind: "graph", functions: [{ expr: "x +* 2" }] })).toBeNull();
    expect(normaliseLab({ kind: "graph", functions: [{ expr: "k*x" }] })).toBeNull(); // k has no slider
    expect(normaliseLab({ kind: "video" })).toBeNull();
    const step = whiteboardStepSchema.parse({ say: "Try it", board: [], pages: [], lab: { kind: "graph", functions: [{ expr: "x +* 2" }] } });
    expect(step.lab).toBeNull();
  });
  it("gives a step with a lab no quick question as well", () => {
    const step = whiteboardStepSchema.parse({
      say: "Try it", board: [], pages: [],
      check: { prompt: "Q", options: ["a", "b"], answer: 0 },
      lab: { kind: "code", language: "javascript", starter: "function add(a, b) {}", tests: [{ call: "add(2, 3)", expect: "5" }] },
    });
    expect(step.check).toBeNull();
    expect(step.lab).toMatchObject({ kind: "code", tests: [{ call: "add(2, 3)", expect: "5" }] });
  });
  it("takes Python and JavaScript code labs, and turns an unknown language into JavaScript", () => {
    expect(normaliseLab({ kind: "code", language: "python", starter: "x = 1" })).toMatchObject({ language: "python" });
    expect(normaliseLab({ kind: "code", language: "cobol", starter: "x" })).toMatchObject({ language: "javascript" });
  });
});

/* Bugs found in the live test on Dec 26 (lesson generated by Gemini). */
describe("labs: fixes from the live test", () => {
  const budget = { A1: "Item", B1: "Cost", A2: "Rent", B2: "50000", A3: "Food", B3: "30000", A4: "Transport", B4: "10000", A5: "Data", B5: "5000", A6: "Total" };

  it("a lesson keeps at most two labs, and drops steps that only introduced the extra ones", () => {
    const graph = (i: number) => ({ kind: "graph", title: `G${i}`, functions: [{ expr: `x+${i}` }], task: { prompt: "Read y", atX: 1 } });
    const lesson = whiteboardSchema.parse({
      title: "Three labs",
      sections: [
        { title: "One", steps: [{ say: "Intro", board: [{ id: "a", type: "text", text: "hi" }] }, { say: "Try it", board: [], lab: graph(1) }] },
        { title: "Two", steps: [{ say: "More", board: [{ id: "b", type: "text", text: "x" }] }, { say: "Try it", board: [], lab: graph(2) }] },
        { title: "Three", steps: [{ say: "Last", board: [{ id: "c", type: "text", text: "y" }] }, { say: "Try it", board: [], lab: graph(3) }] },
        { title: "Four", steps: [{ say: "Only a lab", board: [], lab: graph(4) }] },
      ],
    });
    const labs = lesson.sections.flatMap((s) => s.steps.filter((st) => st.lab));
    expect(labs).toHaveLength(2);
    expect(lesson.sections[2].steps).toHaveLength(1);
    // A part whose only step had the extra lab keeps the step, without the lab.
    expect(lesson.sections[3].steps).toHaveLength(1);
    expect(lesson.sections[3].steps[0].lab).toBeNull();
  });

  it("a sheet lab's solution covers the numbers, not the heading (B1:B4 becomes B2:B5)", () => {
    const lab = normaliseLab({ kind: "sheet", cols: 2, rows: 6, cells: budget, task: { prompt: "Total cost?", cell: "B6", solution: "=SUM(B1:B4)" } });
    expect(lab?.kind === "sheet" && lab.task?.solution).toBe("=SUM(B2:B5)");
    expect(lab?.kind === "sheet" && lab.task?.answer).toBe(95000);
    expect(alignRanges("=SUM(B2:B5)", budget).changes).toEqual({});
    // A range wholly on numbers is meant as written, even when it's only part of the column.
    expect(alignRanges("=SUM(B2:B3)", budget).text).toBe("=SUM(B2:B3)");
    // One that sits just off the numbers is moved onto them; one far from any numbers is left alone.
    expect(alignRanges("=SUM(B6:B9)", budget).text).toBe("=SUM(B2:B5)");
    expect(alignRanges("=SUM(B9:B12)", budget).text).toBe("=SUM(B9:B12)");
    expect(alignRanges("=AVERAGE(A2:A5)", budget).text).toBe("=AVERAGE(A2:A5)"); // words, not numbers: left alone
  });

  it("the lesson's own text teaches the same range as the lab's data", () => {
    const lesson = whiteboardSchema.parse({
      title: "Budget",
      sections: [
        {
          title: "Adding up costs",
          steps: [
            { say: "To add the costs, type =SUM(B1:B4) in the total cell.", board: [{ id: "f", type: "math", latex: "=SUM(B1:B4)" }, { id: "t", type: "text", text: "Use =SUM(B1:B4)" }] },
            { say: "Now try it in the sheet below.", board: [], lab: { kind: "sheet", cols: 2, rows: 6, cells: budget, task: { prompt: "Total?", cell: "B6", solution: "=SUM(B1:B4)" } } },
          ],
        },
        { title: "Another part", steps: [{ say: "Elsewhere, =SUM(B1:B4) means something else.", board: [] }] },
      ],
    });
    const [teach] = lesson.sections[0].steps;
    expect(teach.say).toBe("To add the costs, type =SUM(B2:B5) in the total cell.");
    expect(teach.board[0].latex).toBe("=SUM(B2:B5)");
    expect(teach.board[1].text).toBe("Use =SUM(B2:B5)");
    expect(teach.board[0].id).toBe("f");
    // Only the lab's own part is changed.
    expect(lesson.sections[1].steps[0].say).toContain("B1:B4");
  });

  it("Python starter code with a missing indent is fixed so it runs as given", () => {
    expect(normaliseStarter("python", "def area(r):\nreturn 3.14 * r * r", [])).toBe("def area(r):\n    return 3.14 * r * r\n");
    // A comment between the ":" line and the body moves in with it.
    expect(normaliseStarter("python", "def square(n):\n# return n times n\nreturn 0", [])).toBe("def square(n):\n    # return n times n\n    return 0\n");
    // Tabs, Windows line ends and shared indentation are tidied.
    expect(normaliseStarter("python", "    def f(x):\r\n    \treturn x\r\n", [])).toBe("def f(x):\n    return x\n");
    // Valid code is kept exactly.
    const ok = 'import random\n\ndef estimate(n):\n    inside = 0\n    for _ in range(n):\n        x, y = random.random(), random.random()\n        if x * x + y * y <= 1:\n            inside += 1\n    return 4 * inside / n\n';
    expect(normaliseStarter("python", ok, [])).toBe(ok);
    // Brackets and strings spanning lines aren't read as blocks.
    const multi = 'def f():\n    data = [\n  1,\n  2,\n    ]\n    text = """\nnot: code\n"""\n    return data\n';
    expect(normaliseStarter("python", multi, [])).toBe(multi);
  });

  it("starter code that still can't run is replaced by a skeleton from the tests", () => {
    const broken = "def area(r):\n    x = 1\n      return x";
    expect(normaliseStarter("python", broken, [{ call: "area(2)" }, { call: "area(3)" }])).toBe("def area(a):\n    # Write your code here\n    pass\n");
    expect(normaliseStarter("javascript", "", [{ call: "add(2, [3, 4])" }])).toBe("function add(a, b) {\n  // Write your code here\n}\n");
    const lab = normaliseLab({ kind: "code", language: "python", starter: "def add(a, b):\nreturn a + b", tests: [{ call: "add(1, 2)", expect: "3" }] });
    expect(lab?.kind === "code" && lab.starter).toBe("def add(a, b):\n    return a + b\n");
  });
});

describe("answers to a raised hand", () => {
  const step = (say: string, text: string) => whiteboardStepSchema.parse({ say, board: [{ id: "q1", type: "text", text }] });
  const code = "import random\ndef estimate_area(n):\n    inside = 0\n    for _ in range(n):\n        x, y = random.random(), random.random()";

  it("spots an answer that only repeats the lab's code from the board", () => {
    expect(echoesBoard([step("Here is the code.", code)], code, "What is a Monte Carlo simulation?")).toBe(true);
    expect(echoesBoard([step("A Monte Carlo simulation uses many random tries to estimate a number.", "Random tries → an estimate")], code, "What is a Monte Carlo simulation?")).toBe(false);
    // Asking about a line of the code itself is fine.
    expect(echoesBoard([step("This line picks a random point.", "x, y = random.random(), random.random()\ninside = 0")], code, "what does x, y = random.random(), random.random() do?")).toBe(false);
  });

  it("never adds a lab of its own", () => {
    const st = whiteboardStepSchema.parse({ say: "Try it", board: [], lab: { kind: "graph", functions: [{ expr: "x" }] } });
    expect(st.lab).toBeTruthy();
    expect(answerSteps([st])[0].lab).toBeNull();
  });
});
