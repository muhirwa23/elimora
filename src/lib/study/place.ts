// Movable points, live readings and place tasks for the graph lab (guide 06). Pure code, shared by the browser
// (instant feedback) and the lab route (the record that counts): the server never takes the browser's word.
import { compileMath, formatNumber } from "./expr";
import { PLACE_MSG } from "./place-messages";

export type Move = "fixed" | "free" | "onCurve";
export interface PointSpec { id?: string; x: number; y: number; label?: string; move?: Move; curve?: number }
export interface ReadingSpec { kind: "coords" | "slope" | "distance" | "valueAt"; of: string[]; curve?: number }
export interface PlaceSpec {
  kind: "root" | "valueIs" | "slopeIs" | "through" | "intersection";
  point?: string;
  other?: string;
  param?: string;
  target?: number;
  at?: [number, number];
}
export interface GraphLike {
  functions: { expr: string; label?: string }[];
  params: { name: string; min: number; max: number; step?: number; value: number }[];
  xRange: [number, number];
  yRange?: [number, number];
  points: PointSpec[];
  snap?: number;
  readings?: ReadingSpec[];
  task?: { place?: PlaceSpec; tolerance?: number } | null;
}
/** What the browser sends: where the movable points are and where the sliders sit. */
export interface GraphState { points: Record<string, [number, number]>; params: Record<string, number> }
export interface Resolved { points: Record<string, { x: number; y: number }>; params: Record<string, number> }
export interface PlaceResult {
  ok: boolean;
  message: string;
  /** False when the spot can't be judged (the curve isn't defined there): it isn't counted as a try. */
  counts: boolean;
  /** "P at (1.5, 0.75)", for the lab record and the tutor. */
  work: string;
}

type Fn = (vars: Record<string, number>) => number;

const NAMES = ["f", "g", "h"];

/** The curve's name in messages: its label when it's short ("C"), else f, g, h. */
export function curveName(lab: GraphLike, i: number): string {
  const l = lab.functions[i]?.label?.trim();
  return l && /^[A-Za-z][A-Za-z0-9]{0,3}$/.test(l) ? l : (NAMES[i] ?? `f${i + 1}`);
}

/** A number as the student reads it: at most 3 decimals, no "-0". */
export function fmt(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return formatNumber(Object.is(r, -0) ? 0 : r);
}

export function compileGraph(lab: GraphLike): Fn[] {
  const names = ["x", ...lab.params.map((p) => p.name)];
  return lab.functions.map((f) => compileMath(f.expr, names));
}

function at(fn: Fn | undefined, x: number, params: Record<string, number>): number {
  if (!fn) return NaN;
  try {
    const y = fn({ ...params, x });
    return Number.isFinite(y) ? y : NaN;
  } catch {
    return NaN;
  }
}

/** The y range the graph shows: the lesson's own, else the middle 96 % of the curves with some room. Same as the lab draws. */
export function graphYRange(lab: GraphLike, fns: Fn[], params: Record<string, number>): [number, number] {
  if (lab.yRange && lab.yRange[1] > lab.yRange[0]) return lab.yRange;
  const [x0, x1] = lab.xRange;
  const ys: number[] = [];
  for (const fn of fns) for (let i = 0; i <= 320; i++) {
    const y = at(fn, x0 + ((x1 - x0) * i) / 320, params);
    if (Number.isFinite(y)) ys.push(y);
  }
  for (const p of lab.points) if (!p.move || p.move === "fixed") ys.push(p.y);
  ys.sort((a, b) => a - b);
  if (!ys.length) return [-10, 10];
  const lo = ys[Math.floor(ys.length * 0.02)] ?? ys[0];
  const hi = ys[Math.ceil(ys.length * 0.98) - 1] ?? ys[ys.length - 1];
  const span = Math.max(1e-6, hi - lo) || 2;
  return [Math.min(lo - span * 0.1, 0 < lo ? 0 : lo - span * 0.1), Math.max(hi + span * 0.1, hi < 0 ? 0 : hi + span * 0.1)];
}

/** A round step no bigger than raw: 1, 2, 2.5 or 5 times a power of ten, so snapped points read cleanly (0.1, 0.25). */
export function roundStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m >= 5 ? 5 : m >= 2.5 ? 2.5 : m >= 2 ? 2 : 1) * p;
}

/** The steps a dragged point snaps to, across and up: the lesson's own, else about a fortieth of the graph, rounded. */
export function snapSteps(lab: GraphLike, yRange: [number, number]): { sx: number; sy: number } {
  const sx = lab.snap && lab.snap > 0 ? lab.snap : roundStep((lab.xRange[1] - lab.xRange[0]) / 40);
  const sy = lab.snap && lab.snap > 0 ? lab.snap : roundStep((yRange[1] - yRange[0]) / 40);
  return { sx, sy };
}

const snapTo = (v: number, step: number, origin = 0) => Math.round((v - origin) / step) * step + origin;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const tidy = (v: number) => Math.round(v * 1e9) / 1e9;

/** The sliders the lesson starts with. */
export function startParams(lab: GraphLike): Record<string, number> {
  return Object.fromEntries(lab.params.map((p) => [p.name, p.value]));
}

/**
 * Where everything really is, by the lesson's rules: fixed points where the lesson put them, a point on a curve at
 * the curve's height, free points inside the graph on the snap grid, sliders inside their range on their step.
 * Whatever the browser sent, this is what gets checked.
 */
export function resolveState(lab: GraphLike, state: Partial<GraphState> | null | undefined, fns = compileGraph(lab)): Resolved {
  const params: Record<string, number> = {};
  for (const p of lab.params) {
    const v = Number(state?.params?.[p.name]);
    const step = p.step && p.step > 0 ? p.step : (p.max - p.min) / 100;
    params[p.name] = Number.isFinite(v) ? tidy(clamp(snapTo(v, step, p.min), p.min, p.max)) : p.value;
  }
  const yr = graphYRange(lab, fns, startParams(lab));
  const { sx, sy } = snapSteps(lab, yr);
  const points: Resolved["points"] = {};
  for (const p of lab.points) {
    if (!p.id) continue;
    const sent = state?.points?.[p.id];
    const move = p.move ?? "fixed";
    const sxv = Array.isArray(sent) && Number.isFinite(Number(sent[0])) ? Number(sent[0]) : p.x;
    const syv = Array.isArray(sent) && Number.isFinite(Number(sent[1])) ? Number(sent[1]) : p.y;
    if (move === "fixed") points[p.id] = { x: p.x, y: p.y };
    else if (move === "onCurve") {
      const x = tidy(clamp(snapTo(sxv, sx), lab.xRange[0], lab.xRange[1]));
      points[p.id] = { x, y: at(fns[p.curve ?? 0], x, params) };
    } else {
      points[p.id] = {
        x: tidy(clamp(snapTo(sxv, sx), lab.xRange[0], lab.xRange[1])),
        y: tidy(clamp(snapTo(syv, sy, 0), yr[0], yr[1])),
      };
    }
  }
  return { points, params };
}

/**
 * Is v the grid spot for an exact answer: g crosses zero within half a snap step of v (a real crossing, not a jump
 * across a gap such as 1/x), or g is zero at v itself (a curve that only touches zero)? Half a step either side is
 * exactly the snap grid's reach, so the spot nearest the answer counts and the one beside it doesn't.
 */
function reachable(g: (v: number) => number, v: number, half: number, tol: number): boolean {
  const here = g(v);
  if (Number.isFinite(here) && Math.abs(here) <= tol * 0.05) return true;
  const n = 16;
  let pv = v - half, prev = g(pv);
  for (let i = 1; i <= n; i++) {
    const cur = v - half + (2 * half * i) / n;
    const val = g(cur);
    if (Number.isFinite(prev) && Number.isFinite(val) && (val === 0 || prev * val < 0) && crossing(g, pv, cur, tol) !== null) return true;
    pv = cur;
    prev = val;
  }
  return false;
}

/** The zero of g between a and b (g changes sign there), or null when it's a jump across a gap, not a crossing. */
function crossing(g: (v: number) => number, a: number, b: number, tol: number): number | null {
  let lo = a, hi = b, glo = g(a);
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    const gm = g(m);
    if (!Number.isFinite(gm)) return null;
    if (glo * gm <= 0) hi = m;
    else { lo = m; glo = gm; }
  }
  const c = (lo + hi) / 2;
  const gc = g(c);
  return Number.isFinite(gc) && Math.abs(gc) <= Math.max(tol * 0.05, 1e-6) ? c : null;
}

function pointWork(id: string, p: { x: number; y: number }): string {
  return `${id} at (${fmt(p.x)}, ${Number.isFinite(p.y) ? fmt(p.y) : "undefined"})`;
}

/**
 * Checks a place task exactly, in code. The tolerance is 1 % of the graph's height (or the task's own), and a spot
 * on the snap grid counts when the exact answer lies within half a snap step of it, so every task can be solved by
 * dragging. Messages are fixed text with the real numbers.
 */
export function checkPlacement(lab: GraphLike, state: Partial<GraphState> | null | undefined): PlaceResult | null {
  const place = lab.task?.place;
  if (!place) return null;
  const fns = compileGraph(lab);
  // Only a "through" task is solved with a slider. For the others the sliders stay where the lesson set them, so
  // moving one can't bring the answer to the student's point; the graph's range, grid and tolerance never move.
  const r0 = resolveState(lab, state, fns);
  const r = place.kind === "through" ? r0 : resolveState(lab, { points: state?.points ?? {}, params: startParams(lab) }, fns);
  const yr = graphYRange(lab, fns, startParams(lab));
  const { sx, sy } = snapSteps(lab, yr);
  const tol = lab.task?.tolerance && lab.task.tolerance > 0 ? lab.task.tolerance : (yr[1] - yr[0]) * 0.01;
  const P = place.point ? r.points[place.point] : undefined;
  const spec = lab.points.find((p) => p.id === place.point);
  const curve = spec?.move === "onCurve" ? (spec.curve ?? 0) : 0;
  const f = fns[curve];
  const fname = curveName(lab, curve);
  const work = Object.entries(r.points)
    .filter(([id]) => lab.points.find((p) => p.id === id)?.move !== "fixed")
    .map(([id, p]) => pointWork(id, p))
    .concat(lab.params.length && place.kind === "through" ? lab.params.map((p) => `${p.name} = ${fmt(r.params[p.name])}`) : [])
    .join(", ")
    .slice(0, 300);
  const res = (ok: boolean, message: string, counts = true): PlaceResult => ({ ok, message, counts, work });

  if (place.kind === "root" || place.kind === "valueIs") {
    if (!P) return null;
    const target = place.kind === "root" ? 0 : (place.target ?? 0);
    const y = at(f, P.x, r.params);
    if (!Number.isFinite(y)) return res(false, PLACE_MSG.undefinedAt(fname, fmt(P.x)), false);
    if (spec?.move === "free" && Math.abs(P.y - y) > tol + sy) return res(false, PLACE_MSG.offCurve(place.point!, fname, fmt(P.x), fmt(y)));
    const ok = reachable((x) => at(f, x, r.params) - target, P.x, sx / 2, tol);
    if (place.kind === "root") return res(ok, ok ? PLACE_MSG.rootRight(fname, fmt(P.x)) : PLACE_MSG.rootWrong(fname, fmt(P.x), fmt(y)));
    return res(ok, ok ? PLACE_MSG.valueRight(fname, fmt(P.x), fmt(target)) : PLACE_MSG.valueWrong(fname, fmt(P.x), fmt(y), fmt(target)));
  }

  if (place.kind === "slopeIs") {
    const Q = place.other ? r.points[place.other] : undefined;
    if (!P || !Q) return null;
    const [p, q] = [place.point!, place.other!];
    if (!Number.isFinite(P.y) || !Number.isFinite(Q.y)) return res(false, PLACE_MSG.undefinedAt(fname, fmt(Number.isFinite(P.y) ? Q.x : P.x)), false);
    const dx = Q.x - P.x;
    if (Math.abs(dx) < 1e-12) return res(false, Math.abs(Q.y - P.y) < 1e-12 ? PLACE_MSG.samePoint(p, q) : PLACE_MSG.vertical(p, q));
    const slope = (Q.y - P.y) / dx;
    const target = place.target ?? 0;
    // How far Q is from where the line of that slope would put it. Both x values are on the grid, so the run is exact;
    // a free point's height is on the grid (half a step from any exact height), a point on a curve isn't.
    const miss = Math.abs(Q.y - (P.y + target * dx));
    const moveOf = (id: string) => lab.points.find((x) => x.id === id)?.move ?? "fixed";
    const allow = [p, q].reduce((a, id) => a + (moveOf(id) === "free" ? sy / 2 : moveOf(id) === "onCurve" ? Math.abs(target) * sx / 2 + sy / 2 : 0), 0);
    const ok = Math.abs(dx) >= sx - 1e-9 && miss <= Math.max(allow, tol * 0.05) + 1e-9;
    return res(ok, ok ? PLACE_MSG.slopeRight(p, q, fmt(target)) : PLACE_MSG.slopeWrong(p, q, fmt(slope), fmt(target)));
  }

  if (place.kind === "through") {
    const param = lab.params.find((p) => p.name === place.param);
    if (!param || !place.at) return null;
    const [ax, ay] = place.at;
    const step = param.step && param.step > 0 ? param.step : (param.max - param.min) / 100;
    const g = (v: number) => at(fns[0], ax, { ...r.params, [param.name]: v }) - ay;
    const y = at(fns[0], ax, r.params);
    if (!Number.isFinite(y)) return res(false, PLACE_MSG.undefinedAt(curveName(lab, 0), fmt(ax)), false);
    const ok = reachable(g, r.params[param.name], step / 2, tol);
    return res(ok, ok ? PLACE_MSG.throughRight(param.name, fmt(r.params[param.name]), fmt(ax), fmt(ay)) : PLACE_MSG.throughWrong(param.name, fmt(r.params[param.name]), fmt(ax), fmt(y), fmt(ay)));
  }

  if (place.kind === "intersection") {
    if (!P || fns.length < 2) return null;
    const a = at(fns[0], P.x, r.params), b = at(fns[1], P.x, r.params);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return res(false, PLACE_MSG.undefinedAt(!Number.isFinite(a) ? curveName(lab, 0) : curveName(lab, 1), fmt(P.x)), false);
    if (spec?.move === "free" && Math.min(Math.abs(P.y - a), Math.abs(P.y - b)) > tol + sy) return res(false, PLACE_MSG.offCurve(place.point!, curveName(lab, 0), fmt(P.x), fmt(a)));
    const ok = reachable((x) => at(fns[0], x, r.params) - at(fns[1], x, r.params), P.x, sx / 2, tol);
    return res(ok, ok ? PLACE_MSG.meetRight(fmt(P.x), fmt(a)) : PLACE_MSG.apart(fmt(P.x), curveName(lab, 0), curveName(lab, 1), fmt(a), fmt(b), fmt(Math.abs(a - b))));
  }
  return null;
}

/** The text of a live reading under the graph, or null when its points aren't there. */
export function readingText(lab: GraphLike, reading: ReadingSpec, r: Resolved, fns = compileGraph(lab)): string | null {
  const [a, b] = reading.of.map((id) => ({ id, p: r.points[id] ?? (() => {
    const s = lab.points.find((x) => x.id === id);
    return s ? { x: s.x, y: s.y } : undefined;
  })() }));
  if (!a?.p) return null;
  if (reading.kind === "coords") return `${a.id} = (${fmt(a.p.x)}, ${Number.isFinite(a.p.y) ? fmt(a.p.y) : "undefined"})`;
  if (reading.kind === "valueAt") {
    const c = reading.curve ?? 0;
    const y = at(fns[c], a.p.x, r.params);
    return `${curveName(lab, c)}(${fmt(a.p.x)}) = ${Number.isFinite(y) ? fmt(y) : "undefined"}`;
  }
  if (!b?.p) return null;
  const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y;
  if (reading.kind === "distance") return `Distance ${a.id}${b.id} = ${fmt(Math.hypot(dx, dy))}`;
  return `Slope of ${a.id}${b.id} = ${Math.abs(dx) < 1e-12 ? "vertical (no slope)" : fmt(dy / dx)}`;
}

/**
 * The student's graph in words for the tutor's hint: the task, where their points are now, their earlier tries and
 * what the readings show. Only numbers Algojua computed; nothing the student typed.
 */
export function describeGraphState(lab: GraphLike & { task?: { prompt?: string; place?: PlaceSpec } | null }, state: Partial<GraphState>, tries: Partial<GraphState>[] = []): string {
  const fns = compileGraph(lab);
  const r = resolveState(lab, state, fns);
  const curves = lab.functions.map((f, i) => `${curveName(lab, i)}(x) = ${f.expr}`).join("; ");
  const sliders = lab.params.map((p) => `${p.name} = ${fmt(r.params[p.name])}`).join(", ");
  const moved = Object.entries(r.points).filter(([id]) => lab.points.find((p) => p.id === id)?.move !== "fixed");
  const now = moved.map(([id, p]) => pointWork(id, p)).join(", ");
  const earlier = tries.slice(-3).map((t) => {
    const tr = resolveState(lab, t, fns);
    const parts = Object.entries(tr.points).filter(([id]) => lab.points.find((p) => p.id === id)?.move !== "fixed").map(([id, p]) => pointWork(id, p));
    if (lab.task?.place?.kind === "through") parts.push(...lab.params.map((p) => `${p.name} = ${fmt(tr.params[p.name])}`));
    return parts.join(", ");
  }).filter(Boolean);
  const readings = (lab.readings ?? []).map((rd) => readingText(lab, rd, r, fns)).filter(Boolean).join("; ");
  const check = checkPlacement(lab, state);
  return [
    lab.task?.prompt ? `Task: ${lab.task.prompt}` : "",
    `Curves: ${curves}${sliders ? ` (sliders: ${sliders})` : ""}.`,
    now ? `The student's points now: ${now}.` : sliders ? `The student's sliders now: ${sliders}.` : "",
    earlier.length ? `Earlier tries: ${earlier.join("; then ")}.` : "",
    readings ? `Readings: ${readings}.` : "",
    check ? `Algojua's check of the current spot: ${check.message}` : "",
  ].filter(Boolean).join("\n");
}

/** The exact answers of a place task (x values, slider values): a hint must never give these away. */
export function placeAnswers(lab: GraphLike): number[] {
  const place = lab.task?.place;
  if (!place) return [];
  let fns: Fn[];
  try { fns = compileGraph(lab); } catch { return []; }
  const params = startParams(lab);
  const spec = lab.points.find((p) => p.id === place.point);
  const f = fns[spec?.move === "onCurve" ? (spec.curve ?? 0) : 0];
  const roots = (g: (v: number) => number, a: number, b: number) => {
    const out: number[] = [];
    const n = 800;
    let prev = g(a), pv = a;
    for (let i = 1; i <= n; i++) {
      const v = a + ((b - a) * i) / n;
      const cur = g(v);
      if (Number.isFinite(prev) && Number.isFinite(cur) && (cur === 0 || prev * cur < 0)) {
        const c = crossing(g, pv, v, 1e-3);
        if (c !== null) out.push(c);
      }
      prev = cur; pv = v;
    }
    return out.slice(0, 6);
  };
  const [x0, x1] = lab.xRange;
  if (place.kind === "root") return roots((x) => at(f, x, params), x0, x1);
  if (place.kind === "valueIs") return roots((x) => at(f, x, params) - (place.target ?? 0), x0, x1);
  if (place.kind === "intersection") return roots((x) => at(fns[0], x, params) - at(fns[1], x, params), x0, x1);
  if (place.kind === "through") {
    const param = lab.params.find((p) => p.name === place.param);
    if (!param || !place.at) return [];
    return roots((v) => at(fns[0], place.at![0], { ...params, [param.name]: v }) - place.at![1], param.min, param.max);
  }
  return [];
}

/**
 * Why a place task can't work, or null when it can: a point that doesn't exist or can't move, a missing value, an
 * id that clashes with a slider letter, or no answer anywhere inside the graph (found by a sampled search).
 */
export function placeProblem(lab: GraphLike): string | null {
  const ids = lab.points.map((p) => p.id).filter((x): x is string => !!x);
  if (new Set(ids).size !== ids.length) return "two points share a name";
  const sliders = new Set(lab.params.map((p) => p.name.toUpperCase()));
  if (ids.some((id) => sliders.has(id))) return "a point has the same letter as a slider";
  const place = lab.task?.place;
  if (!place) return null;
  const movable = (id?: string) => !!id && lab.points.some((p) => p.id === id && p.move && p.move !== "fixed");
  if (place.kind === "through") {
    if (!lab.params.some((p) => p.name === place.param) || !place.at) return "the slider or the point to pass through is missing";
  } else if (place.kind === "slopeIs" ? !movable(place.point) && !movable(place.other) : !movable(place.point)) return "the point to move is missing or fixed";
  if (place.kind === "valueIs" && place.target === undefined) return "no value to reach";
  if (place.kind === "slopeIs" && (place.target === undefined || !lab.points.some((p) => p.id === place.other))) return "no slope or second point";
  if (place.kind === "intersection" && lab.functions.length < 2) return "only one curve";
  if (place.kind === "slopeIs") return null; // a free or sliding point can always make some slope; checked when played
  if (!placeAnswers(lab).length) return "no answer inside the graph";
  return null;
}
