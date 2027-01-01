"use client";
import { Model3D } from "./Model3D";
import katex from "katex";
import { HelpCircle, Lightbulb } from "lucide-react";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/components/ui";
import { DIAGRAM_FONT, layoutDiagram, roughRect, wobble } from "./diagram";
import { mathFit } from "./fit";
import type { BoardEl } from "./lesson";
import { keepThousandsInLatex } from "@/lib/math-text";

export interface Timing {
  delay: number;
  duration: number;
}

export interface MarkSpec {
  id: string;
  style: "underline" | "circle";
  /** null = already drawn (static) */
  timing: Timing | null;
}

const anim = (t: Timing | null, name: "wb-wipe" | "wb-fade" | "wb-draw" | "wb-pop"): { className?: string; style?: CSSProperties } =>
  t ? { className: cn("wb-anim", name), style: { animationDelay: `${Math.round(t.delay)}ms`, animationDuration: `${Math.max(1, Math.round(t.duration))}ms` } } : {};

/** Splits [delay, delay+duration] across parts by weight. */
function spread(t: Timing, weights: number[], gapFrac = 0.06): Timing[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const gap = weights.length > 1 ? (t.duration * gapFrac) / (weights.length - 1) : 0;
  const usable = t.duration - gap * (weights.length - 1);
  let at = t.delay;
  return weights.map((w) => {
    const d = (usable * w) / sum;
    const out = { delay: at, duration: d };
    at += d + gap;
    return out;
  });
}

/** Text that appears word by word, as if written. */
export function HandText({ text, timing }: { text: string; timing: Timing | null }) {
  const words = useMemo(() => text.split(/(\s+)/).filter((w) => w.length), [text]);
  if (!timing) return <>{text}</>;
  const real = words.filter((w) => !/^\s+$/.test(w));
  const parts = spread(timing, real.map((w) => w.length + 1.5), 0);
  let k = 0;
  return (
    <>
      {words.map((w, i) => {
        if (/^\s+$/.test(w)) return w;
        const t = parts[k++];
        const a = anim(t, "wb-wipe");
        return (
          <span key={i} className={cn("wb-word", a.className)} style={a.style}>
            {w}
          </span>
        );
      })}
    </>
  );
}

/** Coral underline or circle drawn over an element, sized to it. */
function MarkLayer({ marks }: { marks: MarkSpec[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setSize((s) => (s && Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: r.width, h: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pad = 16;
  return (
    <span ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0">
      {size && size.w > 0 && (
        <svg className="absolute overflow-visible" style={{ left: -pad, top: -pad, width: size.w + pad * 2, height: size.h + pad * 2 }}>
          {marks.map((m) => {
            const d = m.style === "circle" ? circlePath(size.w, size.h, pad, m.id) : underlinePath(size.w, size.h, pad, m.id);
            const a = anim(m.timing, "wb-draw");
            return (
              <path
                key={m.id}
                d={d}
                pathLength={1}
                fill="none"
                stroke="#e06a4e"
                strokeWidth={m.style === "circle" ? 3 : 3.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={a.className}
                style={{ strokeDasharray: 1, ...a.style }}
              />
            );
          })}
        </svg>
      )}
    </span>
  );
}

function underlinePath(w: number, h: number, pad: number, seed: string) {
  const y = pad + h + 4;
  const x0 = pad - 2;
  const x1 = pad + w + 2;
  const j = (i: number) => wobble(seed, i, 2.2);
  return `M${x0.toFixed(1)} ${(y + j(1)).toFixed(1)} Q${(x0 + (x1 - x0) * 0.3).toFixed(1)} ${(y + 4 + j(2)).toFixed(1)} ${((x0 + x1) / 2).toFixed(1)} ${(y + 1).toFixed(1)} T${x1.toFixed(1)} ${(y - 1 + j(3)).toFixed(1)}`;
}

function circlePath(w: number, h: number, pad: number, seed: string) {
  const cx = pad + w / 2;
  const cy = pad + h / 2;
  const rx = w / 2 + 12;
  const ry = h / 2 + 10;
  const pts: string[] = [];
  const n = 40;
  const start = (200 * Math.PI) / 180;
  const sweep = (385 * Math.PI) / 180;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = start + sweep * t;
    const grow = 1 + t * 0.06 + wobble(seed, i, 0.012);
    pts.push(`${i ? "L" : "M"}${(cx + Math.cos(a) * rx * grow).toFixed(1)} ${(cy + Math.sin(a) * ry * grow).toFixed(1)}`);
  }
  return pts.join(" ");
}

function Frame({ el, marks, children, block }: { el: BoardEl; marks?: MarkSpec[]; children: ReactNode; block?: boolean }) {
  return (
    <div className={cn("wb-el", block ? "block" : "flex")} data-wb-key={el.key}>
      <span className={cn("relative max-w-full", block ? "block" : "inline-block")}>
        {children}
        {!!marks?.length && <MarkLayer marks={marks} />}
      </span>
    </div>
  );
}

/** Width of the board column the writing sits in (0 when not known); set by the whiteboard player. */
export const BoardColumnWidth = createContext(0);

/** Width of an element in CSS pixels, kept up to date as the board resizes (0 until measured). */
function useBoxWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(Math.round(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/**
 * An equation in display style. It is laid out inline so KaTeX can break the line after "=", "+" or an arrow when the
 * column is narrow, and any single piece that is still too wide is shrunk to fit (down to MIN_MATH_SCALE).
 */
function MathBlock({ latex, timing }: { latex: string; timing: Timing | null }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(`\\displaystyle ${keepThousandsInLatex(latex)}`, { throwOnError: false, displayMode: false, output: "html", strict: "ignore" });
    } catch {
      return null;
    }
  }, [latex]);
  const [box, boxW] = useBoxWidth<HTMLSpanElement>();
  const inner = useRef<HTMLSpanElement>(null);
  // The size is worked out afresh for each column width: measured at full size first, then it only ever shrinks, a
  // few times at most. The lines wrap differently at each size, so letting it grow back again could go back and forth
  // without end (it did, at some phone widths sideways, and stopped the lesson: Dec 31).
  const fitKey = `${boxW}|${latex}`;
  const [fit, setFit] = useState({ key: "", scale: 1 });
  const scale = fit.key === fitKey ? fit.scale : 1;
  const passes = useRef(0);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || !boxW) return;
    // Measured back at full size: the widest piece that can't break decides the shrink.
    const wide = Math.max(0, ...Array.from(el.querySelectorAll<HTMLElement>(".katex-base")).map((b) => b.getBoundingClientRect().width / scale));
    const next = mathFit(wide, boxW);
    if (fit.key !== fitKey) {
      passes.current = 1;
      setFit({ key: fitKey, scale: next }); // eslint-disable-line react-hooks/set-state-in-effect -- sized from layout
    } else if (next < scale - 0.01 && passes.current < 3) {
      passes.current += 1;
      setFit({ key: fitKey, scale: next });
    }
  }, [boxW, html, scale, fit.key, fitKey]);
  const a = anim(timing, "wb-wipe");
  if (!html) return <span className={cn("font-hand", a.className)} style={a.style}>{latex}</span>;
  return (
    <span ref={box} className="block max-w-full">
      <span
        ref={inner}
        className={cn("wb-math block", a.className)}
        style={{ ...a.style, fontSize: scale < 1 ? `${scale}em` : undefined }}
        data-wb-math-scale={scale}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </span>
  );
}

function Diagram({ el, timing, narrow }: { el: BoardEl; timing: Timing | null; narrow: boolean }) {
  const [box, ownW] = useBoxWidth<HTMLDivElement>();
  const colW = useContext(BoardColumnWidth);
  const boxW = colW || ownW;
  // Width in 40 px steps, so small resizes don't redraw the diagram.
  const fitW = boxW ? Math.floor(boxW / 40) * 40 : 0;
  const layout = useMemo(
    () => layoutDiagram({ nodes: el.nodes ?? [], edges: el.edges ?? [] }, { narrow, maxWidth: fitW || undefined }),
    [el.nodes, el.edges, narrow, fitW],
  );
  if (!layout.nodes.length) return <div ref={box} />;
  const nodeT = timing ? spread({ delay: timing.delay, duration: timing.duration * (layout.edges.length ? 0.6 : 1) }, layout.nodes.map(() => 1), 0.15) : [];
  const edgeT = timing && layout.edges.length ? spread({ delay: timing.delay + timing.duration * 0.62, duration: timing.duration * 0.38 }, layout.edges.map(() => 1), 0.1) : [];
  const label = [
    (el.nodes ?? []).map((n) => n.label).join(", "),
    ...(el.edges ?? []).map((e) => {
      const f = el.nodes?.find((n) => n.id === e.from)?.label ?? e.from;
      const t = el.nodes?.find((n) => n.id === e.to)?.label ?? e.to;
      return `${f} to ${t}${e.label ? ` (${e.label})` : ""}`;
    }),
  ].join(". ");
  return (
    <div ref={box} className="w-full" data-wb-diagram>
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="img"
        aria-label={`Diagram: ${label}`}
        className="block h-auto w-full"
        style={{ maxWidth: Math.round(layout.width * 1.12) }}
      >
        {layout.edges.map((e, i) => {
          const t = edgeT[i] ?? null;
          const shaft = t ? { delay: t.delay, duration: t.duration * 0.75 } : null;
          const head = t ? { delay: t.delay + t.duration * 0.72, duration: t.duration * 0.28 } : null;
          const a1 = anim(shaft, "wb-draw");
          const a2 = anim(head, "wb-draw");
          const a3 = anim(head, "wb-fade");
          return (
            <g key={`e${i}`} stroke="#254341" fill="none" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <path d={e.d} pathLength={1} className={a1.className} style={{ strokeDasharray: 1, ...a1.style }} />
              <path d={e.head} pathLength={1} className={a2.className} style={{ strokeDasharray: 1, ...a2.style }} />
              {e.label && (
                <text
                  x={e.labelX}
                  y={e.labelY}
                  textAnchor="middle"
                  stroke="#fffefa"
                  strokeWidth={5}
                  paintOrder="stroke"
                  fill="#4f784f"
                  className={a3.className}
                  style={{ fontFamily: "var(--font-hand)", fontSize: DIAGRAM_FONT * 0.82, fontWeight: 700, ...a3.style }}
                >
                  {e.label}
                </text>
              )}
            </g>
          );
        })}
        {layout.nodes.map((n, i) => {
          const t = nodeT[i] ?? null;
          const box = t ? { delay: t.delay, duration: t.duration * 0.7 } : null;
          const txt = t ? { delay: t.delay + t.duration * 0.55, duration: t.duration * 0.45 } : null;
          const ab = anim(box, "wb-draw");
          const af = anim(box, "wb-fade");
          const at = anim(txt, "wb-fade");
          const d = roughRect(n.x, n.y, n.w, n.h, n.id);
          const lh = DIAGRAM_FONT * 1.08;
          const top = n.y + n.h / 2 - ((n.lines.length - 1) * lh) / 2;
          return (
            <g key={n.id}>
              <rect x={n.x + 3} y={n.y + 4} width={n.w} height={n.h} rx={10} fill={i % 2 ? "#e5eddf" : "#eef7d0"} className={af.className} style={af.style} />
              <path d={d} pathLength={1} fill="none" stroke="#102b2b" strokeWidth={2.2} strokeLinecap="round" className={ab.className} style={{ strokeDasharray: 1, ...ab.style }} />
              <text
                textAnchor="middle"
                fill="#102b2b"
                className={at.className}
                style={{ fontFamily: "var(--font-hand)", fontSize: DIAGRAM_FONT, fontWeight: 700, ...at.style }}
              >
                {n.lines.map((l, k) => (
                  <tspan key={k} x={n.x + n.w / 2} y={top + k * lh} dominantBaseline="central">
                    {l}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** One element on the board. `timing` null = already written. */
export const BoardItem = memo(function BoardItem({
  el,
  timing,
  marks,
  narrow,
  question,
}: {
  el: BoardEl;
  timing: Timing | null;
  marks?: MarkSpec[];
  narrow: boolean;
  question?: boolean;
}) {
  switch (el.type) {
    case "heading": {
      const text = el.text ?? "";
      const swash = timing ? { delay: timing.delay + timing.duration * 0.8, duration: 520 } : null;
      const a = anim(swash, "wb-draw");
      return (
        <Frame el={el} marks={marks}>
          <span className="relative isolate inline-block pt-1 font-display text-[1.55rem] font-bold leading-[1.18] tracking-[-0.02em] text-ink sm:text-[1.85rem]">
            <svg aria-hidden="true" className="absolute -bottom-1.5 left-[-2px] -z-10 h-[0.38em] w-[calc(100%+4px)] overflow-visible" viewBox="0 0 100 10" preserveAspectRatio="none">
              <path
                d="M1 6.5 Q30 4 52 6 T99 5"
                pathLength={1}
                fill="none"
                stroke="#d5f07b"
                strokeOpacity={0.32}
                strokeWidth={7}
                strokeLinecap="round"
                className={a.className}
                style={{ strokeDasharray: 1, ...a.style }}
              />
            </svg>
            <HandText text={text} timing={timing} />
          </span>
        </Frame>
      );
    }
    case "math":
      return (
        <Frame el={el} marks={marks}>
          <span className="block max-w-full overflow-x-auto overflow-y-hidden px-1 py-0.5 text-[1.25rem] text-ink sm:text-[1.4rem]" data-wb-math>
            <MathBlock latex={el.latex || el.text || ""} timing={timing} />
          </span>
        </Frame>
      );
    case "list": {
      const items = el.items ?? [];
      const parts = timing ? spread(timing, items.map((t) => t.length + 10), 0.1) : [];
      return (
        <Frame el={el} marks={marks} block>
          <ol className="space-y-2.5 text-[16px] leading-relaxed text-ink sm:text-[17px]">
            {items.map((it, i) => {
              const t = parts[i] ?? null;
              const dot = anim(t ? { delay: t.delay, duration: Math.min(260, t.duration * 0.25) } : null, "wb-pop");
              const text = t ? { delay: t.delay + Math.min(200, t.duration * 0.2), duration: t.duration * 0.8 } : null;
              const pill = anim(text, "wb-wipe");
              return (
                <li key={i} className="flex items-baseline gap-2.5">
                  <span aria-hidden="true" className={cn("w-5 shrink-0 text-right font-mono text-[13px] font-semibold text-ink-3", dot.className)} style={dot.style}>
                    {i + 1}.
                  </span>
                  <span className={cn("inline rounded-[5px] bg-lime/80 px-2 py-0.5 font-medium text-ink box-decoration-clone", pill.className)} style={pill.style}>
                    <HandText text={it} timing={null} />
                  </span>
                </li>
              );
            })}
          </ol>
        </Frame>
      );
    }
    case "table": {
      const rows = el.rows ?? [];
      const parts = timing ? spread(timing, rows.map((r) => r.join("").length + 12), 0.08) : [];
      return (
        <Frame el={el} marks={marks} block>
          <div className="max-w-full overflow-x-auto rounded-xl border border-line bg-paper shadow-[var(--shadow-soft)]">
            <table className="w-full min-w-[260px] border-collapse text-[15px] leading-snug text-ink sm:text-[15.5px]">
              <tbody>
                {rows.map((r, ri) => {
                  const a = anim(parts[ri] ?? null, "wb-wipe");
                  return (
                    <tr key={ri}>
                      {r.map((c, ci) => {
                        const Cell = ri === 0 ? "th" : "td";
                        return (
                          <Cell
                            key={ci}
                            scope={ri === 0 ? "col" : undefined}
                            className={cn(
                              "border-line/80 px-3.5 py-2.5 text-left align-top",
                              ri === 0 ? "border-b bg-sage/45 font-semibold text-ink" : ri < rows.length - 1 && "border-b",
                              ci > 0 && "border-l",
                              a.className,
                            )}
                            style={a.style}
                          >
                            {c}
                          </Cell>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Frame>
      );
    }
    case "diagram":
      return (
        <Frame el={el} marks={marks} block>
          <Diagram el={el} timing={timing} narrow={narrow} />
        </Frame>
      );
    case "model3d": {
      const a = anim(timing ? { delay: timing.delay, duration: 500 } : null, "wb-pop");
      return (
        <Frame el={el} marks={marks} block>
          <div className={cn("max-w-[40rem]", a.className)} style={a.style}>
            <Model3D model={el.model ?? ""} caption={el.text} />
          </div>
        </Frame>
      );
    }
    case "note": {
      const a = anim(timing ? { delay: timing.delay, duration: Math.min(420, timing.duration * 0.3) } : null, "wb-pop");
      const text = timing ? { delay: timing.delay + Math.min(300, timing.duration * 0.2), duration: timing.duration * 0.8 } : null;
      return (
        <Frame el={el} marks={marks}>
          <span
            className={cn(
              "inline-block max-w-[36rem] rounded-2xl border px-4 py-3.5 shadow-[var(--shadow-soft)]",
              question
                ? "border-sky/30 bg-sky/[0.08]"
                : "border-line bg-paper shadow-[var(--shadow-soft)]",
              a.className,
            )}
            style={a.style}
          >
            <span className={cn("mb-2 flex items-center gap-2 font-sans text-[11px] font-semibold uppercase tracking-wider", question ? "text-ink-2" : "text-moss")}>
              <span className={cn("grid size-5 shrink-0 place-items-center rounded-md", question ? "bg-sky/35 text-ink" : "bg-lime text-ink")}>
                {question ? <HelpCircle className="size-3" strokeWidth={1.8} /> : <Lightbulb className="size-3" strokeWidth={1.8} />}
              </span>
              {question ? "You asked" : "Key takeaway"}
            </span>
            <span className="block text-[16px] leading-relaxed text-ink sm:text-[17px]">
              <HandText text={el.text ?? ""} timing={text} />
            </span>
          </span>
        </Frame>
      );
    }
    default:
      return (
        <Frame el={el} marks={marks}>
          <span className="block text-[17px] leading-[1.6] text-ink sm:text-[18px]">
            <HandText text={el.text ?? ""} timing={timing} />
          </span>
        </Frame>
      );
  }
});

/** Section title written at the start of a part when the lesson doesn't write its own heading. */
export function SectionTitle({ n, title, timing, showTitle, divider = n > 0 }: { n: number; title: string; timing: Timing | null; showTitle: boolean; divider?: boolean }) {
  const line = anim(timing ? { delay: timing.delay, duration: 500 } : null, "wb-draw");
  const tag = anim(timing ? { delay: timing.delay, duration: 300 } : null, "wb-fade");
  return (
    <div className={cn(divider ? "pt-3" : "pt-0")} aria-hidden={!showTitle}>
      {divider && (
        <svg aria-hidden="true" className="mb-4 h-3 w-full" viewBox="0 0 400 12" preserveAspectRatio="none">
          <path
            d="M2 7 Q50 2 100 6 T200 6 T300 6 T398 5"
            pathLength={1}
            fill="none"
            stroke="#d6e2cd"
            strokeWidth={1.5}
            strokeLinecap="round"
            className={line.className}
            style={{ strokeDasharray: 1, ...line.style }}
          />
        </svg>
      )}
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border border-line bg-sage/65 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-2",
          tag.className,
        )}
        style={tag.style}
      >
        <span className="size-1.5 rounded-full bg-moss" aria-hidden="true" />
        Part {n + 1}
      </span>
      {showTitle && (
        <h3 className="mt-2.5 font-display text-[1.55rem] font-bold leading-[1.18] tracking-[-0.02em] text-ink sm:text-[1.85rem]">
          <HandText text={title} timing={timing ? { delay: timing.delay + 100, duration: Math.min(560, 120 + title.length * 28) } : null} />
        </h3>
      )}
    </div>
  );
}

export const BOARD_CSS = `
.wb-board {
  background-color: var(--color-cream);
  background-image:
    radial-gradient(circle at 50% 0%, rgb(213 240 123 / 0.16), transparent 50%),
    radial-gradient(rgb(16 43 43 / 0.085) 1px, transparent 1px);
  background-size: 100% 100%, 24px 24px;
  background-position: 0 0, 12px 12px;
  background-attachment: local;
}
.wb-stage {
  background-color: var(--color-cream);
  background-image: radial-gradient(circle at 50% 0%, rgb(213 240 123 / 0.14), transparent 55%);
}
.wb-sheet {
  background-color: var(--color-paper);
  background-image:
    radial-gradient(circle at 50% 0%, rgb(213 240 123 / 0.12), transparent 45%),
    radial-gradient(rgb(16 43 43 / 0.075) 1px, transparent 1px);
  background-size: 100% 100%, 24px 24px;
  background-position: 0 0, 12px 12px;
  background-attachment: local;
}
.wb-anim { animation-fill-mode: both; animation-iteration-count: 1; }
.wb-word { display: inline-block; }
.wb-wipe { animation-name: wb-wipe; animation-timing-function: cubic-bezier(0.35, 0.1, 0.45, 1); }
.wb-draw { animation-name: wb-draw; animation-timing-function: cubic-bezier(0.45, 0.05, 0.4, 1); }
.wb-fade { animation-name: wb-fade; animation-timing-function: ease-out; }
.wb-pop { animation-name: wb-pop; animation-timing-function: cubic-bezier(0.2, 0.8, 0.2, 1.2); }
@keyframes wb-wipe { from { clip-path: inset(-30% 100% -30% -6%); } to { clip-path: inset(-30% -6% -30% -6%); } }
@keyframes wb-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes wb-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes wb-pop { from { opacity: 0; transform: scale(0.9); } to { opacity: 1; transform: none; } }
@keyframes wb-dot { 0%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-3px); } }
.wb-voice-bar { display: inline-block; width: 3px; height: 16px; border-radius: 999px; transform-origin: center; animation: wb-voice 0.9s ease-in-out infinite; }
@keyframes wb-voice { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
.wb-thinking span { display: inline-block; animation: wb-dot 1.1s ease-in-out infinite; }
.wb-paused .wb-anim, .wb-paused .wb-anim * { animation-play-state: paused !important; }
.wb-math { margin: 0.2em 0; line-height: 1.5; }
.wb-math .katex { color: var(--color-ink); white-space: normal; }
.wb-math .katex-base { margin-bottom: 0.2em; }
@media (prefers-reduced-motion: reduce) {
  .wb-anim, .wb-thinking span, .wb-voice-bar { animation: none !important; }
}
`;
