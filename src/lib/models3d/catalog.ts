/**
 * Algojua's own library of 3D teaching models. The AI may only name models from here (the board shows anything
 * else as a plain note), so what students turn around is built from checked data, not made up:
 *  - atom:<symbol> for hydrogen to calcium: protons, the usual isotope's neutrons and electron shells (2, 8, 8, 2)
 *  - molecule:<name>: atoms placed from standard bond lengths (ångström) and bond angles
 *  - graph:<formula>: the surface z = f(x, y) from the safe formula parser
 *  - cell, plant-cell, mitochondrion, dna: simplified, labelled teaching models
 * No three.js here, so this file can be used on the server and tested in node.
 */
import { compileFormula } from "./formula";

export type Vec3 = [number, number, number];
export type Part = { name: string; text: string };

export type AtomSpec = { kind: "atom"; key: string; title: string; symbol: string; protons: number; neutrons: number; shells: number[]; parts: Part[] };
export type MoleculeSpec = { kind: "molecule"; key: string; title: string; formula: string; atoms: { el: string; pos: Vec3 }[]; bonds: [number, number, number][]; parts: Part[] };
export type SurfaceSpec = { kind: "surface"; key: string; title: string; formula: string; fn: (x: number, y: number) => number; range: number; parts: Part[] };
export type TeachingSpec = { kind: "cell" | "plant-cell" | "mitochondrion" | "dna"; key: string; title: string; parts: Part[] };
export type ModelSpec = AtomSpec | MoleculeSpec | SurfaceSpec | TeachingSpec;

// Symbol, name, mass number of the most common isotope.
const ELEMENTS: [string, string, number][] = [
  ["H", "Hydrogen", 1], ["He", "Helium", 4], ["Li", "Lithium", 7], ["Be", "Beryllium", 9], ["B", "Boron", 11],
  ["C", "Carbon", 12], ["N", "Nitrogen", 14], ["O", "Oxygen", 16], ["F", "Fluorine", 19], ["Ne", "Neon", 20],
  ["Na", "Sodium", 23], ["Mg", "Magnesium", 24], ["Al", "Aluminium", 27], ["Si", "Silicon", 28], ["P", "Phosphorus", 31],
  ["S", "Sulfur", 32], ["Cl", "Chlorine", 35], ["Ar", "Argon", 40], ["K", "Potassium", 39], ["Ca", "Calcium", 40],
];

/** Electron shells for Z = 1..20 (the 2, 8, 8, 2 rule taught at secondary level holds exactly for these). */
export function shellsFor(z: number): number[] {
  const caps = [2, 8, 8, 2];
  const out: number[] = [];
  let left = z;
  for (const cap of caps) {
    if (left <= 0) break;
    const n = Math.min(cap, left);
    out.push(n);
    left -= n;
  }
  return out;
}

function atom(symbol: string): AtomSpec | null {
  const z = ELEMENTS.findIndex(([s]) => s.toLowerCase() === symbol.toLowerCase()) + 1;
  if (!z) return null;
  const [sym, name, mass] = ELEMENTS[z - 1];
  const shells = shellsFor(z);
  return {
    kind: "atom",
    key: `atom:${sym}`,
    title: `${name} atom`,
    symbol: sym,
    protons: z,
    neutrons: mass - z,
    shells,
    parts: [
      { name: "Nucleus", text: `${z} proton${z > 1 ? "s" : ""} and ${mass - z} neutron${mass - z === 1 ? "" : "s"}` },
      ...shells.map((n, i) => ({ name: `Shell ${i + 1}`, text: `${n} electron${n > 1 ? "s" : ""}` })),
    ],
  };
}

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Two atoms around a centre atom at `length` with the angle between them (bent molecules such as water). */
function bent(length: number, angle: number): [Vec3, Vec3] {
  const h = rad(angle / 2);
  return [
    [length * Math.sin(h), -length * Math.cos(h), 0],
    [-length * Math.sin(h), -length * Math.cos(h), 0],
  ];
}
/** Three atoms in a pyramid around the centre with the given angle between bonds (ammonia). */
function pyramid(length: number, angle: number): Vec3[] {
  const cosT = Math.sqrt((Math.cos(rad(angle)) + 0.5) / 1.5); // from cos(a) = 1.5cos²θ − 0.5
  const t = Math.acos(cosT);
  return [0, 120, 240].map((phi) => [length * Math.sin(t) * Math.cos(rad(phi)), -length * Math.cos(t), length * Math.sin(t) * Math.sin(rad(phi))] as Vec3);
}
function tetrahedron(length: number): Vec3[] {
  const k = length / Math.sqrt(3);
  return [[k, k, k], [k, -k, -k], [-k, k, -k], [-k, -k, k]];
}

type MolDef = { title: string; formula: string; atoms: { el: string; pos: Vec3 }[]; bonds: [number, number, number][]; notes: Part[] };
function molecules(): Record<string, MolDef> {
  const [h1, h2] = bent(0.958, 104.5);
  const nh = pyramid(1.012, 106.7);
  const ch = tetrahedron(1.087);
  const lattice: { el: string; pos: Vec3 }[] = [];
  const bonds: [number, number, number][] = [];
  const a = 2.82; // Na–Cl distance in the crystal
  const idx = (x: number, y: number, z: number) => x * 9 + y * 3 + z;
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) lattice.push({ el: (x + y + z) % 2 ? "Cl" : "Na", pos: [(x - 1) * a, (y - 1) * a, (z - 1) * a] });
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) {
    if (x < 2) bonds.push([idx(x, y, z), idx(x + 1, y, z), 0]);
    if (y < 2) bonds.push([idx(x, y, z), idx(x, y + 1, z), 0]);
    if (z < 2) bonds.push([idx(x, y, z), idx(x, y, z + 1), 0]);
  }
  return {
    water: { title: "Water molecule", formula: "H₂O", atoms: [{ el: "O", pos: [0, 0, 0] }, { el: "H", pos: h1 }, { el: "H", pos: h2 }], bonds: [[0, 1, 1], [0, 2, 1]], notes: [{ name: "Shape", text: "Bent, 104.5° between the bonds" }, { name: "Bonds", text: "Two single O–H covalent bonds, 0.96 Å long" }] },
    "carbon-dioxide": { title: "Carbon dioxide molecule", formula: "CO₂", atoms: [{ el: "C", pos: [0, 0, 0] }, { el: "O", pos: [1.16, 0, 0] }, { el: "O", pos: [-1.16, 0, 0] }], bonds: [[0, 1, 2], [0, 2, 2]], notes: [{ name: "Shape", text: "Linear, 180°" }, { name: "Bonds", text: "Two C=O double bonds, 1.16 Å long" }] },
    oxygen: { title: "Oxygen molecule", formula: "O₂", atoms: [{ el: "O", pos: [0.605, 0, 0] }, { el: "O", pos: [-0.605, 0, 0] }], bonds: [[0, 1, 2]], notes: [{ name: "Bond", text: "One O=O double bond, 1.21 Å long" }] },
    nitrogen: { title: "Nitrogen molecule", formula: "N₂", atoms: [{ el: "N", pos: [0.55, 0, 0] }, { el: "N", pos: [-0.55, 0, 0] }], bonds: [[0, 1, 3]], notes: [{ name: "Bond", text: "One N≡N triple bond, 1.10 Å long" }] },
    hydrogen: { title: "Hydrogen molecule", formula: "H₂", atoms: [{ el: "H", pos: [0.37, 0, 0] }, { el: "H", pos: [-0.37, 0, 0] }], bonds: [[0, 1, 1]], notes: [{ name: "Bond", text: "One H–H single bond, 0.74 Å long" }] },
    "hydrogen-chloride": { title: "Hydrogen chloride molecule", formula: "HCl", atoms: [{ el: "Cl", pos: [-0.2, 0, 0] }, { el: "H", pos: [1.074, 0, 0] }], bonds: [[0, 1, 1]], notes: [{ name: "Bond", text: "One polar H–Cl bond, 1.27 Å long" }] },
    methane: { title: "Methane molecule", formula: "CH₄", atoms: [{ el: "C", pos: [0, 0, 0] }, ...ch.map((pos) => ({ el: "H", pos }))], bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]], notes: [{ name: "Shape", text: "Tetrahedral, 109.5° between the bonds" }, { name: "Bonds", text: "Four C–H single bonds, 1.09 Å long" }] },
    ammonia: { title: "Ammonia molecule", formula: "NH₃", atoms: [{ el: "N", pos: [0, 0, 0] }, ...nh.map((pos) => ({ el: "H", pos }))], bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1]], notes: [{ name: "Shape", text: "Trigonal pyramid, 106.7° between the bonds" }, { name: "Lone pair", text: "Nitrogen keeps one lone pair of electrons on top" }] },
    "sodium-chloride": { title: "Sodium chloride crystal", formula: "NaCl", atoms: lattice, bonds, notes: [{ name: "Structure", text: "Giant ionic lattice: each ion is surrounded by 6 ions of the other kind" }, { name: "Spacing", text: "2.82 Å between neighbouring Na⁺ and Cl⁻ ions" }] },
  };
}
const MOLECULES = molecules();
export const ELEMENT_NAMES: Record<string, string> = Object.fromEntries(ELEMENTS.map(([s, n]) => [s, n]));

const TEACHING: Record<string, TeachingSpec> = {
  cell: { kind: "cell", key: "cell", title: "Animal cell (simplified)", parts: [
    { name: "Cell membrane", text: "Controls what enters and leaves the cell" },
    { name: "Nucleus", text: "Holds the DNA and controls the cell" },
    { name: "Mitochondria", text: "Release energy from glucose in respiration" },
    { name: "Ribosomes", text: "Make proteins" },
    { name: "Endoplasmic reticulum", text: "Folds and carries proteins" },
    { name: "Cytoplasm", text: "Jelly where most reactions happen" },
  ] },
  "plant-cell": { kind: "plant-cell", key: "plant-cell", title: "Plant cell (simplified)", parts: [
    { name: "Cell wall", text: "Cellulose layer that supports the cell" },
    { name: "Cell membrane", text: "Controls what enters and leaves" },
    { name: "Vacuole", text: "Stores cell sap and keeps the cell firm" },
    { name: "Chloroplasts", text: "Carry out photosynthesis" },
    { name: "Nucleus", text: "Holds the DNA" },
    { name: "Mitochondria", text: "Release energy in respiration" },
  ] },
  mitochondrion: { kind: "mitochondrion", key: "mitochondrion", title: "Mitochondrion (simplified)", parts: [
    { name: "Outer membrane", text: "Smooth outer boundary" },
    { name: "Inner membrane", text: "Folded into cristae" },
    { name: "Cristae", text: "Folds that give a large surface for making ATP" },
    { name: "Matrix", text: "Fluid inside where the Krebs cycle happens" },
  ] },
  dna: { kind: "dna", key: "dna", title: "DNA double helix (simplified)", parts: [
    { name: "Sugar-phosphate backbone", text: "The two outer strands" },
    { name: "Base pairs", text: "A pairs with T, C pairs with G" },
    { name: "Double helix", text: "Two strands twisted, about 10 base pairs per turn" },
  ] },
};

/** Model names the AI may use, for the lesson prompt. */
export function modelMenu(): string {
  return [
    `"atom:<symbol>" for ${ELEMENTS.map(([s]) => s).join(", ")}`,
    `"molecule:<name>" for ${Object.keys(MOLECULES).join(", ")}`,
    `"graph:<formula in x and y>" for a 3D surface z = f(x, y), e.g. "graph:sin(x)*cos(y)" or "graph:x^2-y^2"`,
    `${Object.keys(TEACHING).map((k) => `"${k}"`).join(", ")} (simplified labelled models)`,
  ].join("; ");
}

/** The model for a library name, or null when Algojua has no such model. */
export function modelSpec(key: string): ModelSpec | null {
  const k = (key ?? "").trim();
  if (!k || k.length > 100) return null;
  const [kind, ...rest] = k.split(":");
  const arg = rest.join(":").trim();
  switch (kind.toLowerCase()) {
    case "atom":
      return atom(arg);
    case "molecule": {
      const name = arg.toLowerCase().replace(/\s+/g, "-");
      const m = MOLECULES[name];
      if (!m) return null;
      const counts = m.atoms.reduce<Record<string, number>>((acc, x) => ((acc[x.el] = (acc[x.el] ?? 0) + 1), acc), {});
      const atomsPart: Part = { name: "Atoms", text: Object.entries(counts).map(([el, n]) => `${n} ${ELEMENT_NAMES[el] ?? el}`).join(", ") };
      return { kind: "molecule", key: `molecule:${name}`, title: m.title, formula: m.formula, atoms: m.atoms, bonds: m.bonds, parts: [atomsPart, ...m.notes] };
    }
    case "graph": {
      try {
        const fn = compileFormula(arg);
        // Must give finite values somewhere in the plotted range.
        let finite = 0;
        for (let x = -3; x <= 3; x += 0.5) for (let y = -3; y <= 3; y += 0.5) if (Number.isFinite(fn(x, y))) finite++;
        if (!finite) return null;
        return { kind: "surface", key: `graph:${arg}`, title: `z = ${arg}`, formula: arg, fn, range: 3, parts: [{ name: "Surface", text: `z = ${arg} for x and y from −3 to 3` }, { name: "Axes", text: "x and y across the floor, z upwards" }] };
      } catch {
        return null;
      }
    }
    default:
      return TEACHING[k.toLowerCase()] ?? null;
  }
}

export function isKnownModel(key: string): boolean {
  return modelSpec(key) !== null;
}
