import { describe, expect, it } from "vitest";
import { colName, compileMath, evaluateSheet, evalMath, ExprError, formatNumber, parse } from "../src/lib/study/expr";
import { checkLabAnswer, normaliseLab } from "../src/lib/study/lab";
import { whiteboardStepSchema } from "../src/lib/study/schemas";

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
