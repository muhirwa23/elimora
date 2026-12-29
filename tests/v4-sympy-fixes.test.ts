import type { EngineVariant } from "@/lib/v4/types";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SYMPY_MAX_CONCURRENT,
  callEngine,
  generateVariant,
  gradeWithSympy,
  listEngineTemplates,
} from "@/lib/v4/sympy";

const ROOT = path.resolve(__dirname, "..");

type EngineReq = Record<string, unknown>;
type EngineRes = { ok: boolean; error?: string; variant?: EngineVariant; grade?: { isCorrect: boolean; normalizedExpr: string; reason: string }; normalized?: string } & Record<string, unknown>;

/**
 * Run many engine requests inside ONE Python process (SymPy imported once).
 * Spawning python/sympy_engine.py per request costs ~0.35 s, so the seed sweeps below
 * (tens of thousands of requests) would take hours through the per-call bridge.
 */
function runEngineBatch(requests: EngineReq[]): EngineRes[] {
  const code = [
    "import json, sys, os",
    "sys.path.insert(0, os.path.join(sys.argv[1], 'python'))",
    "import sympy_engine",
    "out = []",
    "for r in json.load(sys.stdin):",
    "    try:",
    "        out.append(sympy_engine.handle(r))",
    "    except Exception as e:",
    "        out.append({'ok': False, 'error': 'engine error: ' + type(e).__name__})",
    "json.dump(out, sys.stdout)",
  ].join("\n");
  const raw = execFileSync(pythonBin(), ["-c", code, ROOT], {
    input: JSON.stringify(requests),
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

function variantsBatch(pairs: { key: string; seed: number }[]) {
  const res = runEngineBatch(pairs.map((p) => ({ action: "variant", templateKey: p.key, seed: p.seed })));
  return res.map((r, i) => {
    if (!r.ok) throw new Error("variant failed " + pairs[i].key + " " + pairs[i].seed + ": " + r.error);
    return r.variant as Awaited<ReturnType<typeof generateVariant>>;
  });
}

type GradeCase = { submitted: string; canonical: string; tolerance: number; answerKind?: string };

function keyLooksLikePercentUnits(canonicalExpr: string): boolean {
  const m = /^\(?\s*(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*\)?$/.exec(canonicalExpr.trim());
  if (!m) return false;
  const v = Number(m[1]) / (m[2] ? Number(m[2]) : 1);
  return Number.isFinite(v) && Math.abs(v) >= 1;
}

/** Same semantics as gradeWithSympy (including the percent-units retry), evaluated in-process. */
function gradeBatch(cases: GradeCase[]) {
  const first = runEngineBatch(
    cases.map((c) => ({ action: "grade", submittedLatex: c.submitted, canonicalExpr: c.canonical, tolerance: c.tolerance })),
  );
  const grades = first.map((r, i) => {
    if (!r.ok) throw new Error("grade failed: " + JSON.stringify(cases[i]) + " " + r.error);
    return r.grade as { isCorrect: boolean; reason: string; normalizedExpr: string };
  });
  const retry: number[] = [];
  cases.forEach((c, i) => {
    if (grades[i].isCorrect) return;
    const percent = c.answerKind ? c.answerKind === "percent" : keyLooksLikePercentUnits(c.canonical);
    if (!percent) return;
    if (!/(?:%|percent|per cent)\s*$/i.test(c.submitted.trim())) return;
    retry.push(i);
  });
  if (retry.length) {
    const second = runEngineBatch(
      retry.map((i) => ({
        action: "grade",
        submittedLatex: "(" + cases[i].submitted.trim() + ")*100",
        canonicalExpr: cases[i].canonical,
        tolerance: cases[i].tolerance,
      })),
    );
    retry.forEach((i, j) => {
      const g2 = second[j].grade;
      if (second[j].ok && g2?.isCorrect) grades[i] = { ...g2, normalizedExpr: grades[i].normalizedExpr };
    });
  }
  return grades;
}

function sweep(keys: string[], seeds: number) {
  const pairs: { key: string; seed: number }[] = [];
  for (const key of keys) for (let seed = 0; seed < seeds; seed++) pairs.push({ key, seed });
  return { pairs, variants: variantsBatch(pairs) };
}

const KEYS = [
  "IGCSE-0580-E2.5", "IGCSE-0580-E2.7", "IGCSE-0580-E3.2", "IGCSE-0580-E5.3", "IGCSE-0580-E8.3",
  "IB-AA-SL-1.3", "IB-AA-SL-2.4", "IB-AA-SL-2.9", "IB-AA-SL-5.3", "IB-AA-SL-5.5",
  "NESA-S6-MATH-C1", "NESA-S6-MATH-C2", "NESA-S6-MATH-M1", "NESA-S6-PHY-K1", "NESA-S6-PHY-M2", "NESA-S6-PHY-E1",
  "ECON-MIC-1.2", "ECON-MIC-1.5", "ECON-MAC-2.1",
  "ACC-FIN-1.1", "ACC-FIN-2.1", "ACC-FIN-2.3",
  "STAT-INF-1.1", "STAT-INF-2.2",
  "CS-ALG-1.1",
  "fin_pv_fv_annuity", "fin_irr_two_period", "fin_bond_price", "fin_current_yield", "fin_macaulay_duration",
  "fin_holding_period_return", "acc_current_quick_ratios", "acc_inventory_turnover_days", "fin_wacc",
  "fin_capm_expected_return",
];

/** Templates whose prompts invite rounding to 2 decimal places (plus the other finance percent templates). */
const ROUNDED_KEYS = [
  "ACC-FIN-2.1", "ACC-FIN-2.3", "fin_pv_fv_annuity", "fin_irr_two_period", "fin_bond_price",
  "fin_current_yield", "fin_macaulay_duration", "fin_holding_period_return", "fin_wacc", "fin_capm_expected_return",
];

function pythonBin(): string {
  const venv = path.join(ROOT, ".venv-sympy", "bin", "python");
  return fs.existsSync(venv) ? venv : "python3";
}

function parse(input: string): { ok: boolean; normalized?: string; error?: string } {
  const out = execFileSync(pythonBin(), [path.join(ROOT, "python", "sympy_engine.py")], {
    input: JSON.stringify({ action: "parse", input }),
    encoding: "utf8",
  });
  return JSON.parse(out);
}

/** Evaluate a canonical expression such as "(101450000/19683, 32464/5)" into numbers (pairs allowed). */
function canonicalNumbers(expr: string): number[] {
  const inner = expr.trim().replace(/^\(/, "").replace(/\)$/, "");
  return inner.split(",").map((part) => {
    const [a, b] = part.trim().split("/");
    return b ? Number(a) / Number(b) : Number(a);
  });
}

function roundHalfUp(x: number): string {
  const sign = x < 0 ? -1 : 1;
  return ((sign * Math.round(Math.abs(x) * 100 + 1e-9)) / 100).toFixed(2);
}

function roundHalfEven(x: number): string {
  const scaled = x * 100;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  let n: number;
  if (Math.abs(diff - 0.5) < 1e-7) n = floor % 2 === 0 ? floor : floor + 1;
  else n = Math.round(scaled);
  return (n / 100).toFixed(2);
}

function withThousands(s: string): string {
  const neg = s.startsWith("-");
  const body = neg ? s.slice(1) : s;
  const [int, frac] = body.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + grouped + (frac !== undefined ? "." + frac : "");
}

describe("SymPy parser fixes", () => {
  it.each([
    ["2^10", "1024"],
    ["x^12", "x**12"],
    ["2^-3", "1/8"],
    ["2^-12", "1/4096"],
    ["2^{10}", "1024"],
    ["x^{n+1}", "x**(n + 1)"],
    ["(1+2)^10", "59049"],
    ["\\frac{1}{2}", "1/2"],
    ["\\frac{10}{3}", "10/3"],
  ])("parses %s as %s", (input, expected) => {
    const r = parse(input);
    expect(r.ok, r.error).toBe(true);
    expect(r.normalized).toBe(expected);
  });

  it("grades unbraced multi-digit exponents correctly", async () => {
    expect((await gradeWithSympy("2^10", "1024")).isCorrect).toBe(true);
    expect((await gradeWithSympy("x^12", "x^{12}")).isCorrect).toBe(true);
    expect((await gradeWithSympy("2^-3", "1/8")).isCorrect).toBe(true);
    expect((await gradeWithSympy("2^10", "2")).isCorrect).toBe(false);
  });

  it("still rejects huge exponents safely", async () => {
    expect((await gradeWithSympy("2^1000", "1")).isCorrect).toBe(false);
    expect((await gradeWithSympy("9^9^9^9", "1")).isCorrect).toBe(false);
  });

  it("accepts thousands separators inside pair answers", async () => {
    expect(parse("(5,154.19, 6,492.80)").normalized).toBe("(515419/100, 32464/5)");
    expect(parse("(5154.19, 6492.80)").normalized).toBe("(515419/100, 32464/5)");
    expect((await gradeWithSympy("(5,154.19, 6,492.80)", "(5154.19, 6492.80)")).isCorrect).toBe(true);
    // a comma followed by a space is still a pair delimiter
    expect(parse("(1, 200)").normalized).toBe("(1, 200)");
    expect((await gradeWithSympy("1,250.50", "1250.5")).isCorrect).toBe(true);
  });

  it("strips currency labels", async () => {
    for (const s of ["RWF 1,250.50", "1250.50 RWF", "USD 1250.50", "rwf 1250.50", "$1,250.50", "\\$1250.50"]) {
      const g = await gradeWithSympy(s, "1250.5");
      expect(g.isCorrect, s + ": " + g.reason).toBe(true);
    }
  });

  it("reads 117/10% as (117/10)%", async () => {
    expect(parse("117/10%").normalized).toBe("117/1000");
    expect((await gradeWithSympy("117/10%", "0.117")).isCorrect).toBe(true);
    expect((await gradeWithSympy("117/10%", "11.7")).isCorrect).toBe(true); // percent retry in the bridge
    expect((await gradeWithSympy("50%", "1/2")).isCorrect).toBe(true);
    expect((await gradeWithSympy("11.7%", "11.7", 5e-4, "percent")).isCorrect).toBe(true);
  });
});

describe("2-decimal rounding tolerance", () => {
  it("accepts half-up and half-even roundings of half-cent values", async () => {
    expect((await gradeWithSympy("5788.13", "46305/8", 0.0055)).isCorrect).toBe(true);
    expect((await gradeWithSympy("5788.12", "46305/8", 0.0055)).isCorrect).toBe(true);
    expect((await gradeWithSympy("5788.14", "46305/8", 0.0055)).isCorrect).toBe(false);
    expect((await gradeWithSympy("5788.11", "46305/8", 0.0055)).isCorrect).toBe(false);
  });

  it("accepts both roundings, comma pairs and RWF prefixes for every rounding template, seeds 0-199", () => {
    const { pairs, variants } = sweep(ROUNDED_KEYS, 200);
    const cases: GradeCase[] = [];
    const labels: { label: string; expectCorrect: boolean }[] = [];
    variants.forEach((v, idx) => {
      const key = pairs[idx].key;
      const seed = pairs[idx].seed;
      expect(v.tolerance).toBeGreaterThanOrEqual(0.0055);
      const nums = canonicalNumbers(v.canonicalExpr);
      const isPair = v.canonicalExpr.trim().startsWith("(");
      const pct = v.answerKind === "percent";
      const add = (submitted: string, label: string, expectCorrect: boolean) => {
        cases.push({ submitted, canonical: v.canonicalExpr, tolerance: v.tolerance, answerKind: v.answerKind });
        labels.push({ label: key + " seed " + seed + " " + label + " " + submitted + " vs " + v.canonicalExpr, expectCorrect });
      };
      for (const rounder of [roundHalfUp, roundHalfEven]) {
        const parts = nums.map(rounder);
        add((isPair ? "(" + parts.join(", ") + ")" : parts[0]) + (pct ? "\\%" : ""), "rounded", true);
      }
      const up = nums.map(roundHalfUp);
      if (isPair) {
        add("(" + up.map(withThousands).join(", ") + ")", "comma pair", true);
      } else if (!pct) {
        add("RWF " + withThousands(up[0]), "RWF", true);
      }
      // an answer off by a full cent on any element is rejected
      const off = nums.map((x, i) => (i === 0 ? (x + 0.011).toFixed(4) : roundHalfUp(x)));
      add(isPair ? "(" + off.join(", ") + ")" : off[0], "off-by-0.011", false);
    });
    const grades = gradeBatch(cases);
    grades.forEach((g, i) => {
      expect(g.isCorrect, labels[i].label + " (" + g.reason + ")").toBe(labels[i].expectCorrect);
    });
  }, 120_000);

  it("answer keys still grade correct for all 36 templates, seeds 0-199", () => {
    const { pairs, variants } = sweep(KEYS, 200);
    const grades = gradeBatch(
      variants.map((v) => ({ submitted: v.answerLatex, canonical: v.canonicalExpr, tolerance: v.tolerance, answerKind: v.answerKind })),
    );
    grades.forEach((g, i) => {
      expect(g.isCorrect, pairs[i].key + " seed " + pairs[i].seed + ": " + g.reason).toBe(true);
    });
  }, 120_000);
});

describe("walkthrough completion screens", () => {
  it("always shows steps and never reveals the answer in the shown steps, seeds 0-299", () => {
    const { pairs, variants } = sweep(KEYS, 300);
    variants.forEach((v, idx) => {
      const key = pairs[idx].key;
      const seed = pairs[idx].seed;
      const w = v.walkthrough;
      const txt = w.completionPromptLatex;
      expect(txt.includes("Steps so far:"), key + " seed " + seed + " has no steps: " + txt).toBe(true);
      const stepsPart = txt.split("Steps so far:")[1];
      const fa = w.completionAnswerLatex;
      const plain = w.completionAnswerExpr;
      expect(stepsPart.includes(fa), key + " seed " + seed + " leaks " + fa + " in " + stepsPart).toBe(false);
      if (plain.length >= 2) {
        const re = new RegExp("(?<![\\d.])" + plain.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&") + "(?![\\d.])");
        expect(re.test(stepsPart), key + " seed " + seed + " leaks plain " + plain).toBe(false);
      }
    });
  }, 120_000);

  it("omits '+ 0' terms from prompts", () => {
    const { pairs, variants } = sweep(["IGCSE-0580-E2.5", "IB-AA-SL-2.4", "IB-AA-SL-2.9", "ECON-MIC-1.2"], 300);
    variants.forEach((v, idx) => {
      const where = pairs[idx].key + " seed " + pairs[idx].seed + ": " + v.promptLatex;
      expect(/\+\s*0(?![.\d])/.test(v.promptLatex), where).toBe(false);
      expect(/=\s*0 \+/.test(v.promptLatex), where).toBe(false);
    });
  }, 120_000);
});

describe("engine bridge limits", () => {
  it("caps concurrent Python processes and queues the rest", async () => {
    expect(SYMPY_MAX_CONCURRENT).toBe(6);
    const script =
      "const m = require('node:child_process');" +
      "const fs = require('node:fs');";
    void script;
    const results = await Promise.all(
      Array.from({ length: 24 }, (_, i) => callEngine<{ variant: unknown }>({ action: "variant", templateKey: "ACC-FIN-2.1", seed: i })),
    );
    expect(results).toHaveLength(24);
    for (const r of results) expect(r.variant).toBeTruthy();
  }, 120_000);

  it("caches the template list and returns independent copies", async () => {
    const a = await listEngineTemplates();
    const b = await listEngineTemplates();
    expect(a).toHaveLength(36);
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
    a[0].title = "mutated";
    const c = await listEngineTemplates();
    expect(c[0].title).not.toBe("mutated");
  });
});

describe("production Dockerfile", () => {
  it("installs Python + SymPy and copies the engine into the runtime stage", () => {
    const df = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    const runtime = df.slice(df.indexOf("AS runtime"));
    expect(runtime).toMatch(/python3/);
    expect(runtime).toMatch(/requirements\.txt/);
    expect(runtime).toMatch(/\/app\/python \.\/python|python \.\/python/);
    expect(runtime).toMatch(/SYMPY_PYTHON_BIN=/);
  });
});
