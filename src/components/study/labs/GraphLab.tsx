"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { compileMath, ExprError, formatNumber } from "@/lib/study/expr";
import type { GraphLab as GraphLabSpec } from "@/lib/study/lab";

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

/** Plots formulas in x with sliders for their letters, and reads y off at any x. Drawn by Algojua itself (SVG). */
export function GraphLab({ lab, onChange }: { lab: GraphLabSpec; onChange?: (w: GraphWork) => void }) {
  const [exprs, setExprs] = useState(() => lab.functions.map((f) => f.expr));
  const [params, setParams] = useState<Record<string, number>>(() => Object.fromEntries(lab.params.map((p) => [p.name, p.value])));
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

  const [y0, y1] = useMemo(() => {
    if (lab.yRange) return lab.yRange;
    const ys = samples.flat().map((p) => p.y).filter(Number.isFinite).sort((a, b) => a - b);
    lab.points.forEach((p) => ys.push(p.y));
    if (!ys.length) return [-10, 10] as [number, number];
    const lo = ys[Math.floor(ys.length * 0.02)] ?? ys[0];
    const hi = ys[Math.ceil(ys.length * 0.98) - 1] ?? ys[ys.length - 1];
    const span = Math.max(1e-6, hi - lo) || 2;
    return [Math.min(lo - span * 0.1, 0 < lo ? 0 : lo - span * 0.1), Math.max(hi + span * 0.1, hi < 0 ? 0 : hi + span * 0.1)] as [number, number];
  }, [samples, lab.yRange, lab.points]);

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

  return (
    <div ref={box} className="flex flex-col gap-3" data-lab="graph">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none rounded-xl border border-line bg-paper" role="img" aria-label={`Graph of ${exprs.join(", ")}`}>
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
        {lab.points.map((p, i) => (
          <g key={`p${i}`}>
            <circle cx={sx(p.x)} cy={sy(p.y)} r={4.5} fill="#1f2a24" />
            {p.label && (
              <text x={sx(p.x) + 7} y={sy(p.y) - 7} fontSize="12" fill="#1f2a24">
                {p.label}
              </text>
            )}
          </g>
        ))}
        {trace && tx >= x0 && tx <= x1 && (
          <g>
            <line x1={sx(tx)} x2={sx(tx)} y1={PAD} y2={H - PAD} stroke="#9a8f5a" strokeDasharray="4 4" />
            {traced.map((y, i) => Number.isFinite(y) && y >= y0 && y <= y1 && <circle key={i} cx={sx(tx)} cy={sy(y)} r={5} fill={COLORS[i % COLORS.length]} stroke="#fff" strokeWidth={2} />)}
          </g>
        )}
      </svg>

      <div className="grid gap-2">
        {exprs.map((e, i) => (
          <label key={i} className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="font-semibold" style={{ color: COLORS[i % COLORS.length] }}>
              {lab.functions[i]?.label || (exprs.length > 1 ? `y${i + 1}` : "y")} =
            </span>
            <input
              value={e}
              readOnly={!lab.editable}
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
                onChange={(ev) => {
                  const next = { ...params, [p.name]: Number(ev.target.value) };
                  setParams(next);
                  emit(exprs, next);
                }}
                className="min-w-0 flex-1 accent-[#2f6b4f]"
              />
              <span className="w-14 text-right font-mono tabular-nums">{formatNumber(params[p.name])}</span>
            </label>
          ))}
        </div>
      )}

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
    </div>
  );
}
