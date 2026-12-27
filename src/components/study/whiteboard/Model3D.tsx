"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Box, Loader2, RotateCcw, Tag, ZoomIn, ZoomOut } from "lucide-react";
import { modelSpec } from "@/lib/models3d/catalog";
import type { ModelView } from "@/lib/models3d/render";
import { cn } from "@/components/ui";

type LabelPos = { name: string; x: number; y: number; behind: boolean };

function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * A 3D model on the board that the student can turn (drag or arrow keys) and zoom (pinch, wheel or + and -).
 * three.js is only downloaded when a model scrolls into view, and the drawing stops while it is off screen.
 * The parts are also listed as text, so the model makes sense without seeing it.
 */
export function Model3D({ model, caption }: { model: string; caption?: string }) {
  const spec = useMemo(() => modelSpec(model), [model]);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<ModelView | null>(null);
  const [state, setState] = useState<"waiting" | "loading" | "ready" | "nowebgl" | "failed">("waiting");
  const [labels, setLabels] = useState<LabelPos[]>([]);
  const [showLabels, setShowLabels] = useState(true);

  useEffect(() => {
    const el = wrap.current;
    if (!el || !spec) return;
    let disposed = false;
    let started = false;
    const start = async () => {
      if (started) return;
      started = true;
      if (!webglAvailable()) return setState("nowebgl");
      setState("loading");
      try {
        const { mountModel } = await import("@/lib/models3d/render");
        if (disposed || !canvas.current) return;
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        const v = mountModel(canvas.current, spec, { reducedMotion: reduced });
        let last = 0;
        v.onFrame((ls) => {
          const now = performance.now();
          if (now - last < 50) return; // labels don't need 60 updates a second
          last = now;
          setLabels(ls);
        });
        view.current = v;
        setState("ready");
      } catch {
        if (!disposed) setState("failed");
      }
    };
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) void start();
        view.current?.setRunning(e.isIntersecting);
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => {
      disposed = true;
      io.disconnect();
      view.current?.dispose();
      view.current = null;
    };
  }, [spec]);

  if (!spec) return null;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const v = view.current;
    if (!v) return;
    const step = 0.12;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => v.rotateBy(-step, 0),
      ArrowRight: () => v.rotateBy(step, 0),
      ArrowUp: () => v.rotateBy(0, -step),
      ArrowDown: () => v.rotateBy(0, step),
      "+": () => v.zoomBy(0.85),
      "=": () => v.zoomBy(0.85),
      "-": () => v.zoomBy(1.18),
      "0": () => v.reset(),
    };
    const f = keys[e.key];
    if (f) {
      // Keep the lesson's own arrow-key shortcuts from firing while the model has focus.
      e.preventDefault();
      e.stopPropagation();
      f();
    }
  };

  return (
    <figure className="wb-model overflow-hidden rounded-2xl border border-line bg-paper shadow-[var(--shadow-soft)]">
      <div className="flex items-center gap-2 border-b border-line/80 bg-cream/80 px-3 py-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-lime text-ink" aria-hidden>
          <Box className="size-3.5" strokeWidth={1.75} />
        </span>
        <figcaption className="min-w-0 flex-1 truncate text-[13.5px] font-semibold tracking-[-0.01em] text-ink">{caption || spec.title}</figcaption>
        <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-line bg-paper p-0.5">
          <button
            type="button"
            onClick={() => view.current?.zoomBy(0.85)}
            aria-label="Zoom in"
            title="Zoom in (+)"
            className="grid size-8 place-items-center rounded-lg text-muted transition hover:bg-sage/70 hover:text-ink active:scale-95 sm:size-7"
          >
            <ZoomIn className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => view.current?.zoomBy(1.18)}
            aria-label="Zoom out"
            title="Zoom out (-)"
            className="grid size-8 place-items-center rounded-lg text-muted transition hover:bg-sage/70 hover:text-ink active:scale-95 sm:size-7"
          >
            <ZoomOut className="size-3.5" strokeWidth={1.75} />
          </button>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          <button
            type="button"
            onClick={() => setShowLabels((v) => !v)}
            aria-pressed={showLabels}
            aria-label={showLabels ? "Hide labels" : "Show labels"}
            title={showLabels ? "Hide labels" : "Show labels"}
            className={cn(
              "grid size-8 place-items-center rounded-lg transition active:scale-95 sm:size-7",
              showLabels ? "bg-lime text-ink" : "text-muted hover:bg-sage/70 hover:text-ink",
            )}
          >
            <Tag className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => view.current?.reset()}
            aria-label="Reset the view"
            title="Reset view (0)"
            className="grid size-8 place-items-center rounded-lg text-muted transition hover:bg-sage/70 hover:text-ink active:scale-95 sm:size-7"
          >
            <RotateCcw className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div
        ref={wrap}
        tabIndex={0}
        onKeyDown={onKey}
        role="application"
        aria-roledescription="3D model"
        aria-label={`${spec.title}. Drag or use the arrow keys to turn it, plus and minus to zoom, 0 to reset.`}
        className="relative aspect-[16/10] touch-none bg-[radial-gradient(circle_at_50%_38%,#fffefa_0%,#f6f5ed_68%,#e5eddf_100%)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-moss"
      >
        <canvas ref={canvas} className="absolute inset-0 size-full cursor-grab active:cursor-grabbing" />
        {state === "ready" && showLabels && (
          <div className="pointer-events-none absolute inset-0" aria-hidden>
            {labels.map((l) =>
              l.behind ? null : (
                <span
                  key={l.name}
                  className="absolute -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-ink/90 px-2 py-0.5 text-[10.5px] font-semibold tracking-wide text-paper shadow-sm ring-1 ring-paper/15 backdrop-blur-xs"
                  style={{ left: l.x, top: l.y }}
                >
                  {l.name}
                </span>
              ),
            )}
          </div>
        )}
        {(state === "waiting" || state === "loading") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[12.5px] font-medium text-muted" role="status">
            <span className="grid size-9 place-items-center rounded-xl bg-paper text-ink ring-1 ring-line">
              <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
            </span>
            Preparing 3D model…
          </div>
        )}
        {(state === "nowebgl" || state === "failed") && (
          <div className="absolute inset-0 grid place-items-center p-4 text-center text-[12.5px] text-muted" role="status">
            This device can&apos;t show 3D here. The parts are listed below.
          </div>
        )}
        {state === "ready" && (
          <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full border border-line bg-paper/90 px-2.5 py-0.5 text-[10.5px] font-medium text-ink-2 backdrop-blur-sm">
            Drag to turn · Scroll to zoom
          </span>
        )}
      </div>
      <dl className="grid gap-x-5 gap-y-1.5 border-t border-line/80 bg-cream/70 px-3.5 py-3 text-[12.5px] sm:grid-cols-2">
        {spec.parts.map((p) => (
          <div key={p.name} className="flex items-baseline gap-1.5">
            <span className="mt-1 size-1.5 shrink-0 rounded-full bg-moss" aria-hidden />
            <dt className="shrink-0 font-semibold text-ink">{p.name}:</dt>
            <dd className="text-muted">{p.text}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}
