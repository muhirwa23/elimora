// Lab answers are checked by how precisely the answer is known: whole totals exactly, decimals to the place they
// are shown (or correctly rounded to 3 significant digits), with float noise forgiven. Right answers are never
// marked wrong, and wrong ones never right.
import { describe, expect, it } from "vitest";
import { checkLabAnswer, labAnswerText, normaliseLab, numberPrecision, type LabTask } from "../src/lib/study/lab";
import { buildBeats, labFeedback, type WhiteboardContent } from "../src/components/study/whiteboard/lesson";

const sheetTask = (lab: ReturnType<typeof normaliseLab>): LabTask => {
  if (lab?.kind !== "sheet" || !lab.task) throw new Error("no sheet task");
  return lab.task;
};

describe("lab answers: whole numbers are exact", () => {
  // A budget in RWF: every number whole, so the total must be exactly right.
  const budget = normaliseLab({
    kind: "sheet",
    cols: 2,
    rows: 6,
    cells: { A1: "Item", B1: "Cost (RWF)", A2: "Fees", B2: "80000", A3: "Rent", B3: "30000", A4: "Food", B4: "15000", A5: "Total" },
    task: { prompt: "Total cost?", cell: "B5", solution: "=SUM(B2:B4)" },
  });
  const task = sheetTask(budget);

  it("settles an exact answer", () => {
    expect(task).toMatchObject({ answer: 125000, tolerance: 0 });
  });
  it("right answers in the forms students type", () => {
    for (const v of ["125000", "125,000", "125 000", "RWF 125,000", "125000 Frw", "125000.0", 125000]) expect(checkLabAnswer(task, v), String(v)).toBe(true);
  });
  it("near misses are wrong (the old 0.5 % took anything within 625)", () => {
    for (const v of ["125001", "124999", "125600", "124400", "125000.4", "1.25e5x", "1.26e5"]) expect(checkLabAnswer(task, v), v).toBe(false);
  });
  it("a whole-number graph answer is exact too", () => {
    const g = normaliseLab({ kind: "graph", functions: [{ expr: "2*x + 1" }], task: { prompt: "y at x = 3?", atX: 3 } });
    const t = g?.kind === "graph" ? g.task! : null;
    expect(t).toMatchObject({ answer: 7, tolerance: 0 });
    expect(checkLabAnswer(t!, "7")).toBe(true);
    expect(checkLabAnswer(t!, "7.03")).toBe(false);
  });
});

describe("lab answers: decimals", () => {
  it("a small answer is not 0 (the old floor of 0.01 took 0 for 0.005)", () => {
    const t: LabTask = { prompt: "Rate per day", answer: 0.005 };
    for (const v of ["0.005", "0.0050", ".005", "0,005", "0.5%"]) expect(checkLabAnswer(t, v), v).toBe(true);
    for (const v of ["0", "0.01", "0.0049", "0.006", "0.05"]) expect(checkLabAnswer(t, v), v).toBe(false);
  });
  it("forgives float noise: a sheet that works out 0.1 + 0.2", () => {
    const lab = normaliseLab({ kind: "sheet", cols: 2, rows: 4, cells: { A1: "x", A2: "0.1", A3: "0.2" }, task: { prompt: "Sum", cell: "A4", solution: "=A2+A3" } });
    const t = sheetTask(lab);
    expect(t.answer).toBe(0.3);
    expect(t.tolerance).toBeUndefined();
    for (const v of [String(0.1 + 0.2), "0.3", "0.30"]) expect(checkLabAnswer(t, v), v).toBe(true);
    for (const v of ["0.31", "0.34", "0.29", "0"]) expect(checkLabAnswer(t, v), v).toBe(false);
  });
  it("a long decimal: the digits shown, or correctly rounded to 3 significant digits", () => {
    const g = normaliseLab({ kind: "graph", functions: [{ expr: "exp(x)" }], task: { prompt: "y at x = 2?", atX: 2 } });
    const t = g?.kind === "graph" ? g.task! : null;
    expect(t!.answer).toBeCloseTo(7.389056, 6);
    for (const v of ["7.389056", "7.38906", "7.3891", "7.389", "7.39"]) expect(checkLabAnswer(t!, v), v).toBe(true);
    for (const v of ["7.4", "7", "7.38", "7.3889", "7.390", "7.3890"]) expect(checkLabAnswer(t!, v), v).toBe(false);
  });
  it("an average in RWF may be rounded to the franc, not further", () => {
    const t: LabTask = { prompt: "Average", answer: 22333.3333333 };
    for (const v of ["22,333.33", "22333.3", "22333"]) expect(checkLabAnswer(t, v), v).toBe(true);
    for (const v of ["22334", "22300", "22000", "2.2e4", "22333.4"]) expect(checkLabAnswer(t, v), v).toBe(false);
  });
  it("keeps a lesson's own tolerance, but never looser than the old 0.5 %", () => {
    const g = normaliseLab({ kind: "graph", functions: [{ expr: "x" }], task: { prompt: "Read it", answer: 2.5, tolerance: 0.01 } });
    expect(g?.kind === "graph" && g.task?.tolerance).toBe(0.01);
    expect(checkLabAnswer({ prompt: "x", answer: 2.5, tolerance: 0.01 }, "2.51")).toBe(true);
    expect(checkLabAnswer({ prompt: "x", answer: 2.5, tolerance: 0.01 }, "2.52")).toBe(false);
    const loose = normaliseLab({ kind: "graph", functions: [{ expr: "x" }], task: { prompt: "Read it", answer: 2.5, tolerance: 5 } });
    expect(loose?.kind === "graph" && loose.task?.tolerance).toBe(0.0125);
  });
  it("counts the precision a number is written with", () => {
    expect(numberPrecision("0.050")).toEqual({ decimals: 3, sig: 2 });
    expect(numberPrecision("125000")).toEqual({ decimals: 0, sig: 6 });
    expect(numberPrecision("1.25e5")).toEqual({ decimals: -3, sig: 3 });
  });
});

describe("lab answers: percent from a fraction", () => {
  const rate = (solution: string, cells: Record<string, string> = {}) =>
    normaliseLab({ kind: "sheet", cols: 3, rows: 3, cells: { A1: "Spent", B1: "Budget", C1: "Share (%)", A2: "30", B2: "200", ...cells }, task: { prompt: "What share was spent?", cell: "C2", solution, unit: "%" } });

  it("scales the answer, so it reads 15% and not 0.15 %", () => {
    const t = sheetTask(rate("=A2/B2"));
    expect(t.answer).toBe(15);
    expect(labAnswerText(t)).toBe("15%");
    const lab = rate("=A2/B2");
    expect(labFeedback(lab!, { status: "wrong", value: "12" })).toBe("Not quite. The answer is 15%.");
    expect(labFeedback(lab!, { status: "right", value: "0.15" })).toBe("That's right: 15%.");
  });
  it("accepts 15, 15% and the sheet's own 0.15; refuses others", () => {
    const t = sheetTask(rate("=A2/B2"));
    for (const v of ["15", "15%", "0.15", "15.0"]) expect(checkLabAnswer(t, v), v).toBe(true);
    for (const v of ["0.15%", "1.5", "16", "0.16", "1500"]) expect(checkLabAnswer(t, v), v).toBe(false);
  });
  it("leaves it alone when the formula already gives percent", () => {
    expect(sheetTask(rate("=A2/B2*100")).answer).toBe(15);
    expect(sheetTask(rate("=100*A2/B2")).answer).toBe(15);
  });
  it("leaves it alone when the numbers it uses are already in percent", () => {
    const lab = normaliseLab({ kind: "sheet", cols: 2, rows: 3, cells: { A1: "Rate 2025 (%)", B1: "Rate 2026 (%)", A2: "3.5", B2: "4" }, task: { prompt: "Rise in points?", cell: "A3", solution: "=B2-A2", unit: "%" } });
    expect(sheetTask(lab).answer).toBe(0.5);
  });
  it("is the same lab when worked out again (the page and the server both normalise the stored lab)", () => {
    const once = rate("=A2/B2");
    expect(normaliseLab(once)).toEqual(once);
  });
});

describe("lab answers: lessons made before today", () => {
  // As stored on Dec 31 morning: the answer is 0.15 with a % unit, and the loose default tolerance kept with it.
  const old = {
    kind: "sheet",
    title: "Spending",
    cols: 3,
    rows: 3,
    cells: { A1: "Spent", B1: "Budget", C1: "Share (%)", A2: "30", B2: "200" },
    task: { prompt: "What share was spent?", cell: "C2", solution: "=A2/B2", answer: 0.15, unit: "%", tolerance: 0.01 },
  };
  const oldBudget = {
    kind: "sheet",
    title: "Budget",
    cols: 2,
    rows: 5,
    cells: { A1: "Item", B1: "Cost", B2: "80000", B3: "30000", B4: "15000" },
    task: { prompt: "Total", cell: "B5", solution: "=SUM(B2:B4)", answer: 125000, tolerance: 625 },
  };
  it("drops the old loose tolerance and works the answer out again", () => {
    expect(sheetTask(normaliseLab(oldBudget))).toMatchObject({ answer: 125000, tolerance: 0 });
    // 30 of 200 is exactly 15 %: whole numbers, so exact.
    expect(sheetTask(normaliseLab(old))).toMatchObject({ answer: 15, tolerance: 0 });
    expect(checkLabAnswer(sheetTask(normaliseLab(old)), "15.1")).toBe(false);
    expect(checkLabAnswer(sheetTask(normaliseLab(old)), "0.15")).toBe(true);
  });
  it("the page shows the lab the server marks against", () => {
    // The stored lesson, as the page gets it (raw from the database), with the two old labs in it.
    const stored = { title: "Money", sections: [{ title: "Budgets", steps: [{ say: "Total it up.", board: [], mark: null, pages: [], lab: oldBudget }, { say: "Now the share.", board: [], mark: null, pages: [], lab: old }] }] };
    const beats = buildBeats(stored as unknown as WhiteboardContent);
    // The lab route does exactly this with the stored step: normaliseLab(section.steps[i].lab).
    const server = stored.sections[0].steps.map((st) => normaliseLab(st.lab));
    expect(beats[0].lab).toEqual(server[0]);
    expect(beats[1].lab).toEqual(server[1]);
    const page = sheetTask(beats[0].lab!);
    for (const v of ["125600", "124400"]) {
      expect(checkLabAnswer(page, v)).toBe(false);
      expect(checkLabAnswer(sheetTask(server[0]), v)).toBe(false);
    }
    // The feedback the tutor says is the answer the server keeps.
    expect(labFeedback(beats[1].lab!, { status: "wrong", value: "12" })).toBe("Not quite. The answer is 15%.");
    expect(checkLabAnswer(sheetTask(beats[1].lab!), "15")).toBe(checkLabAnswer(sheetTask(server[1]), "15"));
  });
  it("a stored lab that no longer works is left off the page, as the server refuses it", () => {
    const broken = { kind: "sheet", cells: { A1: "x" }, task: { prompt: "?", cell: "A2", solution: "=FOO(A1)" } };
    const beats = buildBeats({ title: "T", sections: [{ title: "A", steps: [{ say: "Try.", board: [], mark: null, pages: [], lab: broken }] }] } as unknown as WhiteboardContent);
    expect(normaliseLab(broken)?.kind === "sheet" && normaliseLab(broken)?.task).toBe(null);
    expect(beats[0].lab).toEqual(normaliseLab(broken));
  });
});
