"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AArrowDown,
  AArrowUp,
  Highlighter,
  MessageCircleQuestion,
  Minus,
  MoveHorizontal,
  Pause,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { api } from "@/lib/client/api";
import { cn, Spinner } from "@/components/ui";
import { chunkTime, collapseSpace, currentPageFrom, groupRectsByPage, textHighlightRange, type Box } from "../lib";
import type { Chunk, DocumentInfo, Highlight, JumpTarget, PageInfo, Rect } from "../types";
import { PdfPage, usePdf } from "./PdfPages";
import { TextPage, WebSourceBar, type TextPageGroup } from "./TextPages";
import { useReadAloud } from "./useReadAloud";
import { VideoPlayer, videoIdFrom, type VideoMeta, type VideoPlayerHandle } from "./VideoPlayer";

const NO_HL: Highlight[] = [];
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Flash {
  pageNo: number;
  chunkId: string | null;
  rects: Rect[];
  key: number;
}

interface SelState {
  text: string;
  x: number;
  y: number;
  below: boolean;
}

export interface DocViewerProps {
  doc: DocumentInfo;
  pages: PageInfo[];
  chunks: Chunk[];
  highlights: Highlight[];
  refreshHighlights: () => void;
  jump: JumpTarget | null;
  initialPage: number | null;
  /** With initialPage: the cited paragraph to scroll to and light up. */
  initialChunk?: string | null;
  speechLang: string;
  onAsk: (selection: string, question?: string) => void;
}

export function DocViewer({ doc, pages, chunks, highlights, refreshHighlights, jump, initialPage, initialChunk, speechLang, onAsk }: DocViewerProps) {
  const isPdf = doc.kind === "pdf";
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [fontScale, setFontScale] = useState(1.0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [sel, setSel] = useState<SelState | null>(null);
  const [showHighlights, setShowHighlights] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { pdf, error: pdfError } = usePdf(isPdf ? `/api/documents/${doc.id}/file` : null);

  /* ---------- video ---------- */
  const videoId = doc.kind === "video" ? videoIdFrom(doc.sourceUrl) : null;
  const player = useRef<VideoPlayerHandle>(null);
  const [videoMeta, setVideoMeta] = useState<VideoMeta | null>(null);
  const [videoNow, setVideoNow] = useState<number | null>(null);
  useEffect(() => {
    if (!videoId || doc.status !== "ready") return;
    let gone = false;
    fetch(`/api/documents/${doc.id}/file`, { credentials: "same-origin" })
      .then((r) => (r.ok && /json/.test(r.headers.get("content-type") ?? "") ? r.json() : null))
      .then((m) => !gone && m && setVideoMeta(m as VideoMeta))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [videoId, doc.id, doc.status]);
  const timedChunks = useMemo(
    () => (videoId ? chunks.map((c) => ({ id: String(c.id), t: chunkTime(c) })).filter((x): x is { id: string; t: number } => x.t !== undefined).sort((a, b) => a.t - b.t) : []),
    [videoId, chunks],
  );
  // The paragraph being said now, so the transcript follows the video.
  const nowChunk = useMemo(() => {
    if (videoNow == null || !timedChunks.length) return null;
    let cur: string | null = null;
    for (const c of timedChunks) if (c.t <= videoNow + 0.5) cur = c.id;
    return cur;
  }, [videoNow, timedChunks]);
  const onSeek = useCallback((t: number) => player.current?.seek(t), []);

  const setScrollNode = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollEl(el);
  }, []);

  /* ---------- page geometry ---------- */
  const [pdfSizes, setPdfSizes] = useState<PageInfo[] | null>(null);
  useEffect(() => {
    // Rare: no page sizes stored for a PDF. Read them from the file.
    if (!isPdf || !pdf || pages.length) return;
    let cancelled = false;
    (async () => {
      const out: PageInfo[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const p = await pdf.getPage(i);
        const v = p.getViewport({ scale: 1 });
        out.push({ pageNo: i, width: v.width, height: v.height });
      }
      if (!cancelled) setPdfSizes(out);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isPdf, pdf, pages.length]);
  const pdfPages = useMemo(() => (pages.length ? pages : (pdfSizes ?? [])), [pages, pdfSizes]);
  const maxWidth = useMemo(() => Math.max(1, ...pdfPages.map((p) => p.width)), [pdfPages]);

  useEffect(() => {
    if (!scrollEl) return;
    // Ignore 0 (the pane is hidden on phones while the Learn panel shows).
    const ro = new ResizeObserver((entries) => {
      const w = entries[0].contentRect.width;
      if (w > 0) setWidth(w);
    });
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [scrollEl]);

  const fitScale = width > 0 ? Math.round(((width - (width < 640 ? 16 : 48)) / maxWidth) * 100) / 100 : 1;
  const scale = Math.min(4, Math.max(0.3, zoom === "fit" ? fitScale : zoom));

  const textGroups: TextPageGroup[] = useMemo(() => {
    if (isPdf) return [];
    const byPage = new Map<number, Chunk[]>();
    for (const c of chunks) {
      const list = byPage.get(c.pageNo) ?? [];
      list.push(c);
      byPage.set(c.pageNo, list);
    }
    const nums = new Set<number>([...pages.map((p) => p.pageNo), ...byPage.keys()]);
    return [...nums].sort((a, b) => a - b).map((pageNo) => ({ pageNo, chunks: byPage.get(pageNo) ?? [] }));
  }, [isPdf, chunks, pages]);

  const pageNumbers = useMemo(() => (isPdf ? pdfPages.map((p) => p.pageNo) : textGroups.map((g) => g.pageNo)), [isPdf, pdfPages, textGroups]);
  const pageCount = pageNumbers.length || doc.pageCount || 0;

  const highlightsByPage = useMemo(() => {
    const m = new Map<number, Highlight[]>();
    for (const h of highlights) {
      const list = m.get(h.pageNo) ?? [];
      list.push(h);
      m.set(h.pageNo, list);
    }
    return m;
  }, [highlights]);

  const chunkById = useMemo(() => new Map(chunks.map((c) => [String(c.id), c])), [chunks]);

  /* ---------- scrolling ---------- */
  const anchor = useRef<{ pageNo: number; frac: number } | null>(null);
  const pageEl = (n: number) => scrollRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`) ?? null;

  const measure = useCallback(() => {
    const root = scrollRef.current;
    if (!root) return;
    const top = root.getBoundingClientRect().top;
    const list = [...root.querySelectorAll<HTMLElement>("[data-page]")].map((el) => {
      const r = el.getBoundingClientRect();
      return { pageNo: Number(el.dataset.page), top: r.top - top, bottom: r.bottom - top, height: r.height };
    });
    const cur = currentPageFrom(list, 0, root.clientHeight);
    if (cur != null) {
      setCurrentPage(cur);
      const p = list.find((x) => x.pageNo === cur);
      if (p && p.height > 0) anchor.current = { pageNo: cur, frac: (0 - p.top) / p.height };
    }
  }, []);

  useEffect(() => {
    const root = scrollEl;
    if (!root) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
      setSel((s) => (s ? null : s));
      // Show the selection toolbar again where the text now is.
      document.dispatchEvent(new Event("selectionchange"));
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    measure();
    return () => {
      root.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [scrollEl, measure]);

  // Keep the reading position when the zoom changes.
  useLayoutEffect(() => {
    const root = scrollRef.current;
    const a = anchor.current;
    if (!root || !a || !isPdf) return;
    const el = pageEl(a.pageNo);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - root.getBoundingClientRect().top;
    root.scrollTop += delta + a.frac * el.offsetHeight;
  }, [scale, isPdf]);

  const scrollToPage = useCallback((n: number, smooth = true, yFrac = 0) => {
    const root = scrollRef.current;
    const el = root?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (!root || !el) return;
    const delta = el.getBoundingClientRect().top - root.getBoundingClientRect().top;
    const offset = yFrac > 0 ? yFrac * el.offsetHeight - root.clientHeight * 0.3 : -12;
    root.scrollTo({ top: Math.max(0, root.scrollTop + delta + offset), behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
  }, []);

  const flashTimer = useRef<number | undefined>(undefined);
  const showFlash = useCallback(
    (f: Omit<Flash, "key">) => {
      window.clearTimeout(flashTimer.current);
      setFlash({ ...f, key: Date.now() });
      // Long enough to find the passage after the scroll ends.
      flashTimer.current = window.setTimeout(() => setFlash(null), 8000);
    },
    [],
  );
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const goTo = useCallback(
    (pageNo: number, chunkId?: string | number | null) => {
      const chunk = chunkId != null ? chunkById.get(String(chunkId)) : undefined;
      if (chunk) {
        if (isPdf && chunk.rects?.length) {
          const top = Math.min(...chunk.rects.map((r) => r.y));
          scrollToPage(chunk.pageNo, true, top);
          showFlash({ pageNo: chunk.pageNo, chunkId: String(chunk.id), rects: chunk.rects });
          return;
        }
        if (!isPdf) {
          const el = document.getElementById(`para-${chunk.id}`);
          if (el) el.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
          else scrollToPage(chunk.pageNo);
          showFlash({ pageNo: chunk.pageNo, chunkId: String(chunk.id), rects: [] });
          // A cited moment of a video plays from there.
          const t = chunkTime(chunk);
          if (videoId && t !== undefined) player.current?.seek(t);
          return;
        }
      }
      scrollToPage(pageNo);
      if (videoId) {
        const first = chunks.filter((c) => c.pageNo === pageNo).map(chunkTime).find((t) => t !== undefined);
        if (first !== undefined) player.current?.seek(first);
      }
    },
    [chunkById, isPdf, scrollToPage, showFlash, videoId, chunks],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a jump request from the Learn panel
    if (jump) goTo(jump.pageNo, jump.chunkId);
  }, [jump, goTo]);

  // Deep link ?page=N once the pages exist.
  const didInitial = useRef(false);
  useEffect(() => {
    if (didInitial.current || !initialPage || !pageNumbers.length) return;
    if (initialChunk && !chunkById.has(String(initialChunk)) && !chunks.length) return; // wait for the paragraphs
    didInitial.current = true;
    if (initialChunk && chunkById.has(String(initialChunk))) {
      // Two frames: the pages must be laid out before the paragraph can be scrolled to.
      requestAnimationFrame(() => requestAnimationFrame(() => goTo(initialPage, initialChunk)));
      return;
    }
    requestAnimationFrame(() => scrollToPage(Math.min(initialPage, pageNumbers[pageNumbers.length - 1]), false));
  }, [initialPage, initialChunk, chunkById, chunks.length, pageNumbers, scrollToPage, goTo]);

  /* ---------- read aloud ---------- */
  const reader = useReadAloud(chunks, speechLang);
  const readingChunk = reader.current;
  useEffect(() => {
    if (!readingChunk) return;
    const root = scrollRef.current;
    if (!root) return;
    if (isPdf) {
      const el = pageEl(readingChunk.pageNo);
      if (!el) return;
      const y = readingChunk.rects?.length ? Math.min(...readingChunk.rects.map((r) => r.y)) : 0;
      const abs = el.getBoundingClientRect().top - root.getBoundingClientRect().top + y * el.offsetHeight;
      if (abs < 0 || abs > root.clientHeight * 0.8) scrollToPage(readingChunk.pageNo, true, y || 0.01);
    } else {
      document.getElementById(`para-${readingChunk.id}`)?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [readingChunk, isPdf, scrollToPage]);

  /* ---------- selection ---------- */
  useEffect(() => {
    let t = 0;
    const update = () => {
      const root = scrollRef.current;
      const s = window.getSelection();
      if (!root || !s || s.isCollapsed || !s.rangeCount) return setSel(null);
      const range = s.getRangeAt(0);
      if (!root.contains(range.commonAncestorContainer)) return setSel(null);
      const text = s.toString().replace(/\s+/g, " ").trim();
      if (text.length < 2) return setSel(null);
      const r = range.getBoundingClientRect();
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      const below = coarse || r.top < 120;
      const x = Math.min(window.innerWidth - 150, Math.max(150, r.left + r.width / 2));
      setSel({ text: text.slice(0, 3000), x, y: below ? r.bottom + 10 : r.top - 10, below });
    };
    const onChange = () => {
      window.clearTimeout(t);
      t = window.setTimeout(update, 180);
    };
    document.addEventListener("selectionchange", onChange);
    return () => {
      document.removeEventListener("selectionchange", onChange);
      window.clearTimeout(t);
    };
  }, []);

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSel(null);
  };

  const flashNote = (msg: string) => {
    setNote(msg);
    window.setTimeout(() => setNote(null), 2600);
  };

  const saveHighlight = async () => {
    const s = window.getSelection();
    const root = scrollRef.current;
    if (!s || !s.rangeCount || !root) return;
    const range = s.getRangeAt(0);
    const text = s.toString().replace(/\s+/g, " ").trim().slice(0, 5000);
    if (!text) return;
    setSaving(true);
    try {
      if (isPdf) {
        const boxes: Box[] = [...range.getClientRects()].map((r) => ({ left: r.left, top: r.top, width: r.width, height: r.height }));
        const pageBoxes = [...root.querySelectorAll<HTMLElement>("[data-page]")].map((el) => {
          const r = el.getBoundingClientRect();
          return { pageNo: Number(el.dataset.page), box: { left: r.left, top: r.top, width: r.width, height: r.height } };
        });
        const groups = groupRectsByPage(boxes, pageBoxes);
        if (!groups.length) throw new Error("Select text on a page to highlight it.");
        for (const g of groups) await api(`/api/documents/${doc.id}/highlights`, { body: { pageNo: g.pageNo, rects: g.rects.slice(0, 200), text } });
      } else {
        const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
        const pageNo = Number(start?.closest<HTMLElement>("[data-page]")?.dataset.page ?? currentPage);
        await api(`/api/documents/${doc.id}/highlights`, { body: { pageNo, rects: [], text } });
      }
      clearSelection();
      refreshHighlights();
      flashNote("Highlight saved");
    } catch (e) {
      flashNote(e instanceof Error ? e.message : "Could not save the highlight.");
    } finally {
      setSaving(false);
    }
  };

  const ask = (question?: string) => {
    if (!sel) return;
    const text = sel.text;
    clearSelection();
    onAsk(text, question);
  };

  /* ---------- highlights list ---------- */
  const openHighlight = (h: Highlight) => {
    if (isPdf && h.rects.length) {
      const top = Math.min(...h.rects.map((r) => r.y));
      scrollToPage(h.pageNo, true, top);
      showFlash({ pageNo: h.pageNo, chunkId: null, rects: h.rects });
    } else {
      const chunk = chunks.find((c) => c.pageNo === h.pageNo && textHighlightRange(collapseSpace(c.text), h.text));
      if (chunk) goTo(chunk.pageNo, chunk.id);
      else scrollToPage(h.pageNo);
    }
    if (window.matchMedia("(max-width: 640px)").matches) setShowHighlights(false);
  };

  const deleteHighlight = async (id: string) => {
    try {
      await api(`/api/highlights/${id}`, { method: "DELETE" });
      refreshHighlights();
    } catch {
      flashNote("Could not delete that highlight.");
    }
  };

  /* ---------- render ---------- */
  const jumpToInput = () => {
    const n = Number(pageInput);
    setPageInput(null);
    if (Number.isFinite(n) && n >= 1) {
      const target = pageNumbers.includes(n) ? n : pageNumbers.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), pageNumbers[0] ?? 1);
      scrollToPage(target);
    }
  };

  const readingId = readingChunk ? String(readingChunk.id) : null;
  const label = doc.kind === "pptx" ? "Slide" : doc.kind === "video" ? "Part" : "Page";

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-cream/60">
      {/* toolbar */}
      <div className="z-10 flex h-11 shrink-0 items-center gap-1 border-b border-line bg-paper/95 px-2 backdrop-blur sm:gap-1.5 sm:px-3">
        {isPdf ? (
          <>
            <ToolBtn label="Zoom out" onClick={() => setZoom(Math.max(0.3, Math.round((scale / 1.2) * 100) / 100))}>
              <Minus className="size-4" />
            </ToolBtn>
            <button
              type="button"
              onClick={() => setZoom("fit")}
              className={cn("h-8 min-w-12 rounded-lg px-1.5 text-[12px] font-semibold tabular-nums transition hover:bg-sage", zoom === "fit" ? "text-moss" : "text-ink-3")}
              title="Fit to width"
              aria-label={`Zoom ${Math.round(scale * 100)} percent. Fit to width`}
            >
              {zoom === "fit" ? <MoveHorizontal className="mx-auto size-4" /> : `${Math.round(scale * 100)}%`}
            </button>
            <ToolBtn label="Zoom in" onClick={() => setZoom(Math.min(4, Math.round(scale * 1.2 * 100) / 100))}>
              <Plus className="size-4" />
            </ToolBtn>
          </>
        ) : (
          <>
            <ToolBtn label="Smaller text" onClick={() => setFontScale((f) => Math.max(0.8, Math.round((f - 0.1) * 10) / 10))}>
              <AArrowDown className="size-4" />
            </ToolBtn>
            <ToolBtn label="Bigger text" onClick={() => setFontScale((f) => Math.min(1.6, Math.round((f + 0.1) * 10) / 10))}>
              <AArrowUp className="size-4" />
            </ToolBtn>
          </>
        )}
        <span className="mx-1 h-5 w-px bg-line" />
        <form
          className="flex items-center gap-1 text-[12px] text-muted"
          onSubmit={(e) => {
            e.preventDefault();
            jumpToInput();
          }}
        >
          <span className="hidden sm:inline">{label}</span>
          <input
            aria-label={`Go to ${label.toLowerCase()}`}
            inputMode="numeric"
            value={pageInput ?? String(currentPage)}
            onFocus={(e) => {
              setPageInput(String(currentPage));
              e.currentTarget.select();
            }}
            onChange={(e) => setPageInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
            onBlur={jumpToInput}
            className="h-7 w-10 rounded-md border border-line bg-paper text-center text-[12px] font-semibold text-ink tabular-nums outline-none focus:border-moss"
          />
          <span className="tabular-nums">/ {pageCount}</span>
        </form>
        <div className="ml-auto flex items-center gap-1">
          {reader.supported && (
            <>
              {reader.status === "idle" ? (
                <ToolBtn label="Read aloud from this page" onClick={() => reader.start(currentPage)}>
                  <Volume2 className="size-4" />
                </ToolBtn>
              ) : (
                <div className="flex items-center gap-0.5 rounded-lg bg-sky/25 px-0.5">
                  {reader.status === "playing" ? (
                    <ToolBtn label="Pause reading" onClick={reader.pause}>
                      <Pause className="size-4" />
                    </ToolBtn>
                  ) : (
                    <ToolBtn label="Keep reading" onClick={reader.resume}>
                      <Play className="size-4" />
                    </ToolBtn>
                  )}
                  <ToolBtn label="Stop reading" onClick={reader.stop}>
                    <Square className="size-3.5" />
                  </ToolBtn>
                  <select
                    aria-label="Reading speed"
                    value={reader.rate}
                    onChange={(e) => reader.setRate(Number(e.target.value))}
                    className="h-7 rounded-md bg-transparent px-0.5 text-[12px] font-semibold text-ink outline-none"
                  >
                    {[0.75, 1, 1.25, 1.5, 1.75].map((r) => (
                      <option key={r} value={r}>
                        {r}×
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
          <ToolBtn label="My highlights" onClick={() => setShowHighlights((v) => !v)} active={showHighlights}>
            <Highlighter className="size-4" />
            {highlights.length > 0 && <span className="ml-0.5 text-[11px] font-bold tabular-nums">{highlights.length}</span>}
          </ToolBtn>
        </div>
      </div>

      {/* pages */}
      <div ref={setScrollNode} className="scroll-thin relative min-h-0 flex-1 overflow-auto overscroll-contain">
        {isPdf ? (
          pdfError ? (
            <div className="p-8 text-center text-sm text-coral">We couldn&apos;t open this PDF. {pdfError}</div>
          ) : !pdfPages.length ? (
            <div className="grid h-full place-items-center">
              <Spinner />
            </div>
          ) : (
            <div className="flex w-max min-w-full flex-col items-center gap-3 px-2 py-3 sm:gap-4 sm:px-6 sm:py-5">
              {pdfPages.map((p) => (
                <PdfPage
                  key={p.pageNo}
                  pdf={pdf}
                  pageNo={p.pageNo}
                  width={p.width}
                  height={p.height}
                  scale={scale}
                  root={scrollEl}
                  highlights={highlightsByPage.get(p.pageNo) ?? NO_HL}
                  flashRects={flash?.pageNo === p.pageNo ? flash.rects : undefined}
                  flashKey={flash?.pageNo === p.pageNo ? flash.key : undefined}
                  readingRects={readingChunk?.pageNo === p.pageNo ? readingChunk.rects : undefined}
                />
              ))}
            </div>
          )
        ) : (
          <div className="flex flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6">
            {doc.kind === "web" && doc.sourceUrl && <WebSourceBar url={doc.sourceUrl} />}
            {/* A photo of notes: the photo itself above the text read from it. */}
            {doc.kind === "image" && (
              // eslint-disable-next-line @next/next/no-img-element -- a private file served by our own API, sized by the browser
              <img src={`/api/documents/${doc.id}/file`} alt={`Photo: ${doc.title}`} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-xl border border-line object-contain" />
            )}
            {videoId && doc.sourceUrl && <VideoPlayer ref={player} videoId={videoId} title={doc.title} sourceUrl={doc.sourceUrl} meta={videoMeta} onTime={setVideoNow} />}
            {textGroups.length === 0 && <p className="p-8 text-center text-sm text-muted">We found no text in this document.</p>}
            {textGroups.map((g) => (
              <TextPage
                key={g.pageNo}
                group={g}
                kind={doc.kind}
                fontScale={fontScale}
                highlights={highlightsByPage.get(g.pageNo) ?? NO_HL}
                flashChunk={flash?.pageNo === g.pageNo ? flash.chunkId : undefined}
                flashKey={flash?.pageNo === g.pageNo ? flash.key : undefined}
                readingChunk={readingChunk?.pageNo === g.pageNo ? readingId : undefined}
                nowChunk={videoId ? nowChunk : undefined}
                onSeek={videoId ? onSeek : undefined}
              />
            ))}
          </div>
        )}
      </div>

      {/* selection toolbar */}
      {sel && (
        <div
          role="toolbar"
          aria-label="Selected text"
          className="fixed z-50 flex animate-fade-in items-center gap-0.5 rounded-xl bg-ink p-1 text-paper shadow-[var(--shadow-lift)]"
          style={{ left: sel.x, top: sel.y, transform: `translate(-50%, ${sel.below ? "0" : "-100%"})` }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <SelBtn onClick={() => ask()} icon={<MessageCircleQuestion className="size-4 text-lime" />}>
            Ask about this
          </SelBtn>
          <SelBtn onClick={() => ask("Explain this simply")} icon={<Sparkles className="size-4 text-lime" />}>
            Explain simply
          </SelBtn>
          <SelBtn onClick={saveHighlight} icon={saving ? <Spinner className="size-4 text-lime" /> : <Highlighter className="size-4 text-lime" />}>
            Highlight
          </SelBtn>
        </div>
      )}

      {note && (
        <div role="status" className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 animate-rise rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-medium text-paper shadow-[var(--shadow-lift)]">
          {note}
        </div>
      )}

      {/* highlights drawer */}
      {showHighlights && (
        <aside className="absolute inset-y-11 right-0 z-20 flex w-full max-w-[320px] animate-fade-in flex-col border-l border-line bg-paper shadow-[var(--shadow-lift)]" aria-label="My highlights">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-[15px] font-bold">My highlights</h2>
            <button className="rounded-lg p-1.5 text-muted hover:bg-sage" onClick={() => setShowHighlights(false)} aria-label="Close highlights">
              <X className="size-4" />
            </button>
          </div>
          <div className="scroll-thin flex-1 overflow-y-auto p-2">
            {highlights.length === 0 ? (
              <p className="px-3 py-6 text-center text-[13px] leading-relaxed text-muted">Select any text in the document and press Highlight to keep it here.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {highlights.map((h) => (
                  <li key={h.id} className="group flex items-start gap-2 rounded-xl p-2 hover:bg-sage/60">
                    <button className="min-w-0 flex-1 text-left" onClick={() => openHighlight(h)}>
                      <span className="mb-0.5 block text-[11px] font-bold text-moss">
                        {label} {h.pageNo}
                      </span>
                      <span className="line-clamp-3 border-l-[3px] border-lime pl-2 text-[13px] leading-snug text-ink-2">{h.text}</span>
                    </button>
                    <button
                      className="shrink-0 rounded-lg p-1.5 text-muted opacity-70 hover:bg-coral/10 hover:text-coral group-hover:opacity-100"
                      onClick={() => deleteHighlight(h.id)}
                      aria-label="Delete highlight"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

function ToolBtn({ label, onClick, children, active }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cn("inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-1.5 text-ink-3 transition hover:bg-sage hover:text-ink", active && "bg-sage text-ink")}
    >
      {children}
    </button>
  );
}

function SelBtn({ onClick, icon, children }: { onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold hover:bg-ink-3">
      {icon}
      {children}
    </button>
  );
}
