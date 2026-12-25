import { describe, expect, it } from "vitest";
import { isKnownModel, modelMenu, modelSpec, shellsFor, type MoleculeSpec, type Vec3 } from "../src/lib/models3d/catalog";
import { compileFormula, FormulaError } from "../src/lib/models3d/formula";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v: Vec3) => Math.hypot(...v);
const angle = (a: Vec3, o: Vec3, b: Vec3) => {
  const u = sub(a, o), v = sub(b, o);
  return (Math.acos((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v))) * 180) / Math.PI;
};
const mol = (k: string) => modelSpec(`molecule:${k}`) as MoleculeSpec;

describe("atoms", () => {
  it("fills electron shells 2, 8, 8, 2 up to calcium", () => {
    expect(shellsFor(1)).toEqual([1]);
    expect(shellsFor(6)).toEqual([2, 4]);
    expect(shellsFor(11)).toEqual([2, 8, 1]);
    expect(shellsFor(18)).toEqual([2, 8, 8]);
    expect(shellsFor(20)).toEqual([2, 8, 8, 2]);
  });
  it("knows protons and neutrons of the usual isotope", () => {
    expect(modelSpec("atom:C")).toMatchObject({ protons: 6, neutrons: 6, shells: [2, 4], title: "Carbon atom" });
    expect(modelSpec("atom:cl")).toMatchObject({ protons: 17, neutrons: 18 });
    expect(modelSpec("atom:Fe")).toBeNull(); // beyond calcium: not in the library
  });
});

describe("molecules from standard geometry", () => {
  it("water is bent at 104.5° with 0.958 Å bonds", () => {
    const w = mol("water");
    expect(len(sub(w.atoms[1].pos, w.atoms[0].pos))).toBeCloseTo(0.958, 3);
    expect(angle(w.atoms[1].pos, w.atoms[0].pos, w.atoms[2].pos)).toBeCloseTo(104.5, 1);
  });
  it("methane is tetrahedral at 109.5°", () => {
    const m = mol("methane");
    for (let i = 1; i <= 4; i++) expect(len(sub(m.atoms[i].pos, m.atoms[0].pos))).toBeCloseTo(1.087, 3);
    expect(angle(m.atoms[1].pos, m.atoms[0].pos, m.atoms[2].pos)).toBeCloseTo(109.47, 1);
  });
  it("ammonia is a pyramid at 106.7°", () => {
    const a = mol("ammonia");
    expect(angle(a.atoms[1].pos, a.atoms[0].pos, a.atoms[2].pos)).toBeCloseTo(106.7, 1);
    expect(angle(a.atoms[2].pos, a.atoms[0].pos, a.atoms[3].pos)).toBeCloseTo(106.7, 1);
  });
  it("carbon dioxide is linear with double bonds", () => {
    const c = mol("carbon-dioxide");
    expect(angle(c.atoms[1].pos, c.atoms[0].pos, c.atoms[2].pos)).toBeCloseTo(180, 3);
    expect(c.bonds.every((b) => b[2] === 2)).toBe(true);
  });
  it("sodium chloride is a 3×3×3 lattice that alternates ions", () => {
    const n = mol("sodium-chloride");
    expect(n.atoms).toHaveLength(27);
    for (const [i, j] of n.bonds) expect(n.atoms[i].el).not.toBe(n.atoms[j].el);
  });
});

describe("3D graph formulas", () => {
  it("evaluates maths safely", () => {
    expect(compileFormula("x^2 - y^2")(3, 2)).toBe(5);
    expect(compileFormula("sin(x)*cos(y)")(Math.PI / 2, 0)).toBeCloseTo(1);
    expect(compileFormula("2x + 3y")(1, 1)).toBe(5);
    expect(compileFormula("exp(-(x^2+y^2))")(0, 0)).toBe(1);
    expect(compileFormula("-x^2")(3, 0)).toBe(-9);
    expect(compileFormula("2^3^2")(0, 0)).toBe(512);
    expect(compileFormula("sqrt(x*x+y*y)")(3, 4)).toBe(5);
  });
  it("refuses anything that is not maths", () => {
    for (const bad of ["alert(1)", "x;y", "constructor", "x+", "(x", "process.exit()", "x".repeat(81)]) expect(() => compileFormula(bad)).toThrow(FormulaError);
  });
});

describe("library", () => {
  it("knows the teaching models and rejects made-up names", () => {
    for (const k of ["cell", "plant-cell", "mitochondrion", "dna", "atom:Na", "molecule:water", "graph:x*y"]) expect(isKnownModel(k)).toBe(true);
    for (const k of ["", "heart", "molecule:caffeine", "graph:hack()", "atom:Xx"]) expect(isKnownModel(k)).toBe(false);
    expect(modelSpec("cell")?.parts.map((p) => p.name)).toContain("Nucleus");
  });
  it("lists every kind of model for the prompt", () => {
    const m = modelMenu();
    expect(m).toContain("atom:<symbol>");
    expect(m).toContain("water");
    expect(m).toContain("graph:");
    expect(m).toContain('"dna"');
  });
});
