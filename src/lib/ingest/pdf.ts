import path from "node:path";
import type { ParsedDocument, ParsedPage, Paragraph, Rect } from "./types";

interface Line {
  text: string;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  size: number;
}

interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Joins two pieces of a line, repairing words hyphenated across a line break. */
function joinLines(a: string, b: string): string {
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  return a + " " + b;
}

function linesFromItems(items: PdfTextItem[], pageHeight: number): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  let curBaseline = 0;
  for (const it of items) {
    if (!it.str) {
      if (it.hasEOL && cur) {
        lines.push(cur);
        cur = null;
      }
      continue;
    }
    const size = Math.abs(it.transform[3]) || it.height || 10;
    const x = it.transform[4];
    const baseline = it.transform[5];
    const top = pageHeight - baseline - size * 0.85;
    const bottom = pageHeight - baseline + size * 0.2;
    if (cur && Math.abs(baseline - curBaseline) < size * 0.5) {
      const gap = x - cur.x1;
      cur.text += gap > size * 0.15 && !cur.text.endsWith(" ") && !it.str.startsWith(" ") ? " " + it.str : it.str;
      cur.x1 = Math.max(cur.x1, x + it.width);
      cur.top = Math.min(cur.top, top);
      cur.bottom = Math.max(cur.bottom, bottom);
      cur.size = Math.max(cur.size, size);
    } else {
      if (cur) lines.push(cur);
      cur = { text: it.str, x0: x, x1: x + it.width, top, bottom, size };
      curBaseline = baseline;
    }
    if (it.hasEOL && cur) {
      lines.push(cur);
      cur = null;
    }
  }
  if (cur) lines.push(cur);
  return lines.filter((l) => clean(l.text).length > 0).map((l) => ({ ...l, text: clean(l.text) }));
}

function median(nums: number[]): number {
  if (!nums.length) return 10;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function paragraphsFromLines(lines: Line[], width: number, height: number, bodySize: number): Paragraph[] {
  const paras: Paragraph[] = [];
  let cur: { lines: Line[]; heading: boolean } | null = null;
  const toRect = (l: Line): Rect => ({
    x: Math.max(0, l.x0 / width),
    y: Math.max(0, l.top / height),
    w: Math.min(1, (l.x1 - l.x0) / width),
    h: Math.min(1, (l.bottom - l.top) / height),
  });
  const flush = () => {
    if (!cur) return;
    const text = cur.lines.map((l) => l.text).reduce((a, b) => (a ? joinLines(a, b) : b), "");
    paras.push({ text: clean(text), heading: cur.heading, rects: cur.lines.map(toRect) });
    cur = null;
  };
  for (const line of lines) {
    const isHeading = line.size > bodySize * 1.18 && line.text.length < 140;
    if (!cur) {
      cur = { lines: [line], heading: isHeading };
      continue;
    }
    const prev = cur.lines[cur.lines.length - 1];
    const gap = line.top - prev.bottom;
    const lineH = prev.bottom - prev.top;
    const sameKind = isHeading === cur.heading && Math.abs(line.size - prev.size) < bodySize * 0.15;
    const indentJump = line.x0 - cur.lines[0].x0 > bodySize * 1.5 && cur.lines.length > 1;
    const endsSentence = /[.!?:]$/.test(prev.text);
    const shortPrev = prev.x1 - prev.x0 < (width * 0.55) && endsSentence;
    if (sameKind && gap < lineH * 0.9 && gap > -lineH && !indentJump && !shortPrev) {
      cur.lines.push(line);
    } else {
      flush();
      cur = { lines: [line], heading: isHeading };
    }
  }
  flush();
  return paras.filter((p) => p.text.length > 1);
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedDocument> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const standardFontDataUrl = path.join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts") + path.sep;
  const task = pdfjs.getDocument({
    // pdf.js takes over (detaches) the buffer it is given; a copy keeps the caller's bytes, which a scan still needs.
    data: bytes.slice(),
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl,
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages: ParsedPage[] = [];
  const allLines: { pageNo: number; lines: Line[]; width: number; height: number }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = content.items.filter((i) => "str" in i) as unknown as PdfTextItem[];
    allLines.push({ pageNo: n, lines: linesFromItems(items, vp.height), width: vp.width, height: vp.height });
    page.cleanup();
  }
  const bodySize = median(allLines.flatMap((p) => p.lines.map((l) => Math.round(l.size * 2) / 2)));
  for (const p of allLines) {
    pages.push({ pageNo: p.pageNo, width: p.width, height: p.height, paragraphs: paragraphsFromLines(p.lines, p.width, p.height, bodySize) });
  }
  let title: string | undefined;
  try {
    const meta = await doc.getMetadata();
    const t = (meta.info as { Title?: string } | undefined)?.Title;
    if (t && t.trim().length > 2 && !/untitled|anonymous|microsoft word|^document\s*\d*$|\.(pdf|docx?)$/i.test(t.trim())) title = t.trim();
  } catch {
    /* no metadata */
  }
  await task.destroy();
  // No usable metadata title: use the first heading on the first pages.
  if (!title) title = pages.slice(0, 2).flatMap((p) => p.paragraphs).find((p) => p.heading && p.text.length > 3)?.text.slice(0, 160);
  return { title, pages };
}
