/**
 * Builds and runs a three.js scene for a model from the library (catalog.ts). Loaded with import() only when a
 * lesson shows a 3D model, so lessons without one never download three.js.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { AtomSpec, ModelSpec, MoleculeSpec, SurfaceSpec, Vec3 } from "./catalog";

export type Label = { name: string; pos: THREE.Vector3 };
export type ModelView = {
  /** Screen positions of the labels (pixels in the canvas), refreshed every frame. */
  onFrame(cb: (labels: { name: string; x: number; y: number; behind: boolean }[]) => void): void;
  rotateBy(dx: number, dy: number): void;
  zoomBy(f: number): void;
  reset(): void;
  setRunning(on: boolean): void;
  dispose(): void;
};

const C = { ink: 0x102b2b, lime: 0xd5f07b, mint: 0xa5e2be, sun: 0xf2a65a, coral: 0xe06a4e, sky: 0x9cc9e6, moss: 0x4f784f, sage: 0xe5eddf, cream: 0xf6f5ed, line: 0xd8dfd5 };
// Atom colours close to the usual CPK scheme, so they match textbooks.
const CPK: Record<string, number> = { H: 0xf4f4f0, C: 0x3a3f3e, N: 0x3f6fd8, O: 0xe0453a, Cl: 0x4fbf4a, Na: 0x8f5fd0, S: 0xe8c840, P: 0xf08a30 };
const RADIUS: Record<string, number> = { H: 0.25, C: 0.38, N: 0.36, O: 0.35, Cl: 0.5, Na: 0.55 };

const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...extra });

function cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r, r, dir.length(), 14);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return mesh;
}

function buildMolecule(spec: MoleculeSpec, root: THREE.Group, labels: Label[]) {
  const pts = spec.atoms.map((a) => new THREE.Vector3(...(a.pos as Vec3)));
  const lattice = spec.bonds.some((b) => b[2] === 0);
  const seen = new Set<string>();
  spec.atoms.forEach((a, i) => {
    // In the crystal the ions are drawn to their ionic sizes (Cl⁻ is much bigger than Na⁺).
    const r = lattice ? (a.el === "Cl" ? 0.72 : 0.42) : (RADIUS[a.el] ?? 0.4);
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 24), mat(CPK[a.el] ?? C.moss, { roughness: 0.35 }));
    m.position.copy(pts[i]);
    root.add(m);
    if (!seen.has(a.el)) {
      seen.add(a.el);
      labels.push({ name: lattice ? (a.el === "Na" ? "Na⁺ ion" : "Cl⁻ ion") : a.el, pos: pts[i].clone().add(new THREE.Vector3(0, r + 0.18, 0)) });
    }
  });
  const bondMat = mat(0xb9c4bd, { roughness: 0.4 });
  for (const [i, j, order] of spec.bonds) {
    const a = pts[i], b = pts[j];
    if (order <= 1) {
      root.add(cylinderBetween(a, b, order === 0 ? 0.05 : 0.09, bondMat));
      continue;
    }
    // Double and triple bonds: parallel sticks, offset sideways.
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const side = new THREE.Vector3(0, 0, 1).cross(dir).normalize().multiplyScalar(0.13);
    if (side.lengthSq() < 1e-6) side.set(0.13, 0, 0);
    const offsets = order === 2 ? [-0.5, 0.5] : [-1, 0, 1];
    for (const o of offsets) root.add(cylinderBetween(a.clone().addScaledVector(side, o), b.clone().addScaledVector(side, o), 0.065, bondMat));
  }
  return lattice ? 12 : 4.2;
}

function buildAtom(spec: AtomSpec, root: THREE.Group, labels: Label[], spinners: THREE.Object3D[]) {
  const nucleus = new THREE.Group();
  const total = spec.protons + spec.neutrons;
  const r = 0.16;
  // Spread the protons evenly among the neutrons.
  const isProton = (i: number) => Math.floor(((i + 1) * spec.protons) / total) > Math.floor((i * spec.protons) / total);
  // Pack nucleons on a small Fibonacci ball.
  for (let i = 0; i < total; i++) {
    const t = total === 1 ? 0 : i / (total - 1);
    const rr = 0.09 * Math.cbrt(total) * Math.sqrt(t + 0.15);
    const phi = Math.acos(1 - 2 * t);
    const th = Math.PI * (1 + Math.sqrt(5)) * i;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat(isProton(i) ? C.coral : 0xbfc8c3, { roughness: 0.35 }));
    m.position.set(rr * Math.sin(phi) * Math.cos(th) * 3, rr * Math.cos(phi) * 3, rr * Math.sin(phi) * Math.sin(th) * 3);
    nucleus.add(m);
  }
  root.add(nucleus);
  labels.push({ name: `Nucleus: ${spec.protons}p, ${spec.neutrons}n`, pos: new THREE.Vector3(0, 0.75, 0) });
  spec.shells.forEach((n, s) => {
    const radius = 1.25 + s * 0.85;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.012, 8, 128), new THREE.MeshBasicMaterial({ color: C.moss, transparent: true, opacity: 0.55 }));
    ring.rotation.x = Math.PI / 2;
    root.add(ring);
    const orbit = new THREE.Group();
    for (let e = 0; e < n; e++) {
      const a = (e / n) * Math.PI * 2;
      const el = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), mat(C.sky, { emissive: 0x2f6f99, emissiveIntensity: 0.35 }));
      el.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      orbit.add(el);
    }
    orbit.userData.speed = 0.5 / (s + 1);
    spinners.push(orbit);
    root.add(orbit);
    labels.push({ name: `Shell ${s + 1}: ${n} e⁻`, pos: new THREE.Vector3(radius * 0.72, 0.12, radius * 0.72) });
  });
  root.rotation.x = 0.5;
  return 3.2 + spec.shells.length * 1.6;
}

function buildSurface(spec: SurfaceSpec, root: THREE.Group, labels: Label[]) {
  const R = spec.range;
  const n = 60;
  const g = new THREE.PlaneGeometry(2 * R, 2 * R, n, n);
  const pos = g.attributes.position as THREE.BufferAttribute;
  let lo = Infinity;
  let hi = -Infinity;
  const zs: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    let z = spec.fn(pos.getX(i), pos.getY(i));
    if (!Number.isFinite(z)) z = 0;
    z = Math.max(-R * 2, Math.min(R * 2, z));
    zs.push(z);
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  const span = hi - lo || 1;
  const scale = span > 2 * R ? (2 * R) / span : 1;
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Color(C.moss), b = new THREE.Color(C.lime), c = new THREE.Color(C.sun), tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, zs[i] * scale);
    const t = (zs[i] - lo) / span;
    tmp.copy(t < 0.5 ? a : b).lerp(t < 0.5 ? b : c, t < 0.5 ? t * 2 : (t - 0.5) * 2);
    colors.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const surf = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6 }));
  const wire = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: C.ink, wireframe: true, transparent: true, opacity: 0.08 }));
  const holder = new THREE.Group();
  holder.add(surf, wire);
  holder.rotation.x = -Math.PI / 2; // plane's z becomes up
  root.add(holder);
  // Axes
  const axisMat = new THREE.LineBasicMaterial({ color: C.ink });
  const axis = (to: Vec3, name: string) => {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(...to)]);
    root.add(new THREE.Line(geo, axisMat));
    labels.push({ name, pos: new THREE.Vector3(...to).multiplyScalar(1.08) });
  };
  axis([R + 0.6, 0, 0], "x");
  axis([0, 0, -(R + 0.6)], "y");
  axis([0, R + 0.6, 0], "z");
  return R * 4.2;
}

function capsule(len: number, r: number, m: THREE.Material) {
  return new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 8, 20), m);
}

function buildMitochondrion(root: THREE.Group, labels: Label[]) {
  const outer = capsule(2.4, 0.95, mat(C.sun, { transparent: true, opacity: 0.32, depthWrite: false }));
  outer.rotation.z = Math.PI / 2;
  root.add(outer);
  const inner = capsule(2.2, 0.82, mat(0xf7c48f, { transparent: true, opacity: 0.35, depthWrite: false, side: THREE.BackSide }));
  inner.rotation.z = Math.PI / 2;
  root.add(inner);
  // Cristae: folded shelves of the inner membrane.
  for (let i = 0; i < 9; i++) {
    const x = -1.6 + i * 0.4;
    const h = 0.95 - Math.abs(x) * 0.12;
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.09, h, 1.1 - Math.abs(x) * 0.14), mat(0xe08a3c));
    shelf.position.set(x, i % 2 ? 0.32 : -0.32, 0);
    root.add(shelf);
  }
  labels.push({ name: "Outer membrane", pos: new THREE.Vector3(0, 1.05, 0) });
  labels.push({ name: "Cristae", pos: new THREE.Vector3(-0.8, 0.4, 0.5) });
  labels.push({ name: "Inner membrane", pos: new THREE.Vector3(1.6, -0.7, 0) });
  labels.push({ name: "Matrix", pos: new THREE.Vector3(0.6, 0, 0.35) });
  return 5;
}

function buildDna(root: THREE.Group, labels: Label[]) {
  const pairs = 22;
  const rise = 0.34;
  const radius = 1;
  const strandA = mat(C.sun), strandB = mat(C.sky);
  // A–T (coral–lime) and C–G (mint–lilac) pairs, alternating which strand holds which base.
  const pairColors: [number, number][] = [[C.coral, C.lime], [C.lime, C.coral], [C.mint, 0xc9a0dc], [0xc9a0dc, C.mint]];
  for (let i = 0; i < pairs; i++) {
    const a = (i / 10) * Math.PI * 2; // ~10 base pairs per turn
    const y = (i - pairs / 2) * rise;
    const p1 = new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius);
    const p2 = new THREE.Vector3(Math.cos(a + Math.PI * 0.8) * radius, y, Math.sin(a + Math.PI * 0.8) * radius);
    const s1 = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), strandA);
    s1.position.copy(p1);
    const s2 = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), strandB);
    s2.position.copy(p2);
    root.add(s1, s2);
    const mid = p1.clone().lerp(p2, 0.5);
    const [c1, c2] = pairColors[i % 4];
    root.add(cylinderBetween(p1, mid, 0.06, mat(c1)));
    root.add(cylinderBetween(mid, p2, 0.06, mat(c2)));
  }
  labels.push({ name: "Sugar-phosphate backbone", pos: new THREE.Vector3(1.15, 2.6, 0) });
  labels.push({ name: "Base pairs (A–T, C–G)", pos: new THREE.Vector3(0, 0, 0) });
  return 11;
}

function scatter(n: number, within: number, avoid: number, seed: number) {
  // Deterministic pseudo-random points (same picture every time).
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: THREE.Vector3[] = [];
  while (out.length < n) {
    const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).multiplyScalar(within);
    if (v.length() < within && v.length() > avoid) out.push(v);
  }
  return out;
}

function buildCell(plant: boolean, root: THREE.Group, labels: Label[]) {
  if (plant) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.2, 3.2), mat(C.lime, { transparent: true, opacity: 0.16, depthWrite: false }));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(wall.geometry), new THREE.LineBasicMaterial({ color: C.moss }));
    root.add(wall, edges);
    const vac = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat(C.sky, { transparent: true, opacity: 0.5, depthWrite: false }));
    vac.scale.set(1.35, 1, 1);
    root.add(vac);
    labels.push({ name: "Cell wall", pos: new THREE.Vector3(2.2, 1.6, 1.6) });
    labels.push({ name: "Vacuole", pos: new THREE.Vector3(0, 0.3, 0) });
    scatter(9, 1.35, 1.05, 7).forEach((p) => {
      const c = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), mat(0x3f9b4a));
      c.scale.set(1.6, 0.8, 0.8);
      c.position.set(p.x * 1.4, p.y, p.z);
      root.add(c);
    });
    labels.push({ name: "Chloroplasts", pos: new THREE.Vector3(1.6, -1, 0.9) });
  } else {
    const membrane = new THREE.Mesh(new THREE.SphereGeometry(2, 48, 32), mat(C.mint, { transparent: true, opacity: 0.22, depthWrite: false }));
    root.add(membrane);
    labels.push({ name: "Cell membrane", pos: new THREE.Vector3(1.3, 1.45, 0.4) });
    labels.push({ name: "Cytoplasm", pos: new THREE.Vector3(-1.2, -0.9, 0.6) });
    // Endoplasmic reticulum: folded ribbons around the nucleus.
    for (let i = 0; i < 4; i++) {
      const er = new THREE.Mesh(new THREE.TorusGeometry(0.85 + i * 0.12, 0.035, 8, 64, Math.PI * 1.1), mat(0xc9a0dc));
      er.rotation.set(0.4 + i * 0.25, 0.2, i * 0.5);
      root.add(er);
    }
    labels.push({ name: "Endoplasmic reticulum", pos: new THREE.Vector3(-0.2, 1.1, -0.2) });
    scatter(40, 1.8, 1.0, 3).forEach((p) => {
      const r = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), mat(C.ink));
      r.position.copy(p);
      root.add(r);
    });
    labels.push({ name: "Ribosomes", pos: new THREE.Vector3(1.2, -0.6, 1.1) });
  }
  const nucleus = new THREE.Mesh(new THREE.SphereGeometry(0.62, 32, 24), mat(0x6b5ea8));
  nucleus.position.set(plant ? -1.4 : 0, plant ? 0.7 : 0, plant ? 0.8 : 0);
  root.add(nucleus);
  const nucleolus = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), mat(0x3f356e));
  nucleolus.position.copy(nucleus.position).add(new THREE.Vector3(0.18, 0.15, 0.4));
  root.add(nucleolus);
  labels.push({ name: "Nucleus", pos: nucleus.position.clone().add(new THREE.Vector3(0, 0.78, 0)) });
  const mitoMat = mat(C.sun);
  scatter(plant ? 3 : 6, plant ? 1.2 : 1.6, plant ? 1.05 : 1.0, 11).forEach((p, i) => {
    const m = capsule(0.35, 0.13, mitoMat);
    m.position.copy(plant ? new THREE.Vector3(p.x * 1.5, p.y, p.z) : p);
    m.rotation.set(i, i * 0.7, i * 1.3);
    root.add(m);
    if (i === 0) labels.push({ name: "Mitochondria", pos: m.position.clone().add(new THREE.Vector3(0, 0.32, 0)) });
  });
  return plant ? 7.2 : 6.4;
}

export function mountModel(canvas: HTMLCanvasElement, spec: ModelSpec, opts: { reducedMotion: boolean }): ModelView {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd6e2cd, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(4, 6, 5);
  scene.add(sun);
  const root = new THREE.Group();
  scene.add(root);
  const labels: Label[] = [];
  const spinners: THREE.Object3D[] = [];
  let distance = 6;
  switch (spec.kind) {
    case "molecule": distance = buildMolecule(spec, root, labels); break;
    case "atom": distance = buildAtom(spec, root, labels, spinners); break;
    case "surface": distance = buildSurface(spec, root, labels); break;
    case "mitochondrion": distance = buildMitochondrion(root, labels); break;
    case "dna": distance = buildDna(root, labels); break;
    case "cell": distance = buildCell(false, root, labels); break;
    case "plant-cell": distance = buildCell(true, root, labels); break;
  }
  const home = new THREE.Vector3(distance * 0.55, distance * 0.38, distance * 0.75);
  camera.position.copy(home);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = distance * 0.35;
  controls.maxDistance = distance * 2.2;
  controls.autoRotate = !opts.reducedMotion;
  controls.autoRotateSpeed = 1.2;
  controls.addEventListener("start", () => (controls.autoRotate = false)); // the student is in charge once they touch it

  let raf = 0;
  let running = true;
  let frameCb: Parameters<ModelView["onFrame"]>[0] | null = null;
  const clock = new THREE.Clock();
  const v = new THREE.Vector3();
  const size = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(size);
  ro.observe(canvas);
  size();
  const tick = () => {
    raf = 0;
    const dt = clock.getDelta();
    if (!opts.reducedMotion) for (const s of spinners) s.rotation.y += dt * (s.userData.speed as number);
    controls.update();
    renderer.render(scene, camera);
    if (frameCb) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const camDir = new THREE.Vector3();
      camera.getWorldDirection(camDir);
      frameCb(labels.map((l) => {
        v.copy(l.pos).applyMatrix4(root.matrixWorld);
        const toLabel = v.clone().sub(camera.position);
        const behind = toLabel.dot(camDir) < 0;
        v.project(camera);
        return { name: l.name, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, behind };
      }));
    }
    if (running) raf = requestAnimationFrame(tick);
  };
  tick();

  return {
    onFrame(cb) {
      frameCb = cb;
    },
    rotateBy(dx, dy) {
      controls.autoRotate = false;
      const offset = camera.position.clone().sub(controls.target);
      const sph = new THREE.Spherical().setFromVector3(offset);
      sph.theta -= dx;
      sph.phi = Math.min(Math.PI - 0.1, Math.max(0.1, sph.phi - dy));
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
      if (!running) tick();
    },
    zoomBy(f) {
      const offset = camera.position.clone().sub(controls.target);
      const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, offset.length() * f));
      camera.position.copy(controls.target).add(offset.setLength(d));
      if (!running) tick();
    },
    reset() {
      camera.position.copy(home);
      controls.target.set(0, 0, 0);
      if (!running) tick();
    },
    setRunning(on) {
      if (on === running) return;
      running = on;
      if (on && !raf) {
        clock.getDelta();
        tick();
      }
    },
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mm = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
        else mm?.dispose?.();
      });
      renderer.dispose();
    },
  };
}
