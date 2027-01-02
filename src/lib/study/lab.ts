// Labs inside a whiteboard lesson: a graph, a small spreadsheet or a code box the student works in while the
// lesson waits. Shared by the server (lesson checks, answer keys) and the browser.
import { z } from "zod";
import { colName, compileMath, evaluateSheet, ExprError, formatNumber, parseCellName } from "./expr";
import { placeProblem } from "./place";

const str = z.coerce.string().transform((s) => s.trim());
const num = z.coerce.number().refine(Number.isFinite, "must be a number");
/** A whole number kept inside [min, max]: a model asking for 20 rows gets 14, not the default. */
const clampInt = (min: number, max: number, fallback: number) =>
  z.coerce.number().transform((n) => (Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback)).catch(fallback);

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
  answer: num.optional().catch(undefined),
  tolerance: num.optional().catch(undefined),
  unit: str.pipe(z.string().max(20)).optional().catch(undefined),
  /** Graph: the answer is the first function's value at this x (with the sliders at their starting values). */
  atX: num.optional().catch(undefined),
  /** Sheet: the cell the student fills in, and the formula that would be right there. */
  cell: z.string().regex(/^[A-Za-z]{1,2}\d{1,3}$/).optional().catch(undefined),
  solution: str.pipe(z.string().max(200)).optional().catch(undefined),
  explain: str.pipe(z.string().max(300)).optional().catch(undefined),
  /** Graph: a place task, checked exactly in code (place.ts): put a point at a root, a value, a slope, or set a slider. */
  place: z
    .object({
      kind: z.enum(["root", "valueIs", "slopeIs", "through", "intersection"]),
      point: z.string().regex(/^[A-Z]$/).optional().catch(undefined),
      other: z.string().regex(/^[A-Z]$/).optional().catch(undefined),
      param: z.string().regex(/^[a-wyzA-WYZ]$/).optional().catch(undefined),
      target: num.optional().catch(undefined),
      at: z.tuple([num, num]).optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
});

/** A code test: an expression and the value it must give. An empty call checks what the program prints instead. */
const testSchema = z.object({ call: str.pipe(z.string().max(200)), expect: str.pipe(z.string().max(200)) });

const graphSchema = z.object({
  kind: z.literal("graph"),
  title: str.pipe(z.string().max(80)).catch("Graph"),
  functions: z.array(z.object({ expr: str.pipe(z.string().min(1).max(120)), label: str.pipe(z.string().max(40)).optional() })).min(1).max(3),
  params: z.array(paramSchema).max(3).catch([]).default([]),
  xRange: z.tuple([num, num]).catch([-10, 10]).default([-10, 10]),
  yRange: z.tuple([num, num]).optional().catch(undefined),
  /** Points on the graph. Without an id, or with move "fixed", a point stays where the lesson put it (as before Jan 2). */
  points: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Z]$/).optional().catch(undefined),
        x: num,
        y: num,
        label: str.pipe(z.string().max(30)).optional(),
        move: z.enum(["fixed", "free", "onCurve"]).catch("fixed").default("fixed"),
        curve: z.coerce.number().int().min(0).max(2).optional().catch(undefined),
      }),
    )
    .max(6)
    .catch([])
    .default([]),
  /** The grid step a dragged point snaps to; about a fortieth of the graph when left out. */
  snap: num.optional().catch(undefined),
  /** Live readings under the graph: a point's coordinates, the slope or distance between two, a curve's value at a point. */
  readings: z
    .array(z.object({ kind: z.enum(["coords", "slope", "distance", "valueAt"]), of: z.array(z.string().regex(/^[A-Z]$/)).min(1).max(2), curve: z.coerce.number().int().min(0).max(2).optional().catch(undefined) }))
    .max(4)
    .catch([])
    .default([]),
  editable: z.coerce.boolean().catch(true).default(true),
  task: taskSchema.nullish().catch(null),
});

const sheetSchema = z.object({
  kind: z.literal("sheet"),
  title: str.pipe(z.string().max(80)).catch("Spreadsheet"),
  cols: clampInt(2, 6, 4),
  rows: clampInt(2, 14, 6),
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

/** Where a student's movable points and sliders are, as the browser sends it (at most 20 numbers). */
export const graphStateSchema = z
  .object({
    points: z.record(z.string().regex(/^[A-Z]$/), z.tuple([z.number().finite(), z.number().finite()])).default({}),
    params: z.record(z.string().regex(/^[a-zA-Z]$/), z.number().finite()).default({}),
  })
  .refine((s) => Object.keys(s.points).length * 2 + Object.keys(s.params).length <= 20, "Too many values.");

export const labRawSchema = z.discriminatedUnion("kind", [graphSchema, sheetSchema, codeSchema]);
export type Lab = z.infer<typeof labRawSchema>;
export type GraphLab = Extract<Lab, { kind: "graph" }>;
export type SheetLab = Extract<Lab, { kind: "sheet" }>;
export type CodeLab = Extract<Lab, { kind: "code" }>;
export type LabTask = NonNullable<GraphLab["task"]>;

export const LAB_LANGUAGES = ["javascript", "python"] as const;

/* ------------------------------------------------------------------ */
/* Lab specs as different models write them                            */
/* ------------------------------------------------------------------ */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const pick = (o: Obj, keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== "");

const KINDS: Record<string, "graph" | "sheet" | "code"> = {
  graph: "graph", chart: "graph", plot: "graph", function: "graph", desmos: "graph", geogebra: "graph",
  sheet: "sheet", spreadsheet: "sheet", excel: "sheet", table: "sheet", calc: "sheet", "google sheets": "sheet",
  code: "code", program: "code", programming: "code", python: "code", javascript: "code", js: "code", py: "code", coding: "code",
};

/** "Python 3", "py", "JS", "node" → the language's name; null when it isn't one the lab runs. */
export function labLanguage(v: unknown): "python" | "javascript" | null {
  const s = String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (/^(python|py|python[0-9]*)$/.test(s) || s.startsWith("python")) return "python";
  if (/^(javascript|js|node|nodejs|ecmascript)$/.test(s)) return "javascript";
  return null;
}

/**
 * A number as a model or a student writes it: "2,750", "RWF 2 750", "2750 Frw", "$12.50", "15%" (with percent: true),
 * "1,5" (a French decimal comma). Null when it isn't a number.
 */
export function readNumber(v: unknown, unit?: string): { n: number; percent: boolean } | null {
  const r = readTyped(v, unit);
  return r ? { n: r.n, percent: r.percent } : null;
}

/** readNumber, and the number as it was typed once tidied ("1250.50"), to see how precisely it was written. */
function readTyped(v: unknown, unit?: string): { n: number; percent: boolean; text: string } | null {
  if (typeof v === "number") return Number.isFinite(v) ? { n: v, percent: false, text: String(v) } : null;
  if (typeof v !== "string") return null;
  let s = v.trim().replace(/[\u00a0\u202f]/g, " ").replace(/[\u2212\u2013]/g, "-");
  if (unit && unit.trim() && unit.trim() !== "%") s = s.split(unit.trim()).join(" ");
  s = s.replace(/\b(rwf|frw|rfw|usd|kes|ugx|tzs|eur|francs?)\b\.?/gi, " ").replace(/[$€£]/g, " ").trim();
  const percent = /%\s*$/.test(s);
  s = s.replace(/%\s*$/, "").trim();
  if (/^[-+]?\d{1,3}( \d{3})+(\.\d+)?$/.test(s)) s = s.replace(/ /g, "");
  // "1,250" is a thousand and more; "0,005" is a decimal comma.
  if (/^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^[-+]?\d+,\d+$/.test(s)) s = s.replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? { n, percent, text: s } : null;
}

/**
 * How precisely a number is written: the decimal places it gives (negative for 1.25e5) and its significant digits
 * ("0.050" has 3 decimals and 2 significant digits; "125000" has 0 decimals and 6).
 */
export function numberPrecision(text: string): { decimals: number; sig: number } {
  const m = /^[-+]?(\d*)(?:\.(\d*))?(?:e([-+]?\d+))?$/i.exec(text.trim().replace(/,/g, ""));
  if (!m) return { decimals: 0, sig: 0 };
  const [, whole = "", frac = "", exp = "0"] = m;
  const digits = (whole + frac).replace(/^0+/, "");
  return { decimals: frac.length - Number(exp), sig: digits.length };
}

/** A sheet cell's text as the formula engine should see it: "RWF 50,000" → "50000", "15%" → "0.15"; other text as is. */
export function cellForEngine(v: string): string {
  const t = v.trim();
  if (!t || t.startsWith("=")) return v;
  const r = readNumber(t);
  if (!r) return v;
  return String(r.percent ? round(r.n / 100) : r.n);
}

/** Spreadsheet formulas written the usual way: =sum(b2:b5) → =SUM(B2:B5), SUM(B2:B5) → =SUM(B2:B5), ; → ,. */
export function tidyFormula(f: string): string {
  let t = f.trim().replace(/^'+|'+$/g, "").replace(/[\u2212\u2013]/g, "-").replace(/×/g, "*").replace(/÷/g, "/");
  if (!t) return t;
  if (!t.startsWith("=") && /[A-Za-z(+\-*/^]/.test(t)) t = `=${t}`;
  t = t.replace(/\$?\b([A-Za-z]{1,2})\$?(\d{1,3})\b/g, (_m, c: string, d: string) => `${c.toUpperCase()}${d}`);
  t = t.replace(/\b([A-Za-z]+)\s*\(/g, (_m, name: string) => `${name.toUpperCase()}(`);
  return t.replace(/;/g, ",");
}

/** Cells written as a grid of rows ([["Item","Cost"],["Rent",50000]]) or a list ([{"cell":"A1","value":"Item"}]). */
function cellsFrom(v: unknown): Record<string, string> | unknown {
  const text = (x: unknown) => (x === null || x === undefined ? "" : typeof x === "object" ? JSON.stringify(x) : String(x));
  if (Array.isArray(v) && v.every(Array.isArray)) {
    const out: Record<string, string> = {};
    (v as unknown[][]).forEach((row, r) => row.forEach((x, c) => { const t = text(x); if (t.trim()) out[`${colName(c)}${r + 1}`] = t; }));
    return out;
  }
  if (Array.isArray(v) && v.every(isObj)) {
    const out: Record<string, string> = {};
    for (const it of v as Obj[]) {
      const k = pick(it, ["cell", "ref", "address", "name"]);
      if (typeof k === "string") out[k.trim()] = text(pick(it, ["value", "text", "content", "formula"]));
    }
    return out;
  }
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.trim(), text(x)]));
  return v;
}

/** Python's way of writing a value, as JSON where they mean the same: 'hi' → "hi", True → true, None → null. */
function tidyExpect(v: unknown, language: string): string {
  if (v === undefined || v === null) return language === "python" ? "None" : "null";
  if (typeof v !== "string") return JSON.stringify(v);
  const s = v.trim();
  const single = /^'((?:[^'\\]|\\.)*)'$/.exec(s);
  if (single) return JSON.stringify(single[1].replace(/\\'/g, "'"));
  return s;
}

/** Tests as models write them: objects with other key names, [call, expect] pairs, or Python/JS assert lines. */
function testsFrom(v: unknown, language: string): { call: string; expect: string }[] | unknown {
  if (!Array.isArray(v)) return isObj(v) || typeof v === "string" ? testsFrom([v], language) : v;
  const out: { call: string; expect: string }[] = [];
  const fromLine = (line: string) => {
    const t = line.trim().replace(/;$/, "");
    const eq =
      /^assert\s*\(?\s*(.+?)\s*(?:===|==)\s*(.+?)\s*\)?\s*(?:,\s*["'].*["'])?$/.exec(t) ||
      /^console\.assert\s*\(\s*(.+?)\s*(?:===|==)\s*(.+?)\s*\)$/.exec(t);
    if (eq) return void out.push({ call: eq[1].trim(), expect: tidyExpect(eq[2], language) });
    // assert.equal(add(2, 3), 5): split the two arguments at the comma outside brackets.
    const fn = /^assert\.(?:strictEqual|equal|deepStrictEqual|deepEqual)\s*\(([\s\S]*)\)$/.exec(t);
    if (fn) {
      let level = 0;
      for (let i = 0; i < fn[1].length; i++) {
        const ch = fn[1][i];
        if ("([{".includes(ch)) level++;
        else if (")]}".includes(ch)) level--;
        else if (ch === "," && level === 0) return void out.push({ call: fn[1].slice(0, i).trim(), expect: tidyExpect(fn[1].slice(i + 1).trim(), language) });
      }
      return;
    }
    const plain = /^(.+?)\s*(?:===|==|->|=>|→)\s*(.+)$/.exec(t);
    if (plain) out.push({ call: plain[1].trim(), expect: tidyExpect(plain[2], language) });
  };
  for (const t of v) {
    if (typeof t === "string") {
      for (const line of t.split(/\n/)) if (line.trim()) fromLine(line);
    } else if (Array.isArray(t) && t.length >= 2) {
      out.push({ call: String(t[0]).trim(), expect: tidyExpect(t[1], language) });
    } else if (isObj(t)) {
      const call = pick(t, ["call", "input", "expression", "expr", "code", "test", "run"]);
      const expect = pick(t, ["expect", "expected", "output", "result", "returns", "value", "answer", "expected_output", "expectedOutput"]);
      const printed = pick(t, ["stdout", "prints", "printed", "expected_stdout", "expectedStdout"]);
      if (typeof call === "string" && /^\s*assert\b|console\.assert/.test(call) && expect === undefined) fromLine(call);
      else if (typeof call === "string" && call.trim() && expect !== undefined) out.push({ call: call.trim(), expect: tidyExpect(expect, language) });
      else if (printed !== undefined || (expect !== undefined && (call === undefined || call === ""))) out.push({ call: "", expect: String(printed ?? expect).trim() });
    }
  }
  // print(add(2, 3)) and console.log(add(2, 3)) are checked by the value inside: the runner also accepts printing.
  return out.slice(0, 6).filter((t) => t.call.length <= 200 && t.expect.length <= 200);
}

/** Fenced code (```python ... ```) as plain code. */
function unfence(code: string): string {
  const m = /^\s*```[\w+-]*[^\S\n]*\n?([\s\S]*?)\n?```\s*$/.exec(code);
  return m ? m[1] : code.replace(/^\s*```[\w+-]*\s*\n/, "").replace(/\n```\s*$/, "");
}

/**
 * Brings a lab from any model into the shape Algojua expects, before it is checked: other names for the kind and
 * fields, a task given as plain text, sheet cells as a grid, numbers with units and commas, tests as assert lines.
 */
export function prepareLab(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  const r: Obj = { ...raw };
  const kindWord = String(pick(r, ["kind", "type", "tool", "lab"]) ?? "").toLowerCase().trim();
  const kind = KINDS[kindWord] ?? (r.starter !== undefined || r.tests !== undefined ? "code" : r.cells !== undefined ? "sheet" : r.functions !== undefined ? "graph" : kindWord);
  r.kind = kind;
  if (typeof r.task === "string") r.task = { prompt: r.task };
  if (isObj(r.task)) {
    const t: Obj = { ...r.task };
    t.prompt ??= pick(t, ["question", "instructions", "instruction", "text", "goal"]) ?? pick(r, ["prompt", "question", "instructions"]);
    t.explain ??= pick(t, ["explanation", "why", "hint"]);
    if (t.answer !== undefined && typeof t.answer !== "number") {
      const a = readNumber(t.answer);
      if (a) {
        t.answer = a.n;
        if (a.percent && t.unit === undefined) t.unit = "%";
      } else delete t.answer;
    }
    if (t.atX !== undefined && typeof t.atX !== "number") t.atX = readNumber(t.atX)?.n;
    r.task = t;
  } else if (r.task === undefined && typeof pick(r, ["prompt", "question", "instructions"]) === "string") {
    r.task = { prompt: pick(r, ["prompt", "question", "instructions"]) };
  }
  if (kind === "sheet") {
    r.cells = cellsFrom(pick(r, ["cells", "data", "grid", "table", "values"]));
    if (isObj(r.cells)) {
      r.cells = Object.fromEntries(Object.entries(r.cells as Record<string, string>).map(([k, v]) => [k.toUpperCase(), v.trim().startsWith("=") ? tidyFormula(v) : cellForEngine(v)]));
    }
    const t = isObj(r.task) ? (r.task as Obj) : null;
    if (t) {
      const cell = pick(t, ["cell", "target", "targetCell", "target_cell", "answerCell", "answer_cell", "inputCell"]);
      t.cell = typeof cell === "string" ? cell.trim().replace(/\$/g, "").toUpperCase() : undefined;
      const sol = pick(t, ["solution", "formula", "expected_formula", "expectedFormula", "answerFormula"]);
      t.solution = sol === undefined ? undefined : tidyFormula(String(sol));
    }
    // A grid big enough for its own data and task cell (within the lab's limits).
    const used = [...Object.keys(isObj(r.cells) ? r.cells : {}), ...(t && typeof t.cell === "string" ? [t.cell] : [])].map(parseCellName).filter((c): c is { col: number; row: number } => !!c);
    const cols = Number(r.cols ?? r.columns);
    const rows = Number(r.rows);
    const needC = Math.max(0, ...used.map((c) => c.col + 1));
    const needR = Math.max(0, ...used.map((c) => c.row + 1));
    if (needC || Number.isFinite(cols)) r.cols = Math.max(Number.isFinite(cols) ? cols : 0, needC, 2);
    if (needR || Number.isFinite(rows)) r.rows = Math.max(Number.isFinite(rows) ? rows : 0, needR, 2);
  }
  if (kind === "code") {
    const named = pick(r, ["language", "lang"]);
    const lang = labLanguage(named) ?? labLanguage(kindWord);
    // A language the labs can't run (C++, Java, SQL): no lab, rather than a code box that can only fail.
    if (named !== undefined && !lang) return { ...r, kind: "unsupported" };
    const starter = pick(r, ["starter", "starterCode", "starter_code", "code", "template", "scaffold"]);
    let code = starter === undefined ? "" : unfence(String(starter));
    if (Array.isArray(starter)) code = starter.map(String).join("\n");
    const guessed = /^\s*(def |import |from \w+ import|print\()/m.test(code) ? "python" : /\b(function |const |let |=>|console\.log)/.test(code) ? "javascript" : null;
    r.language = lang ?? guessed ?? "python";
    r.starter = code;
    r.tests = testsFrom(pick(r, ["tests", "testCases", "test_cases", "checks", "cases", "examples"]), String(r.language));
  }
  return r;
}

/**
 * Checks a lab from a lesson and settles its answer key. Formulas must parse with Algojua's own engine; a graph
 * task at an x, or a sheet task with a solution formula, gets its answer computed here (not taken on the AI's word).
 * Returns null for a lab that can't work, so a bad lab never breaks the lesson.
 */
export function normaliseLab(raw: unknown): Lab | null {
  const parsed = labRawSchema.safeParse(prepareLab(raw));
  if (!parsed.success) return null;
  const lab = parsed.data;
  // Lessons made before Dec 31 stored a loose tolerance worked out for every answer (0.5 %: 125,000 took ±625).
  // That was not the lesson's own choice, so it is worked out again below.
  if (lab.kind !== "code" && lab.task?.tolerance !== undefined && lab.task.answer !== undefined && Math.abs(lab.task.tolerance - oldTolerance(lab.task.answer)) <= 1e-9 * Math.max(1, Math.abs(lab.task.answer))) {
    lab.task = { ...lab.task, tolerance: undefined };
  }
  try {
    if (lab.kind === "graph") {
      let [x0, x1] = lab.xRange;
      if (!(x1 > x0)) [x0, x1] = [-10, 10];
      lab.xRange = [x0, x1];
      if (lab.yRange && !(lab.yRange[1] > lab.yRange[0])) lab.yRange = undefined;
      lab.params = lab.params
        .filter((p) => p.max > p.min)
        .map((p) => {
          const step = p.step && p.step > 0 ? p.step : (p.max - p.min) / 100;
          // The starting value sits on the slider's own step, as the slider shows it and the placement check reads it.
          const clamped = Math.min(p.max, Math.max(p.min, p.value));
          const value = Math.min(p.max, Math.max(p.min, Math.round((clamped - p.min) / step) * step + p.min));
          return { ...p, value: Math.round(value * 1e9) / 1e9, step };
        });
      const names = ["x", ...lab.params.map((p) => p.name)];
      const fns = lab.functions.map((f) => compileMath(f.expr, names));
      // Movable points need a name; a point sliding on a curve that isn't there slides on the first one.
      lab.points = lab.points.map((p) => ({
        ...p,
        move: p.id ? p.move : "fixed",
        curve: p.move === "onCurve" ? (p.curve !== undefined && p.curve < lab.functions.length ? p.curve : 0) : undefined,
      }));
      if (lab.snap !== undefined && !(lab.snap > 0 && lab.snap <= (x1 - x0) / 4)) lab.snap = undefined;
      const ids = new Set(lab.points.map((p) => p.id).filter(Boolean));
      lab.readings = lab.readings.filter((r) => r.of.every((id) => ids.has(id)) && (r.kind === "coords" || r.kind === "valueAt" ? r.of.length >= 1 : r.of.length === 2));
      if (lab.task?.place) {
        // A place task is checked by placement, not by a number: no answer key from atX. The formulas stay as the
        // lesson wrote them, since the server checks against those.
        lab.task = { ...lab.task, atX: undefined, answer: undefined };
        lab.editable = false;
      }
      // Reject a lab whose movable points clash with its sliders or whose place task has no answer inside the graph.
      // Labs with only fixed points are left as they were before movable points existed.
      if ((lab.task?.place || lab.points.some((p) => p.move !== "fixed")) && placeProblem(lab)) return null;
      if (lab.task && !lab.task.place) {
        if (lab.task.atX !== undefined) {
          const vars = Object.fromEntries([["x", lab.task.atX], ...lab.params.map((p) => [p.name, p.value])]);
          const y = fns[0](vars);
          if (!Number.isFinite(y)) lab.task = null;
          else lab.task.answer = round(y);
        }
        if (lab.task) lab.task = withTolerance(lab.task, true);
      }
      return lab;
    }
    if (lab.kind === "sheet") {
      if (lab.task?.place) lab.task = { ...lab.task, place: undefined };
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
          lab.task.solution = alignRanges(tidyFormula(lab.task.solution), lab.cells, cell).text;
          const solved = evaluateSheet({ ...lab.cells, [cell]: lab.task.solution.startsWith("=") ? lab.task.solution : `=${lab.task.solution}` });
          const v = solved.values[cell];
          if (typeof v !== "number" || solved.errors[cell]) lab.task = null;
          // A task asked in % whose formula gives a fraction (=B2/B3 is 0.15): the answer is 15 %, not 0.15 %.
          else lab.task = { ...lab.task, cell, answer: round(isPercentTask(lab.task) && givesFraction(lab.task.solution, lab.cells) ? v * 100 : v) };
          // The student fills that cell in: it starts empty.
          if (lab.task) delete lab.cells[cell];
        } else {
          // No solution given: a formula the model left in the task cell is the solution; a number there is the answer.
          const there = lab.cells[cell];
          if (there?.startsWith("=")) {
            delete lab.cells[cell];
            return normaliseLab({ ...lab, task: { ...lab.task, solution: there } });
          }
          const given = there !== undefined ? readNumber(there) : null;
          lab.task = { ...lab.task, cell, ...(lab.task.answer === undefined && given ? { answer: given.n } : {}) };
          delete lab.cells[cell];
        }
      }
      if (lab.task) lab.task = withTolerance(lab.task, Object.values(lab.cells).every((v) => !isNumberCell(v) || Number.isInteger(Number(v.replace(/[,\s]/g, "")))));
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
    const m = /^\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/.exec(innerCall(t.call));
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

/** print(add(2, 3)) and console.log(add(2, 3)) → add(2, 3). */
const innerCall = (call: string) => call.replace(/^\s*(?:print|console\.log)\s*\(([\s\S]*)\)\s*$/, "$1").trim();

/** The functions a piece of code defines (def f, function f, const f = (...) =>). */
function definedNames(language: "javascript" | "python", code: string): string[] {
  const re = language === "python" ? /^\s*def\s+([A-Za-z_]\w*)\s*\(/gm : /(?:\bfunction\s+([A-Za-z_$][\w$]*)\s*\(|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>))/g;
  return [...code.matchAll(re)].map((m) => m[1] ?? m[2]).filter(Boolean);
}

/** The functions the tests call: add(2, 3) → add. Method calls (s.upper()) and builtins (len) don't count. */
function calledNames(tests: { call: string }[]): string[] {
  const builtins = new Set(["print", "len", "str", "int", "float", "list", "sorted", "sum", "round", "abs", "max", "min", "JSON", "Math", "String", "Number", "console", "Array", "Object"]);
  const out: string[] = [];
  for (const t of tests) {
    const m = /^\s*([A-Za-z_$][\w$]*)\s*\(/.exec(innerCall(t.call));
    if (m && !builtins.has(m[1]) && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/**
 * Starter code whose function names match what the tests call. A model sometimes names the function one thing in
 * the starter and another in the tests (def total(...) vs total_cost([...])): the one function is renamed to the
 * tests' name, or a skeleton is added for a function the starter lacks, so a student who fills in the starter passes.
 */
function matchTestNames(language: "javascript" | "python", code: string, tests: { call: string }[]): string {
  const called = calledNames(tests);
  if (!called.length || !code.trim()) return code;
  const defined = definedNames(language, code);
  const missing = called.filter((n) => !defined.includes(n));
  if (!missing.length) return code;
  const unused = defined.filter((n) => !called.includes(n));
  if (missing.length === 1 && unused.length === 1 && defined.length === 1) {
    return code.replace(new RegExp(`(?<![\\w$.])${unused[0].replace(/\$/g, "\\$")}(?![\\w$])`, "g"), missing[0]);
  }
  const extra = skeleton(language, tests.filter((t) => missing.includes(calledNames([t])[0] ?? "")));
  return `${code.replace(/\s+$/, "")}\n\n${extra}`;
}

/**
 * Starter code a student can run as given: tabs and Windows line ends tidied, shared indentation removed, and for
 * Python a missing indent after a ":" put back. Python code whose blocks still don't line up is replaced by a
 * skeleton built from the tests' calls, so the student never starts from an error they didn't make.
 */
export function normaliseStarter(language: "javascript" | "python", starter: string, tests: { call: string }[]): string {
  const code = matchTestNames(language, unfence(starter), tests);
  let lines = code.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n").map((l) => l.replace(/\s+$/, ""));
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

/** The tolerance every lab answer got before Dec 31 (too loose for big or small answers); see normaliseLab. */
function oldTolerance(answer: number): number {
  return Math.max(0.01, Math.abs(answer) * 0.005);
}

const isPercentTask = (t: { unit?: string }) => (t.unit ?? "").trim() === "%";

/**
 * Does a sheet formula give a fraction for a task asked in %? Lessons keep rates as fractions in cells (0.15, per
 * labGuide), so =B2/B3 or =B2*C2 gives 0.15 for 15 %. Not when the formula multiplies by 100 itself, or a number it
 * uses sits under a "%" heading and is already in percent (15, not 0.15).
 */
function givesFraction(solution: string | undefined, cells: Record<string, string>): boolean {
  if (!solution) return false;
  if (/\*\s*100(?![\d.])|(?<![\d.])100\s*\*|\/\s*0?\.01(?!\d)/.test(solution)) return false;
  const refs: string[] = [];
  for (const m of solution.matchAll(/\b([A-Z]{1,2})(\d{1,3})(?::([A-Z]{1,2})(\d{1,3}))?\b/g)) {
    const [, c0, r0, c1, r1] = m;
    if (!c1) refs.push(`${c0}${r0}`);
    else if (c0 === c1) for (let r = Math.min(+r0, +r1); r <= Math.max(+r0, +r1); r++) refs.push(`${c0}${r}`);
  }
  return !refs.some((ref) => {
    const v = cells[ref];
    if (!isNumberCell(v) || Math.abs(Number(v!.replace(/[,\s]/g, ""))) <= 1) return false;
    return (cells[`${ref.replace(/\d+$/, "")}1`] ?? "").includes("%");
  });
}

/**
 * How far a student's number may be from the answer, settled with the lab:
 * - 0 (exact) when the answer and the numbers it comes from are whole: a 125,000 RWF total is 125,000, not 125,600;
 * - the lesson's own tolerance when it gave one, never looser than the old 0.5 %;
 * - otherwise none is stored, and checkLabAnswer goes by how precisely the student wrote the number.
 */
function withTolerance(t: LabTask, wholeData: boolean): LabTask {
  if (t.answer === undefined) return { ...t, tolerance: undefined };
  if (wholeData && Number.isInteger(t.answer)) return { ...t, tolerance: 0 };
  if (t.tolerance !== undefined && t.tolerance >= 0) return { ...t, tolerance: Math.min(t.tolerance, oldTolerance(t.answer)) };
  return { ...t, tolerance: undefined };
}

/** The answer as the student is told it: "15%", "2,750 RWF", "7.389056". */
export function labAnswerText(task: { answer?: number; unit?: string }, format: (n: number) => string = formatNumber): string {
  if (task.answer === undefined) return "";
  const unit = (task.unit ?? "").trim();
  return `${format(task.answer)}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}`;
}

/**
 * Is a student's number right? Accepts "1,250", "1 250", "RWF 1,250", "1,5" (decimal comma), and percentages both
 * ways: "15%" and "0.15" are the same answer, and for a task in % "15" and "0.15" both count. How close it must be:
 * - a tolerance of 0: exactly the answer (float noise aside);
 * - a number written to at least as many decimals as the answer is shown with: within half a unit of its own last
 *   decimal place, plus a billionth of the answer for float noise (0.30000000000000004 for 0.3);
 * - a number rounded to fewer decimals: correctly rounded, and to at least 3 significant digits (7.39 for 7.389056
 *   counts; 0.01 or 0 for 0.005 does not);
 * - a lesson's own tolerance also counts.
 */
export function checkLabAnswer(task: LabTask, value: number | string | null | undefined): boolean | null {
  if (task.answer === undefined) return null;
  const read = readTyped(typeof value === "number" ? value : String(value ?? ""), task.unit);
  if (!read) return false;
  const a = task.answer;
  const typed = numberPrecision(read.text);
  const shown = numberPrecision(formatNumber(a).replace(/,/g, ""));
  const noise = 1e-9 * Math.max(1, Math.abs(a));
  // The number as given, a percent turned into a fraction, and (for a task in %) a fraction turned into a percent,
  // each with the decimals it then has.
  // A number written with % is a percent: "0.15%" is not 15 %.
  const tries = [{ n: read.n, decimals: typed.decimals }];
  if (read.percent) tries.push({ n: read.n / 100, decimals: typed.decimals + 2 });
  else if (isPercentTask(task)) tries.push({ n: read.n * 100, decimals: typed.decimals - 2 });
  return tries.some(({ n, decimals }) => {
    const off = Math.abs(n - a);
    if (task.tolerance === 0) return off <= noise;
    if (task.tolerance !== undefined && off <= task.tolerance + noise) return true;
    const half = 0.5 * 10 ** -decimals;
    if (decimals >= shown.decimals) return off <= half + noise;
    return typed.sig >= 3 && off <= half * (1 + 1e-9) + noise;
  });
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
     For roots, gradients, linear models or break-even, the student can instead MOVE a point: give "points" with "id" (one capital letter, not a slider's letter),"move":"onCurve" (slides along "curve", an index into functions) or "free", and "readings"?:[{"kind":"coords"|"slope"|"distance"|"valueAt","of":[point ids, 1 or 2],"curve"?:0}], and a task with "place" instead of "atX":
       "place":{"kind":"root","point":"P"} (drag P to where the first curve crosses zero), {"kind":"valueIs","point":"P","target":number}, {"kind":"slopeIs","point":"P","other":"Q","target":number}, {"kind":"through","param":"a","at":[x,y]} (set slider a so the graph passes through (x,y)), or {"kind":"intersection","point":"P"} (two functions). The answer must lie inside xRange; start the point away from it. Algojua checks the placement itself. At most one place task per section. Don't give away the answer: the lab's own step and the steps before it in that section must not write or say where the point goes (no "the roots are at x = -2 and 2"); reveal it only after the lab. Only write "drag", "move the point" or "try it yourself" in a step that has the lab.
   {"kind":"sheet","title":string,"cols":2-6,"rows":2-14,"cells":{"A1":"Item","B1":"Cost","A2":"Rent","B2":"50000",...},
    "task":{"prompt": what to work out,"cell": the empty cell where the student writes the formula or number,"solution": the right formula for that cell, like "=SUM(B2:B5)","unit"?:string,"explain": one sentence}}
     Use for budgets, accounting, statistics, percentages, tables of numbers. "cells" is an object keyed by cell name; numbers are plain digits ("50000", "0.15"), with units and % in the heading, not in the cell. Formulas: + - * / ^ %, SUM, AVERAGE, MIN, MAX, COUNT, MEDIAN, ROUND (no IF, VLOOKUP or other functions).
   {"kind":"code","title":string,"language":"python" or "javascript" (the language the material teaches; python when unsure),"starter": a few lines to start from, plain code with no \`\`\` fences, defining the function the tests call (same name),"tests":[{"call": a call of that function in that language like "add(2, 3)","expect": the value it must RETURN, as JSON, like "5" or "\\"hello\\"" or "[1, 2]"}] (2-4),"task":{"prompt": what to write,"explain": one sentence}}
     Use for programming topics only. The function returns its answer (not print). No input(), no files, no internet: values come in as arguments.
   A step with a lab has no "check". Its "say" introduces the lab ("Now try it yourself on the graph below").`;
}
