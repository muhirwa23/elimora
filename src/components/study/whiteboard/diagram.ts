/** Layout for small board diagrams (at most ~8 nodes): layered, left-to-right or top-to-bottom. */

export interface DiagramInput {
  nodes: { id: string; label: string }[];
  edges: { from: string; to: string; label?: string }[];
}

export interface LaidNode {
  id: string;
  label: string;
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LaidEdge {
  from: string;
  to: string;
  label?: string;
  /** SVG path of the arrow's shaft. */
  d: string;
  /** SVG path of the arrow head. */
  head: string;
  labelX: number;
  labelY: number;
}

export interface DiagramLayout {
  width: number;
  height: number;
  nodes: LaidNode[];
  edges: LaidEdge[];
  direction: "LR" | "TB";
}

export const DIAGRAM_FONT = 19;
const LINE_H = DIAGRAM_FONT * 1.08;
const PAD_X = 12;
const PAD_Y = 10;

/** Wraps a label into at most `maxLines` lines of about `perLine` characters. */
export function wrapLabel(label: string, perLine: number, maxLines = 3): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= perLine) cur += " " + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/.{0,1}$/, "") + "…";
    return kept;
  }
  return lines.length ? lines : [""];
}

/** Longest-path layers from the sources; safe with cycles. */
export function layers(input: DiagramInput): Map<string, number> {
  const ids = input.nodes.map((n) => n.id);
  const known = new Set(ids);
  const edges = input.edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to);
  const level = new Map(ids.map((id) => [id, 0]));
  const n = ids.length;
  for (let round = 0; round < n; round++) {
    let changed = false;
    for (const e of edges) {
      const want = (level.get(e.from) ?? 0) + 1;
      if (want > (level.get(e.to) ?? 0) && want < n) {
        level.set(e.to, want);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return level;
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Small deterministic wobble so boxes look hand drawn. */
export function wobble(seed: string, i: number, amp = 1.6) {
  const h = hash(seed + ":" + i);
  return ((h % 1000) / 1000 - 0.5) * 2 * amp;
}

/** Hand-drawn rounded box as one path, starting top-left so it "draws" clockwise. */
export function roughRect(x: number, y: number, w: number, h: number, seed: string): string {
  const r = 9;
  const j = (i: number) => wobble(seed, i).toFixed(1);
  const f = (n: number) => n.toFixed(1);
  return [
    `M${f(x + r)} ${f(y)}`,
    `Q${f(x + w / 2)} ${f(y + +j(1))} ${f(x + w - r)} ${f(y + +j(2) * 0.5)}`,
    `Q${f(x + w)} ${f(y)} ${f(x + w + +j(3) * 0.4)} ${f(y + r)}`,
    `Q${f(x + w + +j(4))} ${f(y + h / 2)} ${f(x + w)} ${f(y + h - r)}`,
    `Q${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h + +j(5) * 0.4)}`,
    `Q${f(x + w / 2)} ${f(y + h + +j(6))} ${f(x + r)} ${f(y + h)}`,
    `Q${f(x)} ${f(y + h)} ${f(x + +j(7) * 0.4)} ${f(y + h - r)}`,
    `Q${f(x + +j(8))} ${f(y + h / 2)} ${f(x)} ${f(y + r)}`,
    `Q${f(x)} ${f(y)} ${f(x + r + 2)} ${f(y + +j(9) * 0.4)}`,
  ].join(" ");
}

/** Point where the segment from the box centre towards (tx, ty) leaves the box. */
function exitPoint(n: LaidNode, tx: number, ty: number, gap = 6) {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = dx === 0 ? Infinity : (n.w / 2 + gap) / Math.abs(dx);
  const sy = dy === 0 ? Infinity : (n.h / 2 + gap) / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

/** Open arrow head at `tip`, pointing away from `from` (the curve's last control point). */
function arrowHead(tip: { x: number; y: number }, from: { x: number; y: number }) {
  const tx = tip.x - from.x;
  const ty = tip.y - from.y;
  const tl = Math.hypot(tx, ty) || 1;
  const ux = tx / tl;
  const uy = ty / tl;
  const size = 11;
  const hx1 = tip.x - ux * size - uy * size * 0.55;
  const hy1 = tip.y - uy * size + ux * size * 0.55;
  const hx2 = tip.x - ux * size + uy * size * 0.55;
  const hy2 = tip.y - uy * size - ux * size * 0.55;
  return `M${hx1.toFixed(1)} ${hy1.toFixed(1)} L${tip.x.toFixed(1)} ${tip.y.toFixed(1)} L${hx2.toFixed(1)} ${hy2.toFixed(1)}`;
}

/** Smallest drawn size of the label text, as a share of DIAGRAM_FONT, that still reads well on the board. */
export const MIN_DIAGRAM_SCALE = 0.85;

/**
 * Lays out a small diagram. With `maxWidth` (the column's width in CSS pixels) it picks the direction and box width
 * so the drawing fits the column at a readable size (labels at least MIN_DIAGRAM_SCALE of full size), and widens
 * boxes so labels are not cut.
 */
export function layoutDiagram(input: DiagramInput, opts: { narrow: boolean; maxWidth?: number }): DiagramLayout {
  const nodes = input.nodes.slice(0, 10);
  if (!nodes.length) return { width: 10, height: 10, nodes: [], edges: [], direction: "LR" };
  const lv = layers({ nodes, edges: input.edges });
  let groups: string[][] = [];
  for (const nd of nodes) {
    const l = lv.get(nd.id) ?? 0;
    (groups[l] ??= []).push(nd.id);
  }
  groups = groups.filter((g) => g && g.length);
  const hasEdges = input.edges.length > 0;
  // No edges: a simple grid of boxes.
  if (!hasEdges) {
    const per = opts.narrow ? 2 : 3;
    groups = [];
    nodes.forEach((nd, i) => (groups[Math.floor(i / per)] ??= []).push(nd.id));
  }
  const maxPerLayer = Math.max(...groups.map((g) => g.length));
  const preferred: "LR" | "TB" = !hasEdges ? "TB" : opts.narrow ? (groups.length <= 2 && maxPerLayer <= 2 ? "LR" : "TB") : groups.length <= 4 ? "LR" : "TB";
  const fitWidth = opts.maxWidth && opts.maxWidth > 0 ? opts.maxWidth / MIN_DIAGRAM_SCALE : Infinity;
  const longest = Math.max(...nodes.map((n) => n.label.trim().length));
  const baseW = (dir: "LR" | "TB") => (dir === "LR" ? (opts.narrow ? 150 : 168) : opts.narrow ? 160 : 180);
  // A long label gets a wider box (up to 240) so it fits in four lines without being cut.
  const wantW = (dir: "LR" | "TB") => Math.min(240, Math.max(baseW(dir), Math.ceil((longest / 4 + 2) * DIAGRAM_FONT * 0.46 + PAD_X * 2)));
  const build = (dir: "LR" | "TB", w: number) => place(nodes, groups, input, lv, hasEdges, dir, w);
  let out = build(preferred, wantW(preferred));
  if (out.width > fitWidth && preferred === "LR") out = build("TB", wantW("TB"));
  if (out.width > fitWidth && out.direction === "TB") {
    // Still too wide stacked: narrow the boxes (labels wrap into more lines) down to a floor.
    const cols = Math.max(...groups.map((g) => g.length));
    const w0 = out.nodes[0].w;
    const extra = out.width - (cols * w0 + (cols - 1) * 28 + 16); // room for loop arrows routed outside
    const w = Math.max(118, Math.floor((fitWidth - 16 - extra - (cols - 1) * 28) / cols));
    if (w < w0) out = build("TB", w);
  }
  return out;
}

function place(
  nodes: DiagramInput["nodes"],
  groups: string[][],
  input: DiagramInput,
  lv: Map<string, number>,
  hasEdges: boolean,
  direction: "LR" | "TB",
  boxW: number,
): DiagramLayout {

  const perLine = Math.max(8, Math.floor((boxW - PAD_X * 2) / (DIAGRAM_FONT * 0.43)));
  const laid = new Map<string, LaidNode>();
  for (const nd of nodes) {
    const lines = wrapLabel(nd.label, perLine, 5);
    laid.set(nd.id, { id: nd.id, label: nd.label, lines, x: 0, y: 0, w: boxW, h: Math.round(PAD_Y * 2 + lines.length * LINE_H) });
  }
  const gapMain = direction === "LR" ? 78 : 64;
  const gapCross = direction === "LR" ? 26 : 28;

  // Size of each layer across the flow.
  const crossSize = groups.map((g) =>
    g.reduce((a, id, i) => a + (direction === "LR" ? laid.get(id)!.h : laid.get(id)!.w) + (i ? gapCross : 0), 0),
  );
  const mainSize = groups.map((g) => Math.max(...g.map((id) => (direction === "LR" ? laid.get(id)!.w : laid.get(id)!.h))));
  const totalCross = Math.max(...crossSize);
  let main = 8;
  groups.forEach((g, li) => {
    let cross = 8 + (totalCross - crossSize[li]) / 2;
    for (const id of g) {
      const n = laid.get(id)!;
      if (direction === "LR") {
        n.x = main + (mainSize[li] - n.w) / 2;
        n.y = cross;
        cross += n.h + gapCross;
      } else {
        n.y = main + (mainSize[li] - n.h) / 2;
        n.x = cross;
        cross += n.w + gapCross;
      }
    }
    main += mainSize[li] + gapMain;
  });
  let width = Math.ceil(direction === "LR" ? main - gapMain + 8 : totalCross + 16);
  let height = Math.ceil(direction === "LR" ? totalCross + 16 : main - gapMain + 8);

  // Edges that go back against the flow (loops) are routed around the outside: above (LR) or to the right (TB).
  const known = new Set(nodes.map((n) => n.id));
  const isBack = (e: { from: string; to: string }) => known.has(e.from) && known.has(e.to) && e.from !== e.to && (lv.get(e.to) ?? 0) <= (lv.get(e.from) ?? 0) && hasEdges;
  const ROUTE = 46;
  const hasBack = input.edges.some(isBack);
  if (hasBack && direction === "LR") {
    for (const n of laid.values()) n.y += ROUTE;
    height += ROUTE;
  } else if (hasBack) width += ROUTE;
  const minTop = Math.min(...[...laid.values()].map((n) => n.y));
  const maxRight = Math.max(...[...laid.values()].map((n) => n.x + n.w));

  const edges: LaidEdge[] = [];
  for (const e of input.edges) {
    const a = laid.get(e.from);
    const b = laid.get(e.to);
    if (!a || !b || a === b) continue;
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2;
    const bcy = b.y + b.h / 2;
    if (isBack(e)) {
      const lr = direction === "LR";
      const p1 = lr ? { x: acx, y: a.y - 5 } : { x: a.x + a.w + 5, y: acy };
      const p2 = lr ? { x: bcx + 6, y: b.y - 8 } : { x: b.x + b.w + 8, y: bcy + 4 };
      const c1 = lr ? { x: acx, y: minTop - ROUTE + 6 } : { x: maxRight + ROUTE - 6, y: acy };
      const c2 = lr ? { x: bcx + 6, y: minTop - ROUTE + 6 } : { x: maxRight + ROUTE - 6, y: bcy + 4 };
      const d = `M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C${c1.x.toFixed(1)} ${c1.y.toFixed(1)} ${c2.x.toFixed(1)} ${c2.y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
      edges.push({ from: e.from, to: e.to, label: e.label, d, head: arrowHead(p2, c2), labelX: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x, labelY: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y - 6 });
      continue;
    }
    const p1 = exitPoint(a, bcx, bcy);
    const p2 = exitPoint(b, acx, acy, 8);
    // gentle bow so lines look hand drawn
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
    const nx = -(p2.y - p1.y) / len;
    const ny = (p2.x - p1.x) / len;
    const bow = 6 + wobble(e.from + e.to, 1, 4);
    const mx = (p1.x + p2.x) / 2 + nx * bow;
    const my = (p1.y + p2.y) / 2 + ny * bow;
    const d = `M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    const head = arrowHead(p2, { x: mx, y: my });
    // label near the curve's midpoint (quadratic at t = 0.5)
    const lx = 0.25 * p1.x + 0.5 * mx + 0.25 * p2.x;
    const ly = 0.25 * p1.y + 0.5 * my + 0.25 * p2.y;
    edges.push({ from: e.from, to: e.to, label: e.label, d, head, labelX: lx, labelY: ly - 6 });
  }
  // Make room for arrow labels, so a label on a loop drawn outside the boxes isn't cut at the edge.
  for (const e of edges) {
    if (!e.label) continue;
    const half = e.label.length * DIAGRAM_FONT * 0.82 * 0.29 + 6;
    width = Math.max(width, Math.ceil(e.labelX + half));
  }
  return { width, height, nodes: [...laid.values()], edges, direction };
}
