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
          lab.task.solution = alignRanges(lab.task.solution, lab.cells, cell).text;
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
    lab.starter = normaliseStarter(lab.language, lab.starter, lab.tests);
    return lab;
  } catch (err) {
    if (err instanceof ExprError) return null;
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Spreadsheet ranges that match the data                              */
/* ------------------------------------------------------------------ */

const RANGE = /\b([A-Z]{1,2})(\d{1,3}):([A-Z]{1,2})(\d{1,3})\b/g;

const isNumberCell = (v: string | undefined) => v !== undefined && v.trim() !== "" && !v.trim().startsWith("=") && Number.isFinite(Number(v.replace(/[,\s]/g, "")));

/** The rows of a column's run of numbers that overlaps rows [r0, r1] (1-based), not counting one cell to skip. */
function numberRun(cells: Record<string, string>, col: string, r0: number, r1: number, skip?: string): [number, number] | null {
  const num = (r: number) => `${col}${r}` !== skip && isNumberCell(cells[`${col}${r}`]);
  let seed = -1;
  for (let r = r0; r <= r1; r++) if (num(r)) { seed = r; break; }
  // Allow the range to sit just off the data (B1:B4 over numbers in B2:B5).
  if (seed < 0) for (let r = Math.max(1, r0 - 1); r <= r1 + 1; r++) if (num(r)) { seed = r; break; }
  if (seed < 0) return null;
  let a = seed;
  let b = seed;
  while (a > 1 && num(a - 1)) a--;
  while (b < 999 && num(b + 1)) b++;
  return [a, b];
}

/**
 * Makes each one-column range in a formula cover the column's run of numbers it was meant for: the model sometimes
 * writes =SUM(B1:B4) when the numbers sit in B2:B5 (B1 being the heading). Returns the fixed text and the changes.
 */
export function alignRanges(text: string, cells: Record<string, string>, skip?: string): { text: string; changes: Record<string, string> } {
  const changes: Record<string, string> = {};
  const out = text.replace(RANGE, (whole, c0: string, a: string, c1: string, b: string) => {
    if (c0 !== c1) return whole;
    const r0 = Math.min(Number(a), Number(b));
    const r1 = Math.max(Number(a), Number(b));
    // A range that lies wholly on numbers is left as written (=SUM(B2:B3) may mean just those two). Only a range that
    // takes in a heading or empty cell, or misses the numbers, is moved onto them.
    const inside = Array.from({ length: r1 - r0 + 1 }, (_, i) => `${c0}${r0 + i}`);
    if (inside.every((n) => n !== skip && isNumberCell(cells[n]))) return whole;
    const run = numberRun(cells, c0, r0, r1, skip);
    if (!run || (run[0] === r0 && run[1] === r1)) return whole;
    const fixed = `${c0}${run[0]}:${c0}${run[1]}`;
    changes[whole] = fixed;
    return fixed;
  });
  return { text: out, changes };
}

/* ------------------------------------------------------------------ */
/* Starter code that runs                                              */
/* ------------------------------------------------------------------ */

/** Python's block structure, roughly: after a line ending in ":" comes a deeper line, and dedents return to a known level. */
function pythonBlocks(lines: string[], fix: boolean): { ok: boolean; lines: string[] } {
  const out = [...lines];
  const stack = [0];
  let needIndent = false;
  let depth = 0; // open brackets: continuation lines don't count
  let inString: string | null = null;
  let pendingComments: number[] = [];
  for (let i = 0; i < out.length; i++) {
    const line = out[i];
    const trimmed = line.trim();
    const startedInside = depth > 0 || inString !== null;
    // Track triple-quoted strings and brackets so their insides aren't read as code structure.
    let code = "";
    for (let j = 0; j < line.length; j++) {
      const three = line.slice(j, j + 3);
      if (inString) {
        if (three === inString) { inString = null; j += 2; }
        continue;
      }
      if (three === '"""' || three === "'''") { inString = three; j += 2; continue; }
      const ch = line[j];
      if (ch === "#") break;
      if (ch === '"' || ch === "'") {
        const end = line.indexOf(ch, j + 1);
        j = end < 0 ? line.length : end;
        code += "s";
        continue;
      }
      if ("([{".includes(ch)) depth++;
      if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
      code += ch;
    }
    if (startedInside || !trimmed) continue;
    if (trimmed.startsWith("#")) {
      if (needIndent) pendingComments.push(i);
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const top = stack[stack.length - 1];
    if (needIndent) {
      if (indent <= top) {
        if (!fix) return { ok: false, lines: out };
        out[i] = " ".repeat(top + 4) + trimmed;
        // Comments between the ":" line and this one belong to the block too.
        for (const c of pendingComments) out[c] = " ".repeat(top + 4) + out[c].trim();
        stack.push(top + 4);
      } else stack.push(indent);
      needIndent = false;
      pendingComments = [];
    } else if (indent > top) {
      return { ok: false, lines: out };
    } else {
      while (indent < stack[stack.length - 1]) stack.pop();
      if (indent !== stack[stack.length - 1]) return { ok: false, lines: out };
    }
    if (depth === 0 && !inString && code.trimEnd().endsWith(":")) needIndent = true;
  }
  return { ok: !needIndent && depth === 0 && !inString, lines: out };
}

/** A starting point from the tests' own calls when the model's starter can't run: def area(a): pass. */
function skeleton(language: "javascript" | "python", tests: { call: string }[]): string {
  const seen = new Map<string, number>();
  for (const t of tests) {
    const m = /^\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/.exec(t.call);
    if (!m || seen.has(m[1])) continue;
    let args = 0;
    let level = 0;
    for (const ch of m[2]) {
      if ("([{".includes(ch)) level++;
      else if (")]}".includes(ch)) level--;
      else if (ch === "," && level === 0) args++;
    }
    seen.set(m[1], m[2].trim() ? args + 1 : 0);
  }
  const names = "abcdef";
  const params = (n: number) => Array.from({ length: n }, (_, i) => names[i] ?? `p${i}`).join(", ");
  if (!seen.size) return language === "python" ? "# Write your code here\n" : "// Write your code here\n";
  return [...seen]
    .map(([name, n]) =>
      language === "python" ? `def ${name}(${params(n)}):\n    # Write your code here\n    pass\n` : `function ${name}(${params(n)}) {\n  // Write your code here\n}\n`,
    )
    .join("\n");
}

/**
 * Starter code a student can run as given: tabs and Windows line ends tidied, shared indentation removed, and for
 * Python a missing indent after a ":" put back. Python code whose blocks still don't line up is replaced by a
 * skeleton built from the tests' calls, so the student never starts from an error they didn't make.
 */
export function normaliseStarter(language: "javascript" | "python", starter: string, tests: { call: string }[]): string {
  let lines = starter.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return skeleton(language, tests);
  const common = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  if (common > 0) lines = lines.map((l) => l.slice(Math.min(common, l.length - l.trimStart().length)));
  if (language === "python") {
    const fixed = pythonBlocks(lines, true);
    if (!fixed.ok || !pythonBlocks(fixed.lines, false).ok) return skeleton(language, tests);
    lines = fixed.lines;
  }
  return `${lines.join("\n")}\n`;
}

/* ------------------------------------------------------------------ */
/* Whole-lesson checks                                                 */
/* ------------------------------------------------------------------ */

export const MAX_LABS = 2;

interface LessonLike {
  sections: { title: string; steps: { say: string; board: Record<string, unknown>[]; lab?: Lab | null }[] }[];
}

function replaceIn(v: unknown, changes: Record<string, string>): unknown {
  if (typeof v === "string") {
    let t = v;
    for (const [from, to] of Object.entries(changes)) t = t.split(from).join(to);
    return t;
  }
  if (Array.isArray(v)) return v.map((x) => replaceIn(x, changes));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "id" || k === "type" ? x : replaceIn(x, changes)]));
  return v;
}

/**
 * Checks a whole lesson's labs: at most two (extra labs and the steps that only introduce them are dropped), and
 * the spreadsheet ranges the lesson teaches in a lab's part match the lab's own data, so a student who follows the
 * lesson gets the lab right.
 */
export function settleLessonLabs<T extends LessonLike>(content: T): T {
  let labs = 0;
  const sections = content.sections.map((sec) => {
    const steps = sec.steps.flatMap((st) => {
      if (!st.lab) return [st];
      if (labs < MAX_LABS) {
        labs++;
        return [st];
      }
      // An extra lab: drop the step when it only introduces the lab (and the part keeps other steps).
      return st.board.length === 0 && sec.steps.length > 1 ? [] : [{ ...st, lab: null }];
    });
    const kept = steps.length ? steps : [{ ...sec.steps[0], lab: null }];
    // Ranges written in this part, in the same column as a sheet lab's numbers, are made to match them.
    const changes: Record<string, string> = {};
    for (const st of kept) {
      if (st.lab?.kind !== "sheet") continue;
      const sheet = st.lab;
      const texts = kept.flatMap((x) => [x.say, JSON.stringify(x.board)]).join("\n");
      Object.assign(changes, alignRanges(texts, sheet.cells, sheet.task?.cell).changes);
    }
    if (!Object.keys(changes).length) return { ...sec, steps: kept };
    return { ...sec, steps: kept.map((st) => ({ ...st, say: replaceIn(st.say, changes) as string, board: replaceIn(st.board, changes) as typeof st.board })) };
  });
  return { ...content, sections };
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
