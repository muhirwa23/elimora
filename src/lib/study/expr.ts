// Algojua's own formula engine for the labs: a small parser for maths expressions ("2x^2 + a*sin(x)") and
// spreadsheet formulas ("=SUM(B2:B5)*1.18"). It never uses eval: formulas from a lesson or a student are parsed
// into a tree and only the operations below can run.

export type Node =
  | { t: "num"; v: number }
  | { t: "id"; name: string }
  | { t: "ref"; col: number; row: number } // spreadsheet cell, 0-based
  | { t: "range"; from: { col: number; row: number }; to: { col: number; row: number } }
  | { t: "neg"; a: Node }
  | { t: "pct"; a: Node }
  | { t: "bin"; op: "+" | "-" | "*" | "/" | "^"; a: Node; b: Node }
  | { t: "call"; name: string; args: Node[] };

export class ExprError extends Error {}

const FUNCS_MATH: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2,
  floor: Math.floor, ceil: Math.ceil, round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  min: (...a) => Math.min(...a), max: (...a) => Math.max(...a), pow: Math.pow,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };
/** Own keys only, so names like "constructor" or "toString" never reach a built-in. */
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const constOf = (name: string) => (has(CONSTS, name.toLowerCase()) ? CONSTS[name.toLowerCase()] : undefined);

/** Spreadsheet column letters to index: A -> 0, Z -> 25, AA -> 26. */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function parseCellName(name: string): { col: number; row: number } | null {
  const m = /^([A-Za-z]{1,2})(\d{1,3})$/.exec(name.trim());
  if (!m) return null;
  return { col: colIndex(m[1]), row: Number(m[2]) - 1 };
}

type Tok = { k: "num"; v: number } | { k: "id"; v: string } | { k: "op"; v: string };

function tokenize(src: string, sheet: boolean): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      out.push({ k: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = (sheet ? /^[A-Za-z_][A-Za-z0-9_]*(:[A-Za-z]{1,2}\d{1,3})?/ : /^[A-Za-z_][A-Za-z0-9_]*/).exec(src.slice(i));
    if (id) {
      out.push({ k: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    if ("+-*/^(),%×÷·".includes(c)) {
      out.push({ k: "op", v: c === "×" || c === "·" ? "*" : c === "÷" ? "/" : c });
      i++;
      continue;
    }
    if (c === ";" && sheet) {
      out.push({ k: "op", v: "," });
      i++;
      continue;
    }
    throw new ExprError(`Unexpected "${c}"`);
  }
  return out;
}

/**
 * Parses an expression. In maths mode, identifiers are variables or functions and "2x" means 2*x. In sheet
 * mode, identifiers like B2 are cells and B2:B5 is a range (only allowed inside a function).
 */
export function parse(src: string, opts: { sheet?: boolean } = {}): Node {
  const sheet = !!opts.sheet;
  const text = sheet ? src.replace(/^\s*=/, "") : src;
  if (text.length > 400) throw new ExprError("That formula is too long.");
  const toks = tokenize(text, sheet);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.k === "op" && peek()!.v === v;
  const eat = (v: string) => {
    if (!isOp(v)) throw new ExprError(`Expected "${v}"`);
    p++;
  };
  let depth = 0;

  function expr(): Node {
    let a = term();
    while (isOp("+") || isOp("-")) {
      const op = toks[p++].v as "+" | "-";
      a = { t: "bin", op, a, b: term() };
    }
    return a;
  }
  // Implicit multiplication starts when a number, name or bracket follows directly (maths only).
  const startsFactor = () => !sheet && (peek()?.k === "id" || peek()?.k === "num" || isOp("("));
  function term(): Node {
    let a = unary();
    for (;;) {
      if (isOp("*") || isOp("/")) {
        const op = toks[p++].v as "*" | "/";
        a = { t: "bin", op, a, b: unary() };
      } else if (startsFactor()) {
        a = { t: "bin", op: "*", a, b: power() };
      } else return a;
    }
  }
  function unary(): Node {
    if (isOp("-")) {
      p++;
      return { t: "neg", a: unary() };
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return power();
  }
  function power(): Node {
    let a = postfix();
    if (isOp("^")) {
      p++;
      a = { t: "bin", op: "^", a, b: unary() }; // right-associative, and 2^-1 works
    }
    return a;
  }
  function postfix(): Node {
    let a = atom();
    while (isOp("%")) {
      p++;
      a = { t: "pct", a };
    }
    return a;
  }
  function atom(): Node {
    const tk = peek();
    if (!tk) throw new ExprError("The formula ends too early.");
    if (tk.k === "num") {
      p++;
      return { t: "num", v: tk.v };
    }
    if (tk.k === "op" && tk.v === "(") {
      p++;
      if (++depth > 40) throw new ExprError("Too many brackets.");
      const a = expr();
      eat(")");
      depth--;
      return a;
    }
    if (tk.k === "id") {
      p++;
      const name = tk.v;
      if (isOp("(")) {
        p++;
        if (++depth > 40) throw new ExprError("Too many brackets.");
        const args: Node[] = [];
        if (!isOp(")")) {
          do args.push(arg());
          while (isOp(",") && ++p);
        }
        eat(")");
        depth--;
        return { t: "call", name: name.toLowerCase(), args };
      }
      if (sheet) {
        if (name.includes(":")) throw new ExprError("A range like B2:B5 goes inside a function, like SUM(B2:B5).");
        const cell = parseCellName(name);
        if (cell) return { t: "ref", ...cell };
        const k = constOf(name);
        if (k !== undefined) return { t: "num", v: k };
        throw new ExprError(`"${name}" isn't a cell.`);
      }
      return { t: "id", name };
    }
    throw new ExprError(`Unexpected "${tk.v}"`);
  }
  function arg(): Node {
    const tk = peek();
    if (sheet && tk?.k === "id" && tk.v.includes(":")) {
      p++;
      const [a, b] = tk.v.split(":");
      const from = parseCellName(a);
      const to = parseCellName(b);
      if (!from || !to) throw new ExprError(`"${tk.v}" isn't a range.`);
      return { t: "range", from: { col: Math.min(from.col, to.col), row: Math.min(from.row, to.row) }, to: { col: Math.max(from.col, to.col), row: Math.max(from.row, to.row) } };
    }
    return expr();
  }

  const tree = expr();
  if (p < toks.length) throw new ExprError(`Unexpected "${toks[p].v}"`);
  return tree;
}

/** Names a maths expression uses (variables, not functions or constants). */
export function variables(node: Node, out = new Set<string>()): Set<string> {
  switch (node.t) {
    case "id":
      if (constOf(node.name) === undefined) out.add(node.name);
      break;
    case "neg":
    case "pct":
      variables(node.a, out);
      break;
    case "bin":
      variables(node.a, out);
      variables(node.b, out);
      break;
    case "call":
      node.args.forEach((a) => variables(a, out));
      break;
  }
  return out;
}

/** Evaluates a maths expression with the given variables (x, sliders). Unknown names and functions throw. */
export function evalMath(node: Node, vars: Record<string, number>): number {
  switch (node.t) {
    case "num":
      return node.v;
    case "id": {
      if (has(vars, node.name)) return vars[node.name];
      const c = constOf(node.name);
      if (c !== undefined) return c;
      throw new ExprError(`"${node.name}" has no value.`);
    }
    case "neg":
      return -evalMath(node.a, vars);
    case "pct":
      return evalMath(node.a, vars) / 100;
    case "bin":
      return binop(node.op, evalMath(node.a, vars), evalMath(node.b, vars));
    case "call": {
      const f = has(FUNCS_MATH, node.name) ? FUNCS_MATH[node.name] : undefined;
      if (!f) throw new ExprError(`"${node.name}" isn't a function I know.`);
      return f(...node.args.map((a) => evalMath(a, vars)));
    }
    default:
      throw new ExprError("Cells only work in the spreadsheet.");
  }
}

function binop(op: string, a: number, b: number): number {
  switch (op) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      return a / b;
    default:
      return Math.pow(a, b);
  }
}

/** Compiles a maths expression once for fast plotting. Throws ExprError for a bad formula or unknown names. */
export function compileMath(src: string, allowed: string[]): (vars: Record<string, number>) => number {
  const tree = parse(src);
  const unknown = [...variables(tree)].filter((v) => !allowed.includes(v));
  if (unknown.length) throw new ExprError(`"${unknown[0]}" has no value here.`);
  const check = (n: Node): void => {
    if (n.t === "call" && !has(FUNCS_MATH, n.name)) throw new ExprError(`"${n.name}" isn't a function I know.`);
    if (n.t === "call") n.args.forEach(check);
    if (n.t === "bin") {
      check(n.a);
      check(n.b);
    }
    if (n.t === "neg" || n.t === "pct") check(n.a);
  };
  check(tree);
  return (vars) => evalMath(tree, vars);
}

/* ------------------------------------------------------------------ */
/* Spreadsheet                                                         */
/* ------------------------------------------------------------------ */

export type CellValue = number | string | null;
export interface SheetResult {
  values: Record<string, CellValue>;
  errors: Record<string, string>;
}

const SHEET_FUNCS: Record<string, (nums: number[], raw: number[][]) => number> = {
  sum: (n) => n.reduce((a, b) => a + b, 0),
  average: (n) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : NaN),
  avg: (n) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : NaN),
  min: (n) => (n.length ? Math.min(...n) : 0),
  max: (n) => (n.length ? Math.max(...n) : 0),
  count: (n) => n.length,
  product: (n) => n.reduce((a, b) => a * b, 1),
  median: (n) => {
    if (!n.length) return NaN;
    const s = [...n].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  },
  round: (_n, raw) => {
    const [x, d] = [raw[0]?.[0] ?? NaN, raw[1]?.[0] ?? 0];
    return Math.round(x * 10 ** d) / 10 ** d;
  },
  abs: (n) => Math.abs(n[0]),
  sqrt: (n) => Math.sqrt(n[0]),
  power: (_n, raw) => Math.pow(raw[0]?.[0] ?? NaN, raw[1]?.[0] ?? NaN),
};

/**
 * Works out every cell of a small sheet. Cells hold numbers, text, or formulas starting with "=". A formula that
 * refers to itself (directly or round a loop) shows an error instead of hanging.
 */
export function evaluateSheet(cells: Record<string, string>): SheetResult {
  const values: Record<string, CellValue> = {};
  const errors: Record<string, string> = {};
  const state: Record<string, "busy" | "done"> = {};
  const norm: Record<string, string> = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k.toUpperCase(), v]));

  const cellValue = (name: string): CellValue => {
    if (!/^[A-Z]{1,2}\d{1,3}$/.test(name)) throw new ExprError(`"${name}" isn't a cell.`);
    if (state[name] === "done") return values[name];
    if (state[name] === "busy") throw new ExprError("This formula refers to itself.");
    state[name] = "busy";
    const raw = (has(norm, name) ? norm[name] : "").trim();
    let v: CellValue = null;
    try {
      if (!raw) v = null;
      else if (raw.startsWith("=")) {
        const n = evalSheet(parse(raw, { sheet: true }));
        if (!Number.isFinite(n)) throw new ExprError(Number.isNaN(n) ? "Not a number." : "Divides by zero.");
        v = n;
      } else {
        const num = Number(raw.replace(/,/g, ""));
        v = raw !== "" && Number.isFinite(num) ? num : raw;
      }
    } catch (err) {
      errors[name] = err instanceof ExprError ? err.message : "This formula doesn't work.";
      v = null;
    }
    values[name] = v;
    state[name] = "done";
    return v;
  };
  const numAt = (col: number, row: number): number => {
    const name = `${colName(col)}${row + 1}`;
    const v = cellValue(name);
    if (errors[name]) throw new ExprError(`${name} has an error.`);
    if (v === null) return 0;
    if (typeof v === "string") throw new ExprError(`${name} isn't a number.`);
    return v;
  };
  const evalSheet = (node: Node): number => {
    switch (node.t) {
      case "num":
        return node.v;
      case "ref":
        return numAt(node.col, node.row);
      case "neg":
        return -evalSheet(node.a);
      case "pct":
        return evalSheet(node.a) / 100;
      case "bin":
        return binop(node.op, evalSheet(node.a), evalSheet(node.b));
      case "call": {
        const f = has(SHEET_FUNCS, node.name) ? SHEET_FUNCS[node.name] : undefined;
        if (!f) throw new ExprError(`${node.name.toUpperCase()} isn't a function this sheet knows.`);
        const raw: number[][] = node.args.map((a) => {
          if (a.t !== "range") return [evalSheet(a)];
          const out: number[] = [];
          for (let r = a.from.row; r <= a.to.row; r++)
            for (let c = a.from.col; c <= a.to.col; c++) {
              const name = `${colName(c)}${r + 1}`;
              const v = cellValue(name);
              if (errors[name]) throw new ExprError(`${name} has an error.`);
              if (typeof v === "number") out.push(v); // text and empty cells are skipped, as in a spreadsheet
            }
          return out;
        });
        return f(raw.flat(), raw);
      }
      default:
        throw new ExprError("This sheet doesn't use letters as values.");
    }
  };
  for (const name of Object.keys(norm)) cellValue(name);
  return { values, errors };
}

/** A number shown the way people write it: no float noise, at most 6 significant decimals. */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "–";
  if (Number.isInteger(n)) return n.toLocaleString("en-US", { useGrouping: Math.abs(n) >= 1000 });
  const s = Number(n.toPrecision(10));
  return Math.abs(s) >= 1000 ? s.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(Number(s.toFixed(6)));
}
