"use client";
import { memo, useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { cn } from "@/components/ui";
import { chunkTime, clock, collapseSpace, mergeRanges, textHighlightRange } from "../lib";
import type { Chunk, DocKind, Highlight } from "../types";
import { HL_COLOR } from "./Overlay";
import { ReadText } from "./ReadText";

export interface TextPageGroup {
  pageNo: number;
  chunks: Chunk[];
}

/** Clean reading pages for documents without page geometry (Word, slides, text, web). */
export const TextPage = memo(function TextPage({
  group,
  kind,
  fontScale,
  highlights,
  flashChunk,
  flashKey,
  readingChunk,
  nowChunk,
  onSeek,
}: {
  group: TextPageGroup;
  kind: DocKind;
  fontScale: number;
  highlights: Highlight[];
  flashChunk?: string | null;
  flashKey?: number;
  readingChunk?: string | null;
  /** Videos: the paragraph being said in the video right now. */
  nowChunk?: string | null;
  /** Videos: play from a paragraph's moment. */
  onSeek?: (t: number) => void;
}) {
  const startT = kind === "video" ? group.chunks.map(chunkTime).find((t) => t !== undefined) : undefined;
  const label =
    kind === "pptx" ? `Slide ${group.pageNo}` : kind === "video" ? `Part ${group.pageNo}${startT !== undefined ? ` · from ${clock(startT)}` : ""}` : `Page ${group.pageNo}`;
  return (
    <section
      data-page={group.pageNo}
      id={`page-${group.pageNo}`}
      aria-label={label}
      className="relative mx-auto w-full max-w-[720px] rounded-2xl border border-line bg-white px-5 py-6 shadow-[0_1px_2px_rgb(16_43_43/0.06)] sm:px-9 sm:py-8"
      style={{ fontSize: `${fontScale}rem` }}
    >
      <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
        <span>{label}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
      {group.chunks.length === 0 && <p className="text-[0.9em] italic text-muted">This {kind === "pptx" ? "slide" : "page"} has no text.</p>}
      {group.chunks.map((c) => (
        <Paragraph
          key={c.id}
          chunk={c}
          highlights={highlights}
          flash={flashChunk === String(c.id)}
          flashKey={flashKey}
          reading={readingChunk === String(c.id)}
          now={nowChunk === String(c.id)}
          onSeek={onSeek}
          rich={kind === "image"}
        />
      ))}
    </section>
  );
});

function Paragraph({
  chunk,
  highlights,
  flash,
  flashKey,
  reading,
  now,
  onSeek,
  rich,
}: {
  chunk: Chunk;
  highlights: Highlight[];
  flash: boolean;
  flashKey?: number;
  reading: boolean;
  now?: boolean;
  onSeek?: (t: number) => void;
  /** Text read from a photo: drawn as markdown with tables and formulas. */
  rich?: boolean;
}) {
  const t = onSeek ? chunkTime(chunk) : undefined;
  const text = useMemo(() => collapseSpace(chunk.text), [chunk.text]);
  const segments = useMemo(() => {
    const ranges: { r: [number, number]; color: Highlight["color"] }[] = [];
    for (const h of highlights) {
      const r = textHighlightRange(text, h.text);
      if (r) ranges.push({ r, color: h.color });
    }
    if (!ranges.length) return null;
    const merged = mergeRanges(ranges.map((x) => x.r));
    const out: { t: string; mark: Highlight["color"] | null }[] = [];
    let pos = 0;
    for (const [s, e] of merged) {
      if (s > pos) out.push({ t: text.slice(pos, s), mark: null });
      const color = ranges.find((x) => x.r[0] <= s && x.r[1] >= s)?.color ?? "lime";
      out.push({ t: text.slice(s, e), mark: color });
      pos = e;
    }
    if (pos < text.length) out.push({ t: text.slice(pos), mark: null });
    return out;
  }, [text, highlights]);

  const isHeading = Boolean(chunk.heading && collapseSpace(chunk.heading) === text);
  if (rich && !isHeading) {
    // Highlights can't be marked word by word inside a table or formula, so the paragraph shows its colour.
    const hl = segments?.find((s) => s.mark)?.mark ?? null;
    return (
      <div
        key={flash ? `f-${flashKey}` : "p"}
        id={`para-${chunk.id}`}
        data-chunk={String(chunk.id)}
        className={cn(
          "-mx-1.5 mb-3 scroll-mt-24 rounded px-1.5 text-[1em] leading-[1.7] text-ink-2 transition-colors",
          hl && HL_COLOR[hl],
          flash && "cite-highlight",
          reading && "bg-sky/30 ring-1 ring-sky/60",
        )}
      >
        <ReadText text={chunk.text} />
      </div>
    );
  }
  const Tag = isHeading ? "h3" : "p";
  return (
    <Tag
      key={flash ? `f-${flashKey}` : "p"}
      id={`para-${chunk.id}`}
      data-chunk={String(chunk.id)}
      className={cn(
        "-mx-1.5 scroll-mt-24 rounded px-1.5 transition-colors",
        isHeading ? "mb-2 mt-4 font-display text-[1.15em] font-bold leading-snug first:mt-0" : "mb-3 text-[1em] leading-[1.7] text-ink-2",
        flash && "cite-highlight",
        reading && "bg-sky/30 ring-1 ring-sky/60",
        now && "bg-lime/30",
      )}
      data-now={now ? "true" : undefined}
    >
      {t !== undefined && (
        <button
          type="button"
          onClick={() => onSeek?.(t)}
          data-seek={t}
          aria-label={`Play from ${clock(t)}`}
          className="mr-2 inline-flex select-none items-center rounded-md bg-sage px-1.5 py-0.5 align-[0.1em] text-[0.75em] font-bold tabular-nums text-moss hover:bg-lime"
        >
          {clock(t)}
        </button>
      )}
      {segments
        ? segments.map((s, i) =>
            s.mark ? (
              <mark key={i} className={cn("rounded-[2px] text-inherit", HL_COLOR[s.mark])}>
                {s.t}
              </mark>
            ) : (
              <span key={i}>{s.t}</span>
            ),
          )
        : text}
    </Tag>
  );
}

export function WebSourceBar({ url }: { url: string }) {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* keep raw */
  }
  return (
    <div className="mx-auto mb-3 flex w-full max-w-[720px] items-center gap-2 rounded-xl bg-sage/70 px-3 py-2 text-[13px] text-ink-3">
      <span className="shrink-0 font-semibold">From the web:</span>
      <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-moss underline-offset-2 hover:underline">
        <span className="truncate">{host}</span>
        <ExternalLink className="size-3.5 shrink-0" />
      </a>
    </div>
  );
}
