"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { compileMath, ExprError, formatNumber } from "@/lib/study/expr";
import type { GraphLab as GraphLabSpec } from "@/lib/study/lab";
import { fmt, graphYRange, readingText, resolveState, snapSteps, type GraphState } from "@/lib/study/place";

const COLORS = ["#2f6b4f", "#c2553a", "#3b6fb6"];
const PAD = 34;

/** Rounded steps for the grid: 1, 2 or 5 times a power of ten. */
function niceStep(span: number, target = 8): number {
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

export interface GraphWork {
  exprs: string[];
  params: Record<string, number>;
}

/** The positions of the lab's movable points as the lesson starts them. */
export function startPoints(lab: GraphLabSpec): Record<string, [number, number]> {
  return Object.fromEntries(lab.points.filter((p) => p.id && p.move !== "fixed").map((p) => [p.id!, [p.x, p.y] as [number, number]]));
}

/**
 * Plots formulas in x with sliders for their letters, and reads y off at any x. Points the lesson marks as free or
 * on a curve can be dragged (or moved with the arrow keys) and snap to a grid; readings under the graph follow them.
 * Drawn by Algojua itself (SVG).
 */
export function GraphLab({ lab, onChange, initial, onState, locked, slidersFixed }: {
  lab: GraphLabSpec;
  onChange?: (w: GraphWork) => void;
  /** Where the points and sliders were when the board last drew this lab. */
  initial?: GraphState | null;
  onState?: (s: GraphState) => void;
  locked?: boolean;
  /** The sliders stay where the lesson set them (a place task that isn't solved with a slider). */
  slidersFixed?: boolean;
}) {
  const [exprs, setExprs] = useState(() => lab.functions.map((f) => f.expr));
  const [params, setParams] = useState<Record<string, number>>(() => ({ ...Object.fromEntries(lab.params.map((p) => [p.name, p.value])), ...(initial?.params ?? {}) }));
  const [moved, setMoved] = useState<Record<string, [number, number]>>(() => ({ ...startPoints(lab), ...(initial?.points ?? {}) }));
  const [dragging, setDragging] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [traceText, setTraceText] = useState(lab.task?.atX !== undefined ? "" : String(Math.round(((lab.xRange[0] + lab.xRange[1]) / 2) * 100) / 100));
  const names = useMemo(() => ["x", ...lab.params.map((p) => p.name)], [lab.params]);
  // The drawing follows the card's real width, so its labels stay readable on a phone.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.min(720, Math.round(e.contentRect.width)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = Math.round(W * (W < 420 ? 0.75 : 0.6));

  const compiled = useMemo(
    () =>
      exprs.map((e) => {
        try {
          return { fn: compileMath(e, names), error: null as string | null };
        } catch (err) {
          return { fn: null, error: err instanceof ExprError ? err.message : "That formula doesn't work." };
        }
      }),
    [exprs, names],
  );

  const [x0, x1] = lab.xRange;
  const samples = useMemo(() => {
    const n = 320;
    return compiled.map((c) => {
      if (!c.fn) return [] as { x: number; y: number }[];
      const pts: { x: number; y: number }[] = [];
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n;
        let y = NaN;
        try {
          y = c.fn({ ...params, x });
        } catch {
          /* a gap in the curve */
        }
        pts.push({ x, y });
      }
      return pts;
    });
  }, [compiled, params, x0, x1]);

  // The same y range the placement checks use (place.ts), so what the student sees is what gets checked.
  const fnsForRange = useMemo(() => compiled.map((c) => c.fn ?? (() => NaN)), [compiled]);
  const [y0, y1] = useMemo(() => graphYRange({ ...lab, functions: exprs.map((expr) => ({ expr })) }, fnsForRange, params), [lab, exprs, fnsForRange, params]);
  const labNow = useMemo(() => ({ ...lab, functions: exprs.map((expr, i) => ({ expr, label: lab.functions[i]?.label })) }), [lab, exprs]);
  const resolved = useMemo(() => {
    try {
      return resolveState(labNow, { points: moved, params }, fnsForRange);
    } catch {
      return { points: {}, params };
    }
  }, [labNow, moved, params, fnsForRange]);
  const steps = useMemo(() => snapSteps(lab, [y0, y1]), [lab, y0, y1]);

  const sx = (x: number) => PAD + ((x - x0) / (x1 - x0)) * (W - 2 * PAD);
  const sy = (y: number) => H - PAD - ((y - y0) / (y1 - y0)) * (H - 2 * PAD);
  const xStep = niceStep(x1 - x0, W < 420 ? 5 : 8);
  const yStep = niceStep(y1 - y0, 6);
  const ticks = (a: number, b: number, s: number) => {
    const out: number[] = [];
    for (let v = Math.ceil(a / s) * s; v <= b + 1e-9 && out.length < 40; v += s) out.push(Math.round(v / s) * s);
    return out;
  };

  const paths = samples.map((pts) => {
    let d = "";
    let pen = false;
    const span = y1 - y0;
    let prev: number | null = null;
    for (const p of pts) {
      if (!Number.isFinite(p.y) || p.y < y0 - span * 3 || p.y > y1 + span * 3 || (prev !== null && Math.abs(p.y - prev) > span * 2)) {
        pen = false;
        prev = Number.isFinite(p.y) ? p.y : null;
        continue;
      }
      d += `${pen ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`;
      pen = true;
      prev = p.y;
    }
    return d;
  });

  const tx = Number(traceText);
  const trace = traceText.trim() !== "" && Number.isFinite(tx);
  const traced = trace
    ? compiled.map((c) => {
        try {
          return c.fn ? c.fn({ ...params, x: tx }) : NaN;
        } catch {
          return NaN;
        }
      })
    : [];

  const emit = (e: string[], p: Record<string, number>) => onChange?.({ exprs: e, params: p });
  const emitState = (pts: Record<string, [number, number]>, p: Record<string, number>) => onState?.({ points: pts, params: p });

  /** A point moved to (x, y) in graph units: snapped and kept on its curve by the same rules the server uses. */
  const moveTo = (id: string, x: number, y: number) => {
    const r = resolveState(labNow, { points: { ...moved, [id]: [x, y] }, params }, fnsForRange);
    const p = r.points[id];
    // A point on a curve doesn't go where the curve isn't defined (it would vanish and lose the keyboard focus).
    if (!p || !Number.isFinite(p.y)) return;
    const next = { ...moved, [id]: [p.x, Number.isFinite(p.y) ? p.y : y] as [number, number] };
    setMoved(next);
    emitState(next, params);
  };
  const toGraph = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const px = ((clientX - rect.left) / rect.width) * W;
    const py = ((clientY - rect.top) / rect.height) * H;
    return { x: x0 + ((px - PAD) / (W - 2 * PAD)) * (x1 - x0), y: y0 + ((H - PAD - py) / (H - 2 * PAD)) * (y1 - y0) };
  };

  return (
    <div ref={box} className="flex flex-col gap-3" data-lab="graph">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none rounded-xl border border-line bg-paper"
        role="group"
        aria-label={`Graph of ${exprs.join(", ")}`}
        onPointerMove={(e) => {
          if (!dragging || locked) return;
          const g = toGraph(e.clientX, e.clientY);
          if (g) moveTo(dragging, g.x, g.y);
        }}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
      >
        {ticks(x0, x1, xStep).map((v) => (
          <g key={`x${v}`}>
            <line x1={sx(v)} x2={sx(v)} y1={PAD} y2={H - PAD} stroke="#e6e2d6" strokeWidth={v === 0 ? 0 : 1} />
            <text x={sx(v)} y={H - PAD + 14} fontSize="11" textAnchor="middle" fill="#7b7766">
              {formatNumber(v)}
            </text>
          </g>
        ))}
        {ticks(y0, y1, yStep).map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD} x2={W - PAD} y1={sy(v)} y2={sy(v)} stroke="#e6e2d6" strokeWidth={v === 0 ? 0 : 1} />
            <text x={PAD - 5} y={sy(v) + 4} fontSize="11" textAnchor="end" fill="#7b7766">
              {formatNumber(v)}
            </text>
          </g>
        ))}
        {y0 <= 0 && y1 >= 0 && <line x1={PAD} x2={W - PAD} y1={sy(0)} y2={sy(0)} stroke="#4a4a3f" strokeWidth={1.3} />}
        {x0 <= 0 && x1 >= 0 && <line x1={sx(0)} x2={sx(0)} y1={PAD} y2={H - PAD} stroke="#4a4a3f" strokeWidth={1.3} />}
        {paths.map((d, i) => d && <path key={i} d={d} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" />)}
        {lab.points.map((p, i) => {
          const movable = !!p.id && p.move !== "fixed";
          const at = movable ? resolved.points[p.id!] : { x: p.x, y: p.y };
          if (!at || !Number.isFinite(at.y)) return null;
          const name = p.label || p.id || "";
          if (!movable)
            return (
              <g key={`p${i}`}>
                <circle cx={sx(at.x)} cy={sy(at.y)} r={4.5} fill="#1f2a24" />
                {name && (
                  <text x={sx(at.x) + 7} y={sy(at.y) - 7} fontSize="12" fill="#1f2a24">
                    {name}
                  </text>
                )}
              </g>
            );
          const active = dragging === p.id;
          return (
            <g
              key={`p${i}`}
              role="slider"
              tabIndex={locked ? -1 : 0}
              aria-label={`Point ${p.id} at ${fmt(at.x)}, ${fmt(at.y)}${p.move === "onCurve" ? ", moves along the curve" : ""}`}
              aria-valuetext={`${fmt(at.x)}, ${fmt(at.y)}`}
              aria-disabled={locked || undefined}
              data-point={p.id}
              className="cursor-grab outline-none focus-visible:[&>circle:nth-child(2)]:stroke-[#b5d334]"
              onPointerDown={(e) => {
                if (locked) return;
                e.preventDefault();
                try {
                  (e.currentTarget.ownerSVGElement ?? svgRef.current)?.setPointerCapture?.(e.pointerId);
                } catch {
                  /* the drag still follows moves over the graph */
                }
                setDragging(p.id!);
              }}
              onKeyDown={(e) => {
                if (locked) return;
                const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
                const m = d[e.key];
                if (!m) return;
                // The lesson's own arrow-key shortcuts don't fire while a point has focus.
                e.preventDefault();
                e.stopPropagation();
                const cur = moved[p.id!] ?? [at.x, at.y];
                moveTo(p.id!, cur[0] + m[0] * steps.sx, (p.move === "onCurve" ? at.y : cur[1]) + m[1] * steps.sy);
              }}
            >
              {/* A 44 px touch target around the visible dot. */}
              <circle cx={sx(at.x)} cy={sy(at.y)} r={24} fill="transparent" />
              <circle cx={sx(at.x)} cy={sy(at.y)} r={active ? 9 : 7.5} fill="#b5d334" stroke="#1f2a24" strokeWidth={2.5} />
              <text x={sx(at.x) + 11} y={sy(at.y) - 11} fontSize="13" fontWeight="700" fill="#1f2a24">
                {p.id}
                {active ? ` (${fmt(at.x)}, ${fmt(at.y)})` : ""}
              </text>
            </g>
          );
        })}
        {trace && !lab.task?.place && tx >= x0 && tx <= x1 && (
          <g>
            <line x1={sx(tx)} x2={sx(tx)} y1={PAD} y2={H - PAD} stroke="#9a8f5a" strokeDasharray="4 4" />
            {traced.map((y, i) => Number.isFinite(y) && y >= y0 && y <= y1 && <circle key={i} cx={sx(tx)} cy={sy(y)} r={5} fill={COLORS[i % COLORS.length]} stroke="#fff" strokeWidth={2} />)}
          </g>
        )}
      </svg>

      {lab.readings.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 rounded-xl bg-cream px-3 py-2 font-mono text-[13.5px]" aria-live="polite" aria-label="Readings">
          {lab.readings.map((rd, i) => {
            const t = readingText(labNow, rd, resolved, fnsForRange);
            return t ? <li key={i} data-reading={rd.kind}>{t}</li> : null;
          })}
        </ul>
      )}

      <div className="grid gap-2">
        {exprs.map((e, i) => (
          <label key={i} className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="font-semibold" style={{ color: COLORS[i % COLORS.length] }}>
              {lab.functions[i]?.label || (exprs.length > 1 ? `y${i + 1}` : "y")} =
            </span>
            <input
              value={e}
              readOnly={!lab.editable || locked}
              onChange={(ev) => {
                const next = exprs.map((x, j) => (j === i ? ev.target.value : x));
                setExprs(next);
                emit(next, params);
              }}
              aria-label={`Formula ${i + 1}`}
              spellCheck={false}
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-paper px-2.5 font-mono text-[14px] read-only:bg-cream"
            />
            {compiled[i].error && <span className="w-full text-[12.5px] text-coral">{compiled[i].error}</span>}
          </label>
        ))}
      </div>

      {lab.params.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {lab.params.map((p) => (
            <label key={p.name} className="flex items-center gap-2 text-[14px]">
              <span className="w-5 font-mono font-bold">{p.name}</span>
              <input
                type="range"
                min={p.min}
                max={p.max}
                step={p.step}
                value={params[p.name]}
                aria-label={`Slider ${p.name}`}
                disabled={locked || slidersFixed}
                onChange={(ev) => {
                  const next = { ...params, [p.name]: Number(ev.target.value) };
                  setParams(next);
                  emit(exprs, next);
                  emitState(moved, next);
                }}
                className="min-w-0 flex-1 accent-[#2f6b4f]"
              />
              <span className="w-14 text-right font-mono tabular-nums">{formatNumber(params[p.name])}</span>
            </label>
          ))}
        </div>
      )}

      {/* A place task has its own readings; the read-off line would put a second marker beside the point. */}
      {!lab.task?.place && (
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-cream px-3 py-2 text-[14px]">
        <span className="font-semibold">Read off: x =</span>
        <input
          value={traceText}
          onChange={(e) => setTraceText(e.target.value)}
          inputMode="decimal"
          aria-label="x value to read off"
          className="h-8 w-20 rounded-lg border border-line bg-paper px-2 font-mono"
        />
        {trace &&
          traced.map((y, i) => (
            <span key={i} className="font-mono" style={{ color: COLORS[i % COLORS.length] }} data-trace={i}>
              {exprs.length > 1 ? `y${i + 1}` : "y"} = {Number.isFinite(y) ? formatNumber(y) : "–"}
            </span>
          ))}
      </div>
      )}
    </div>
  );
}
