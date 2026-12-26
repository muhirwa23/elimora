// Labs inside a whiteboard lesson: a graph, a small spreadsheet or a code box the student works in while the
// lesson waits. Shared by the server (lesson checks, answer keys) and the browser.
import { z } from "zod";
import { compileMath, evaluateSheet, ExprError, parseCellName } from "./expr";

const str = z.coerce.string().transform((s) => s.trim());
const num = z.coerce.number().refine(Number.isFinite, "must be a number");

const paramSchema = z.object({
  name: z.string().regex(/^[a-wyzA-WYZ]$/, "a single letter other than x"),
  min: num,
  max: num,
  step: num.optional(),
  value: num,
});

/** A task the student solves with the lab. The answer to check is worked out by Algojua where it can be. */
const taskSchema = z.object({
  prompt: str.pipe(z.string().min(1).max(300)),
  /** The number to find. For a graph task with atX, or a sheet task with cell + solution, Algojua computes it. */
  answer: num.optional(),
  tolerance: num.optional(),
  unit: str.pipe(z.string().max(20)).optional(),
  /** Graph: the answer is the first function's value at this x (with the sliders at their starting values). */
  atX: num.optional(),
  /** Sheet: the cell the student fills in, and the formula that would be right there. */
  cell: z.string().regex(/^[A-Za-z]{1,2}\d{1,3}$/).optional(),
  solution: str.pipe(z.string().max(200)).optional(),
  explain: str.pipe(z.string().max(300)).optional(),
});

const testSchema = z.object({ call: str.pipe(z.string().min(1).max(200)), expect: str.pipe(z.string().max(200)) });

const graphSchema = z.object({
  kind: z.literal("graph"),
  title: str.pipe(z.string().max(80)).catch("Graph"),
  functions: z.array(z.object({ expr: str.pipe(z.string().min(1).max(120)), label: str.pipe(z.string().max(40)).optional() })).min(1).max(3),
  params: z.array(paramSchema).max(3).catch([]).default([]),
  xRange: z.tuple([num, num]).catch([-10, 10]).default([-10, 10]),
  yRange: z.tuple([num, num]).optional().catch(undefined),
  points: z.array(z.object({ x: num, y: num, label: str.pipe(z.string().max(30)).optional() })).max(6).catch([]).default([]),
  editable: z.coerce.boolean().catch(true).default(true),
  task: taskSchema.nullish().catch(null),
});

const sheetSchema = z.object({
  kind: z.literal("sheet"),
  title: str.pipe(z.string().max(80)).catch("Spreadsheet"),
  cols: z.coerce.number().int().min(2).max(6).catch(4),
  rows: z.coerce.number().int().min(2).max(14).catch(6),
  cells: z.record(z.string().regex(/^[A-Za-z]{1,2}\d{1,3}$/), z.coerce.string()).catch({}),
  task: taskSchema.nullish().catch(null),
});

const codeSchema = z.object({
  kind: z.literal("code"),
  title: str.pipe(z.string().max(80)).catch("Code"),
  language: z.enum(["javascript", "python"]).catch("javascript"),
  starter: z.coerce.string().pipe(z.string().max(2000)).catch(""),
  tests: z.array(testSchema).max(6).catch([]).default([]),
  task: taskSchema.pick({ prompt: true, explain: true }).nullish().catch(null),
});

export const labRawSchema = z.discriminatedUnion("kind", [graphSchema, sheetSchema, codeSchema]);
export type Lab = z.infer<typeof labRawSchema>;
export type GraphLab = Extract<Lab, { kind: "graph" }>;
export type SheetLab = Extract<Lab, { kind: "sheet" }>;
export type CodeLab = Extract<Lab, { kind: "code" }>;
export type LabTask = NonNullable<GraphLab["task"]>;

export const LAB_LANGUAGES = ["javascript", "python"] as const;

/**
 * Checks a lab from a lesson and settles its answer key. Formulas must parse with Algojua's own engine; a graph
 * task at an x, or a sheet task with a solution formula, gets its answer computed here (not taken on the AI's word).
 * Returns null for a lab that can't work, so a bad lab never breaks the lesson.
 */
export function normaliseLab(raw: unknown): Lab | null {
  const parsed = labRawSchema.safeParse(raw);
  if (!parsed.success) return null;
  const lab = parsed.data;
  try {
    if (lab.kind === "graph") {
      let [x0, x1] = lab.xRange;
      if (!(x1 > x0)) [x0, x1] = [-10, 10];
      lab.xRange = [x0, x1];
      if (lab.yRange && !(lab.yRange[1] > lab.yRange[0])) lab.yRange = undefined;
      lab.params = lab.params
        .filter((p) => p.max > p.min)
        .map((p) => ({ ...p, value: Math.min(p.max, Math.max(p.min, p.value)), step: p.step && p.step > 0 ? p.step : (p.max - p.min) / 100 }));
      const names = ["x", ...lab.params.map((p) => p.name)];
      const fns = lab.functions.map((f) => compileMath(f.expr, names));
      if (lab.task) {
        if (lab.task.atX !== undefined) {
          const vars = Object.fromEntries([["x", lab.task.atX], ...lab.params.map((p) => [p.name, p.value])]);
          const y = fns[0](vars);
          if (!Number.isFinite(y)) lab.task = null;
          else lab.task.answer = round(y);
        }
        if (lab.task) lab.task = withTolerance(lab.task);
      }
      return lab;
    }
    if (lab.kind === "sheet") {
      // Keep only cells inside the grid.
      lab.cells = Object.fromEntries(
        Object.entries(lab.cells)
          .map(([k, v]) => [k.toUpperCase(), v.slice(0, 200)] as const)
          .filter(([k]) => {
            const c = parseCellName(k);
            return c && c.col < lab.cols && c.row < lab.rows;
          }),
      );
      if (lab.task?.cell) {
        const cell = lab.task.cell.toUpperCase();
        const at = parseCellName(cell);
        if (!at || at.col >= lab.cols || at.row >= lab.rows) lab.task = null;
        else if (lab.task.solution) {
          const solved = evaluateSheet({ ...lab.cells, [cell]: lab.task.solution.startsWith("=") ? lab.task.solution : `=${lab.task.solution}` });
          const v = solved.values[cell];
          if (typeof v !== "number" || solved.errors[cell]) lab.task = null;
          else lab.task = { ...lab.task, cell, answer: round(v) };
          // The student fills that cell in: it starts empty.
          if (lab.task) delete lab.cells[cell];
        } else lab.task = { ...lab.task, cell };
      }
      if (lab.task) lab.task = withTolerance(lab.task);
      return lab;
    }
    lab.language = (LAB_LANGUAGES as readonly string[]).includes(lab.language) ? lab.language : "javascript";
    return lab;
  } catch (err) {
    if (err instanceof ExprError) return null;
    throw err;
  }
}

function round(n: number): number {
  return Number(n.toPrecision(12));
}

function withTolerance(t: LabTask): LabTask {
  if (t.answer === undefined) return { ...t, tolerance: undefined };
  const tol = t.tolerance !== undefined && t.tolerance >= 0 ? t.tolerance : Math.max(0.01, Math.abs(t.answer) * 0.005);
  return { ...t, tolerance: tol };
}

/** Is a student's number right? Accepts "1,250", "12.5%" and a little rounding. */
export function checkLabAnswer(task: LabTask, value: number | string | null | undefined): boolean | null {
  if (task.answer === undefined) return null;
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[,\s]/g, "").replace(/%$/, ""));
  if (!Number.isFinite(n)) return false;
  return Math.abs(n - task.answer) <= (task.tolerance ?? 0.01) + 1e-9;
}

/** What the lab is, in a few words, for the lesson's answer text and memory. */
export function describeLab(lab: Lab): string {
  if (lab.kind === "graph") return `graph of ${lab.functions.map((f) => f.expr).join(", ")}`;
  if (lab.kind === "sheet") return "spreadsheet";
  return `${lab.language} code`;
}

export function labGuide(): string {
  return `"lab": null, or (on at most 2 steps of the whole lesson, and only when practising with a tool truly helps) one of:
   {"kind":"graph","title":string,"functions":[{"expr": formula in x, like "a*x^2 + b" or "2*sin(x)", "label"?:string}] (1-3),
    "params":[{"name": one letter (not x),"min":number,"max":number,"value":number}] (0-3 sliders),"xRange":[min,max],
    "points"?:[{"x","y","label"}],"task":{"prompt": what to find with the graph,"atX": x value whose y they must read off (the answer is computed for you),"unit"?:string,"explain": one sentence}}
     Use for functions, rates of change, motion, supply and demand, growth and decay.
   {"kind":"sheet","title":string,"cols":2-6,"rows":2-14,"cells":{"A1":"Item","B1":"Cost","A2":"Rent","B2":"50000",...},
    "task":{"prompt": what to work out,"cell": the empty cell where the student writes the formula or number,"solution": the right formula for that cell, like "=SUM(B2:B5)","unit"?:string,"explain": one sentence}}
     Use for budgets, accounting, statistics, percentages, tables of numbers. Formulas: + - * / ^ %, SUM, AVERAGE, MIN, MAX, COUNT, MEDIAN, ROUND.
   {"kind":"code","title":string,"language":"python" or "javascript" (the language the material teaches; python when unsure),"starter": a few lines to start from,"tests":[{"call": an expression in that language like "add(2, 3)","expect": its exact expected value as JSON, like "5" or "\"hello\"" or "[1, 2]"}] (2-4),"task":{"prompt": what to write,"explain": one sentence}}
     Use for programming topics only.
   A step with a lab has no "check". Its "say" introduces the lab ("Now try it yourself on the graph below").`;
}
