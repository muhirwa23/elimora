"use client";
import { memo, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { Spinner } from "@/components/ui";
import { PageOverlay } from "./Overlay";
import type { Highlight, Rect } from "../types";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

/** Loads pdf.js once, in the browser only. */
export function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((m) => {
      m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return m;
    });
  }
  return pdfjsPromise;
}

/** Opens a PDF from a URL; returns the proxy, an error, or null while loading. */
export function usePdf(url: string | null) {
  const [state, setState] = useState<{ pdf: PDFDocumentProxy | null; error: string | null }>({ pdf: null, error: null });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    let task: { destroy(): Promise<void> } | null = null;
    loadPdfJs()
      .then((pdfjs) => {
        if (cancelled) return null;
        const t = pdfjs.getDocument({ url, withCredentials: true });
        task = t;
        return t.promise;
      })
      .then((d) => {
        if (d && !cancelled) setState({ pdf: d, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ pdf: null, error: e instanceof Error ? e.message : "Could not open the PDF." });
      });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [url]);
  return state;
}

export interface PdfPageProps {
  pdf: PDFDocumentProxy | null;
  pageNo: number;
  /** page size in PDF points (scale 1) */
  width: number;
  height: number;
  scale: number;
  root: HTMLElement | null;
  highlights: Highlight[];
  flashRects?: Rect[];
  flashKey?: number;
  readingRects?: Rect[];
}

const MAX_CANVAS_PIXELS = 16_000_000;

/** One PDF page: renders its canvas and text layer only while near the screen. */
export const PdfPage = memo(function PdfPage({ pdf, pageNo, width, height, scale, root, highlights, flashRects, flashKey, readingRects }: PdfPageProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setNear(entries[0]?.isIntersecting ?? false), { root, rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const textDiv = textRef.current;
    if (!canvas || !textDiv) return;
    if (!near || !pdf) {
      // Free memory for pages far from the screen.
      canvas.width = 0;
      canvas.height = 0;
      textDiv.replaceChildren();
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    let textLayer: { cancel(): void } | null = null;
    const timer = window.setTimeout(async () => {
      try {
        const [pdfjs, page] = await Promise.all([loadPdfJs(), pdf.getPage(pageNo)]);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        let dpr = Math.min(window.devicePixelRatio || 1, 3);
        while (viewport.width * viewport.height * dpr * dpr > MAX_CANVAS_PIXELS && dpr > 1) dpr -= 0.5;
        const off = document.createElement("canvas");
        off.width = Math.floor(viewport.width * dpr);
        off.height = Math.floor(viewport.height * dpr);
        const ctx = off.getContext("2d");
        if (!ctx) return;
        task = page.render({ canvas: off, canvasContext: ctx, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        await task.promise;
        if (cancelled) return;
        // Swap in the finished bitmap at once so zooming doesn't flash white.
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.getContext("2d")?.drawImage(off, 0, 0);
        setRendered(true);
        textDiv.replaceChildren();
        const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
        textLayer = tl;
        await tl.render();
      } catch (e) {
        if (!cancelled && !(e instanceof Error && /cancel/i.test(e.name + e.message))) console.warn("page render failed", pageNo, e);
      }
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
      textLayer?.cancel();
    };
  }, [near, pdf, pageNo, scale]);

  const w = Math.floor(width * scale);
  const h = Math.floor(height * scale);
  return (
    <div
      ref={boxRef}
      data-page={pageNo}
      id={`page-${pageNo}`}
      className="relative mx-auto bg-white shadow-[0_1px_3px_rgb(16_43_43/0.12),0_6px_20px_rgb(16_43_43/0.06)]"
      style={
        {
          width: w,
          height: h,
          "--total-scale-factor": scale,
          "--scale-factor": scale,
          "--scale-round-x": "1px",
          "--scale-round-y": "1px",
        } as React.CSSProperties
      }
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden />
      <div ref={textRef} className="textLayer" />
      <PageOverlay highlights={highlights} flashRects={flashRects} flashKey={flashKey} readingRects={readingRects} />
      {!rendered && near && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner className="size-4 text-line" />
        </div>
      )}
      <span className="sr-only">Page {pageNo}</span>
    </div>
  );
});
