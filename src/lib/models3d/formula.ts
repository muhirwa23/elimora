/**
 * A small, safe parser for z = f(x, y) formulas used by 3D graphs. It only knows numbers, x, y, pi, e,
 * + - * / ^, brackets and a fixed list of functions, so a formula can never run code.
 */
type Fn = (x: number, y: number) => number;

const FUNCS: Record<string, (a: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, ln: Math.log, sqrt: Math.sqrt, abs: Math.abs,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, atan: Math.atan,
};

export class FormulaError extends Error {}

export function compileFormula(src: string): Fn {
  const text = src.replace(/\s+/g, "").toLowerCase();
  if (!text || text.length > 80) throw new FormulaError("Formula is empty or too long.");
  let i = 0;
  const peek = () => text[i];
  const eat = (c: string) => (text[i] === c ? (i++, true) : false);

  // expr := term (('+'|'-') term)*
  function expr(): Fn {
    let left = term();
    for (;;) {
      if (eat("+")) { const l = left, r = term(); left = (x, y) => l(x, y) + r(x, y); }
      else if (eat("-")) { const l = left, r = term(); left = (x, y) => l(x, y) - r(x, y); }
      else return left;
    }
  }
  // term := unary (('*'|'/'|implicit) unary)*
  function term(): Fn {
    let left = unary();
    for (;;) {
      if (eat("*")) { const l = left, r = unary(); left = (x, y) => l(x, y) * r(x, y); }
      else if (eat("/")) { const l = left, r = unary(); left = (x, y) => l(x, y) / r(x, y); }
      else if (peek() && /[a-z(0-9.]/.test(peek())) { const l = left, r = unary(); left = (x, y) => l(x, y) * r(x, y); } // 2x, x(y+1)
      else return left;
    }
  }
  // unary := '-' unary | power
  function unary(): Fn {
    if (eat("-")) { const u = unary(); return (x, y) => -u(x, y); }
    if (eat("+")) return unary();
    return power();
  }
  // power := atom ('^' unary)?   (right-associative)
  function power(): Fn {
    const base = atom();
    if (eat("^")) { const e = unary(); return (x, y) => Math.pow(base(x, y), e(x, y)); }
    return base;
  }
  function atom(): Fn {
    const c = peek();
    if (c === undefined) throw new FormulaError("Formula ends too early.");
    if (eat("(")) {
      const e = expr();
      if (!eat(")")) throw new FormulaError("A bracket is not closed.");
      return e;
    }
    const num = /^\d+(\.\d+)?|^\.\d+/.exec(text.slice(i));
    if (num) { i += num[0].length; const v = Number(num[0]); return () => v; }
    const word = /^[a-z]+/.exec(text.slice(i));
    if (word) {
      const w = word[0];
      if (w === "x") { i++; return (x) => x; }
      if (w === "y") { i++; return (_x, y) => y; }
      // Longest known name at this position (so "xy" reads as x*y and "sinx" as sin(x)).
      const name = Object.keys(FUNCS).concat(["pi", "e", "x", "y"]).filter((n) => w.startsWith(n)).sort((a, b) => b.length - a.length)[0];
      if (!name) throw new FormulaError(`Unknown name "${w}".`);
      i += name.length;
      if (name === "pi") return () => Math.PI;
      if (name === "e") return () => Math.E;
      if (name === "x") return (x) => x;
      if (name === "y") return (_x, y) => y;
      const f = FUNCS[name];
      const arg = power();
      return (x, y) => f(arg(x, y));
    }
    throw new FormulaError(`Unexpected "${c}".`);
  }

  const fn = expr();
  if (i !== text.length) throw new FormulaError(`Unexpected "${text[i]}".`);
  return fn;
}
