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
  it("takes Python and JavaScript code labs, and drops one in a language the labs can't run", () => {
    expect(normaliseLab({ kind: "code", language: "python", starter: "x = 1" })).toMatchObject({ language: "python" });
    expect(normaliseLab({ kind: "code", language: "cobol", starter: "x" })).toBeNull();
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

/* Labs as DeepSeek and other models write them (Dec 31: the live site switched its lesson writer to DeepSeek). */
describe("labs: specs written by other models", () => {
  const costs = { A1: "Item", B1: "Cost (RWF)", A2: "Rent", B2: "50000", A3: "Food", B3: "30000", A4: "Transport", B4: "12000", A5: "Data", B5: "5000", A6: "Total" };
  const sheet = (task: Record<string, unknown>, extra: Record<string, unknown> = {}) => normaliseLab({ kind: "sheet", title: "Budget", cols: 2, rows: 6, cells: costs, task: { prompt: "Total?", ...task }, ...extra });
  const answerOf = (lab: ReturnType<typeof normaliseLab>) => (lab?.kind === "sheet" ? lab.task?.answer : undefined);

  it("works out the answer from a solution in any usual form", () => {
    for (const solution of ["=SUM(B2:B5)", "SUM(B2:B5)", "=sum(b2:b5)", "=Sum(B2:B5)", "sum(b2:b5)", "=B2+B3+B4+B5", "=$B$2+$B$3+$B$4+$B$5", "=SUM(B1:B4)"]) {
      const lab = sheet({ cell: "b6", solution });
      expect(answerOf(lab), solution).toBe(97000);
      expect(lab?.kind === "sheet" && lab.task?.cell).toBe("B6");
    }
  });

  it("reads numbers written with commas, units and percent signs", () => {
    const lab = normaliseLab({ kind: "sheet", cols: 3, rows: 4, cells: { a1: "Item", b1: "Price", c1: "VAT", a2: "Phone", b2: "RWF 150,000", c2: "18%", a3: "VAT due" }, task: { prompt: "VAT on the phone", cell: "B3", solution: "=b2*c2" } });
    expect(answerOf(lab)).toBe(27000);
    expect(lab?.kind === "sheet" && lab.cells).toMatchObject({ B2: "150000", C2: "0.18", A1: "Item" });
  });

  it("takes an answer the model wrote with commas or units when there is no formula", () => {
    expect(answerOf(sheet({ cell: "B6", answer: "97,000" }))).toBe(97000);
    expect(answerOf(sheet({ cell: "B6", answer: "RWF 97,000" }))).toBe(97000);
    const pct = normaliseLab({ kind: "graph", functions: [{ expr: "x" }], task: { prompt: "Growth rate?", answer: "15%" } });
    expect(pct?.kind === "graph" && pct.task).toMatchObject({ answer: 15, unit: "%" });
    // A formula left in the task cell is used as the solution, and the cell starts empty for the student.
    const inCell = normaliseLab({ kind: "sheet", cols: 2, rows: 6, cells: { ...costs, B6: "=SUM(B2:B5)" }, task: { prompt: "Total?", cell: "B6" } });
    expect(answerOf(inCell)).toBe(97000);
    expect(inCell?.kind === "sheet" && inCell.cells.B6).toBeUndefined();
  });

  it("accepts cells written as a grid of rows or a list, and grows the grid to fit its data", () => {
    const grid = normaliseLab({ kind: "spreadsheet", cols: 2, rows: 3, data: [["Item", "Cost"], ["Rent", 50000], ["Food", "30,000"], ["Transport", 12000], ["Total", ""]], task: { prompt: "Total?", target_cell: "B5", formula: "=SUM(B2:B4)" } });
    expect(grid?.kind).toBe("sheet");
    expect(grid?.kind === "sheet" && [grid.cols, grid.rows]).toEqual([2, 5]);
    expect(answerOf(grid)).toBe(92000);
    const list = normaliseLab({ kind: "excel", cells: [{ cell: "A1", value: "x" }, { cell: "A2", value: 4 }, { cell: "A3", value: 6 }], task: { prompt: "Mean", cell: "A4", solution: "AVERAGE(A2:A3)" } });
    expect(answerOf(list)).toBe(5);
    // Too many rows is cut to the limit, not thrown away.
    expect(normaliseLab({ kind: "sheet", cols: 9, rows: 40, cells: {} })).toMatchObject({ cols: 6, rows: 14 });
  });

  it("a task written as plain text still makes a lab", () => {
    const lab = normaliseLab({ kind: "graph", functions: [{ expr: "2*x" }], task: "Move the slider and see what happens" });
    expect(lab?.kind === "graph" && lab.task?.prompt).toBe("Move the slider and see what happens");
  });

  it("checks students' answers in the forms they type", () => {
    const task = { prompt: "Total", answer: 97000, tolerance: 1 };
    for (const v of ["97000", "97,000", "97 000", "RWF 97,000", "97000 Frw", " 97000 "]) expect(checkLabAnswer(task, v), v).toBe(true);
    expect(checkLabAnswer(task, "79000")).toBe(false);
    expect(checkLabAnswer(task, "abc")).toBe(false);
    // A rate the sheet works out as 0.15: "15%" and "0.15" are both right.
    const rate = { prompt: "Rate", answer: 0.15, tolerance: 0.001 };
    expect(checkLabAnswer(rate, "15%")).toBe(true);
    expect(checkLabAnswer(rate, "0.15")).toBe(true);
    expect(checkLabAnswer(rate, "15")).toBe(false);
    // A task asked in percent: 15, 15% and 0.15 are all right.
    const pct = { prompt: "Rate", answer: 15, unit: "%", tolerance: 0.1 };
    for (const v of ["15", "15%", "0.15"]) expect(checkLabAnswer(pct, v), v).toBe(true);
    // A French decimal comma.
    expect(checkLabAnswer({ prompt: "x", answer: 2.5, tolerance: 0.01 }, "2,5")).toBe(true);
    expect(checkLabAnswer({ prompt: "x", answer: -3, tolerance: 0.01 }, "−3")).toBe(true);
  });

  it("reads Python and JavaScript tests written as assert lines, pairs or other key names", () => {
    const tests = (t: unknown, language = "python") => {
      const lab = normaliseLab({ kind: "code", language, starter: "def add(a, b):\n    return 0", tests: t });
      return lab?.kind === "code" ? lab.tests : null;
    };
    expect(tests(["assert add(2, 3) == 5", "assert add(-1, 1) == 0"])).toEqual([{ call: "add(2, 3)", expect: "5" }, { call: "add(-1, 1)", expect: "0" }]);
    expect(tests("assert add(2, 3) == 5\nassert add(1, 1) == 2")).toEqual([{ call: "add(2, 3)", expect: "5" }, { call: "add(1, 1)", expect: "2" }]);
    expect(tests([{ input: "add(2, 3)", expected: 5 }, { expression: "add(0, 0)", output: "0" }])).toEqual([{ call: "add(2, 3)", expect: "5" }, { call: "add(0, 0)", expect: "0" }]);
    expect(tests([["add(2, 3)", 5]])).toEqual([{ call: "add(2, 3)", expect: "5" }]);
    expect(tests([{ code: "assert add(2, 3) == 5" }])).toEqual([{ call: "add(2, 3)", expect: "5" }]);
    expect(tests([{ call: "greet('Ana')", expect: "'Hello, Ana'" }])).toEqual([{ call: "greet('Ana')", expect: '"Hello, Ana"' }]);
    expect(tests([{ call: "pair()", expect: [1, 2] }])).toEqual([{ call: "pair()", expect: "[1,2]" }]);
    expect(tests(["console.assert(add(2, 3) === 5)"], "javascript")).toEqual([{ call: "add(2, 3)", expect: "5" }]);
    expect(tests(["assert.deepStrictEqual(pair(1, 2), [1, 2]);"], "javascript")).toEqual([{ call: "pair(1, 2)", expect: "[1, 2]" }]);
    // A test on printed output.
    expect(tests([{ stdout: "Hello, world" }])).toEqual([{ call: "", expect: "Hello, world" }]);
    // More than six tests: the first six are kept.
    expect(tests(Array.from({ length: 9 }, (_, i) => ({ call: `add(${i}, 0)`, expect: String(i) })))).toHaveLength(6);
  });

  it("tidies starters: code fences, tabs, Windows line ends, and a language name in other words", () => {
    const lab = normaliseLab({ kind: "code", language: "Python 3", starter: "```python\r\ndef add(a, b):\r\n\treturn 0\r\n```", tests: [{ call: "add(1, 2)", expect: "3" }] });
    expect(lab).toMatchObject({ language: "python", starter: "def add(a, b):\n    return 0\n" });
    expect(normaliseLab({ kind: "code", language: "JS", starter: "```js\nfunction add(a, b) {}\n```" })).toMatchObject({ language: "javascript", starter: "function add(a, b) {}\n" });
    // The kind named as the language, and no language at all: read from the code.
    expect(normaliseLab({ kind: "python", starter: "def f(x):\n    return x" })).toMatchObject({ kind: "code", language: "python" });
    expect(normaliseLab({ kind: "code", starter: "function f(x) { return x; }" })).toMatchObject({ language: "javascript" });
    expect(normaliseLab({ kind: "code", starter_code: "def f(x):\n    return x", test_cases: ["assert f(1) == 1"] })).toMatchObject({ language: "python", tests: [{ call: "f(1)", expect: "1" }] });
  });

  it("makes the starter's function name match the tests", () => {
    const renamed = normaliseLab({ kind: "code", language: "python", starter: "def total(prices):\n    # add them up\n    return 0", tests: [{ call: "total_cost([1, 2])", expect: "3" }] });
    expect(renamed?.kind === "code" && renamed.starter).toBe("def total_cost(prices):\n    # add them up\n    return 0\n");
    const js = normaliseLab({ kind: "code", language: "javascript", starter: "const sum = (a, b) => {\n  return 0;\n};", tests: [{ call: "add(1, 2)", expect: "3" }] });
    expect(js?.kind === "code" && js.starter).toBe("const add = (a, b) => {\n  return 0;\n};\n");
    // A script with no function gets one added for the tests to call.
    const script = normaliseLab({ kind: "code", language: "python", starter: "prices = [100, 250]\n# work out the total", tests: [{ call: "total_cost(prices)", expect: "350" }] });
    expect(script?.kind === "code" && script.starter).toBe("prices = [100, 250]\n# work out the total\n\ndef total_cost(a):\n    # Write your code here\n    pass\n");
    // print(add(2, 3)) as the call: the function inside is what must exist.
    const printed = normaliseLab({ kind: "code", language: "python", starter: "def plus(a, b):\n    return 0", tests: [{ call: "print(add(2, 3))", expect: "5" }] });
    expect(printed?.kind === "code" && printed.starter).toBe("def add(a, b):\n    return 0\n");
    // Names that already match are left alone.
    expect(normaliseStarter("python", "def add(a, b):\n    return a + b", [{ call: "add(1, 2)" }])).toBe("def add(a, b):\n    return a + b\n");
  });

  it("drops a lab it can't make work, without breaking the lesson step", () => {
    expect(normaliseLab({ kind: "code", language: "C++", starter: "int main() {}" })).toBeNull();
    expect(normaliseLab({ kind: "chart" })).toBeNull();
    const step = whiteboardStepSchema.parse({ say: "Try it", board: [], pages: [], lab: { kind: "sheet", cells: costs, task: { prompt: "Total?", cell: "B6", solution: "=VLOOKUP(B2, A1:B5, 2)" } } });
    // The sheet stays (it is still useful to look at), without a task it can't check.
    expect(step.lab).toMatchObject({ kind: "sheet", task: null });
  });

  it("is the same when checked again (the server re-checks stored labs)", () => {
    const raws = [
      { kind: "spreadsheet", data: [["Item", "Cost"], ["Rent", "RWF 50,000"], ["Food", 30000]], task: { prompt: "Total", cell: "b4", solution: "sum(b2:b3)" } },
      { kind: "code", language: "py", starter: "```python\ndef total(p):\n\treturn 0\n```", tests: ["assert total_cost([1]) == 1", { stdout: "done" }] },
    ];
    for (const raw of raws) {
      const once = normaliseLab(raw);
      expect(once).not.toBeNull();
      expect(normaliseLab(once)).toEqual(once);
    }
  });
});
