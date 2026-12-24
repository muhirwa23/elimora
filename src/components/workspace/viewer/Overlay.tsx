"use client";
import { memo } from "react";
import { cn } from "@/components/ui";
import type { Highlight, Rect } from "../types";

const HL_COLOR: Record<Highlight["color"], string> = {
  lime: "bg-lime/60",
  mint: "bg-mint/60",
  sky: "bg-sky/50",
  coral: "bg-coral/30",
};

const pct = (r: Rect) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

/** Absolute layer over a PDF page: saved highlights, the cited paragraph flash and the paragraph being read aloud. */
export const PageOverlay = memo(function PageOverlay({
  highlights,
  flashRects,
  flashKey,
  readingRects,
}: {
  highlights: Highlight[];
  flashRects?: Rect[];
  flashKey?: number;
  readingRects?: Rect[];
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[2]" aria-hidden>
      {highlights.map((h) =>
        h.rects.map((r, i) => <span key={`${h.id}-${i}`} className={cn("absolute rounded-[2px] mix-blend-multiply", HL_COLOR[h.color] ?? HL_COLOR.lime)} style={pct(r)} />),
      )}
      {readingRects?.map((r, i) => (
        <span key={`read-${i}`} className="absolute rounded-[3px] bg-sky/35 mix-blend-multiply ring-1 ring-sky/60" style={pct(pad(r))} />
      ))}
      {flashRects?.map((r, i) => (
        <span key={`flash-${flashKey}-${i}`} className="cite-highlight absolute" style={pct(pad(r))} />
      ))}
    </div>
  );
});

/** Grows a rect a touch so the flash doesn't hug the glyphs. */
function pad(r: Rect): Rect {
  const px = 0.004;
  const py = 0.002;
  return { x: Math.max(0, r.x - px), y: Math.max(0, r.y - py), w: Math.min(1, r.w + px * 2), h: Math.min(1, r.h + py * 2) };
}

export { HL_COLOR };
