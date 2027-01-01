/**
 * Pure helpers for the document workspace: citation parsing, follow-up stripping,
 * selection rect math, text-highlight matching and small persistence helpers.
 * No React or DOM globals here so they can be unit tested.
 */

export const FOLLOWUP_MARK = "<<<next>>>";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Videos: the paragraph's start, in seconds from the start of the video (the box itself is empty). */
  t?: number;
}

export interface Citation {
  n: number;
  chunkId: number | string;
  documentId: string;
  documentTitle?: string;
  pageNo: number;
  paraNo?: number;
  snippet?: string;
  /** Videos: where the cited words start, in seconds. */
  time?: number;
}

/** Seconds as a video clock: 75 -> "1:15", 3725 -> "1:02:05". */
export function clock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}

/** A video paragraph's start in seconds (kept in its highlight boxes), or undefined. */
export function chunkTime(c: { rects?: Rect[] | null }): number | undefined {
  const ts = (c.rects ?? []).map((r) => r.t).filter((t): t is number => typeof t === "number" && t >= 0);
  return ts.length ? Math.min(...ts) : undefined;
}

/** Text to show while an answer streams: everything before the follow-up marker, and no half-typed marker at the end. */
export function visibleStreamText(text: string): string {
  const idx = text.indexOf(FOLLOWUP_MARK);
  if (idx >= 0) return text.slice(0, idx).trimEnd();
  // Hide a partial marker ("<", "<<<ne", ...) at the very end.
  for (let k = Math.min(FOLLOWUP_MARK.length - 1, text.length); k > 0; k--) {
    if (text.endsWith(FOLLOWUP_MARK.slice(0, k))) return text.slice(0, text.length - k);
  }
  return text;
}

/** Splits a full answer into the answer and its follow-up suggestions (mirrors the server). */
export function splitFollowups(full: string): { answer: string; followups: string[] } {
  const idx = full.indexOf(FOLLOWUP_MARK);
  if (idx < 0) return { answer: full.trim(), followups: [] };
  const answer = full.slice(0, idx).trim();
  let followups: string[] = [];
  try {
    const raw = full.slice(idx + FOLLOWUP_MARK.length);
    const arr = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1));
    if (Array.isArray(arr)) followups = arr.map(String).filter(Boolean).slice(0, 3);
  } catch {
    /* ignore malformed follow-ups */
  }
  return { answer, followups };
}

/** Finds the citation a marker [n] refers to: by its n, falling back to position. */
export function resolveCitation(n: number, citations: Citation[] | undefined | null): Citation | null {
  if (!citations?.length) return null;
  return citations.find((c) => Number(c.n) === n) ?? null;
}

const CITE_RE = /\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g;

/** A run of citation markers next to each other, like "[1][2]" or "[1] [2, 3]". */
const CITE_RUN_RE = /\[\d{1,2}(?:\s*,\s*\d{1,2})*\](?!\()(?:[ \t]*\[\d{1,2}(?:\s*,\s*\d{1,2})*\](?!\())*/g;

/**
 * Turns citation markers like [3] or [1, 2] into markdown links "[3](#cite-3)" so a custom
 * link renderer can draw page chips. Code spans and fenced code are left alone.
 *
 * Markers side by side that point to the same place (two passages of page 1, say) become one chip, because two
 * chips that both read "p. 1" look like a mistake. `placeOf` gives a marker's place; with none, only a repeated
 * number is dropped.
 */
export function linkCitations(markdown: string, placeOf?: (n: number) => string | null): string {
  const parts = markdown.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part; // code
      return part.replace(CITE_RUN_RE, (run: string) => {
        const seen = new Set<string>();
        const out: string[] = [];
        for (const m of run.matchAll(CITE_RE)) {
          for (const s of m[1].split(",")) {
            const n = Number(s.trim());
            const key = placeOf?.(n) ?? `n:${n}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(`[${n}](#cite-${n})`);
          }
        }
        return out.join("");
      });
    })
    .join("");
}

/** Where a citation points, so two markers for the same page or moment can be told apart from two different ones. */
export function citationPlace(c: Citation | null): string | null {
  if (!c) return null;
  return c.time != null ? `${c.documentId ?? ""}@${Math.round(c.time)}` : `${c.documentId ?? ""}#${c.pageNo}`;
}

/** Citation numbers used in an answer, in order of first use. */
export function citationNumbers(markdown: string): number[] {
  const out: number[] = [];
  for (const m of markdown.matchAll(CITE_RE)) {
    for (const s of m[1].split(",")) {
      const n = Number(s.trim());
      if (!out.includes(n)) out.push(n);
    }
  }
  return out;
}

/** Plain text for the clipboard: citation markers become "(p. 7)". */
export function answerForClipboard(markdown: string, citations: Citation[] | null | undefined): string {
  return markdown.replace(CITE_RE, (_m, list: string) => {
    const pages = list
      .split(",")
      .map((s) => resolveCitation(Number(s.trim()), citations)?.pageNo)
      .filter((p): p is number => typeof p === "number");
    const uniq = [...new Set(pages)];
    return uniq.length ? `(p. ${uniq.join(", ")})` : "";
  });
}

/* ---------- selection rects ---------- */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Converts client rects (px) into 0..1 rects of a page box; drops empty and outside rects. */
export function normalizeRects(rects: Box[], page: Box): Rect[] {
  if (page.width <= 0 || page.height <= 0) return [];
  const out: Rect[] = [];
  for (const r of rects) {
    if (r.width < 1 || r.height < 1) continue;
    const x0 = clamp01((r.left - page.left) / page.width);
    const y0 = clamp01((r.top - page.top) / page.height);
    const x1 = clamp01((r.left + r.width - page.left) / page.width);
    const y1 = clamp01((r.top + r.height - page.top) / page.height);
    if (x1 - x0 <= 0.001 || y1 - y0 <= 0.001) continue;
    out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return mergeRects(out);
}

/** Merges rects on the same line that touch or overlap, and removes exact duplicates. */
export function mergeRects(rects: Rect[]): Rect[] {
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Rect[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last) {
      const sameLine = Math.abs(last.y - r.y) < Math.min(last.h, r.h) * 0.5 && Math.abs(last.h - r.h) < Math.max(last.h, r.h) * 0.6;
      const touches = r.x <= last.x + last.w + 0.012;
      if (sameLine && touches) {
        const x0 = Math.min(last.x, r.x);
        const y0 = Math.min(last.y, r.y);
        const x1 = Math.max(last.x + last.w, r.x + r.w);
        const y1 = Math.max(last.y + last.h, r.y + r.h);
        out[out.length - 1] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        continue;
      }
    }
    out.push({ ...r });
  }
  return out;
}

/** Groups selection rects by the page box they fall into (by their vertical centre). */
export function groupRectsByPage(rects: Box[], pages: { pageNo: number; box: Box }[]): { pageNo: number; rects: Rect[] }[] {
  const groups = new Map<number, Box[]>();
  for (const r of rects) {
    const cy = r.top + r.height / 2;
    const cx = r.left + r.width / 2;
    const page = pages.find((p) => cy >= p.box.top && cy <= p.box.top + p.box.height && cx >= p.box.left - 2 && cx <= p.box.left + p.box.width + 2);
    if (!page) continue;
    const list = groups.get(page.pageNo) ?? [];
    list.push(r);
    groups.set(page.pageNo, list);
  }
  const out: { pageNo: number; rects: Rect[] }[] = [];
  for (const p of pages) {
    const list = groups.get(p.pageNo);
    if (!list) continue;
    const norm = normalizeRects(list, p.box);
    if (norm.length) out.push({ pageNo: p.pageNo, rects: norm });
  }
  return out;
}

/** Bounding box (0..1) of a set of rects, or null. */
export function boundsOf(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w));
  const y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/* ---------- text highlights (documents without rects) ---------- */

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Where a saved text highlight falls inside one paragraph, as [start, end) offsets of the
 * paragraph text with whitespace collapsed (render the paragraph with collapsed whitespace).
 * Handles highlights that span several paragraphs (whole paragraph, or its start/end part).
 */
export function textHighlightRange(paragraph: string, highlight: string): [number, number] | null {
  const p = norm(paragraph);
  const h = norm(highlight);
  if (!p || h.length < 2) return null;
  const i = p.indexOf(h);
  if (i >= 0) return [i, i + h.length];
  if (p.length >= 8 && h.includes(p)) return [0, p.length];
  // Highlight starts near the end of this paragraph.
  for (let k = Math.min(p.length, h.length) - 1; k >= 8; k--) {
    if (p.endsWith(h.slice(0, k))) return [p.length - k, p.length];
  }
  // Highlight ends near the start of this paragraph.
  for (let k = Math.min(p.length, h.length) - 1; k >= 8; k--) {
    if (p.startsWith(h.slice(h.length - k))) return [0, k];
  }
  return null;
}

/** Merges overlapping [start,end) ranges. */
export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const s = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

export { norm as collapseSpace };

/* ---------- suggestions ---------- */

/** 3-4 starter questions built from the document title and its section headings. */
export function suggestedQuestions(title: string, headings: (string | null | undefined)[]): string[] {
  const clean = (s: string) => s.replace(/\s+/g, " ").replace(/[.:;,\s]+$/, "").trim();
  const t = clean(title.replace(/\.(pdf|docx?|pptx?|txt|md)$/i, "")) || "this document";
  const seen = new Set<string>([t.toLowerCase()]);
  const hs: string[] = [];
  for (const h of headings) {
    if (!h) continue;
    const c = clean(h);
    if (c.length < 3 || c.length > 70 || /^\d+$/.test(c) || /^(page|slide)\s+\d+$/i.test(c)) continue;
    const key = c.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    hs.push(c);
  }
  const out = [`What are the main ideas in ${t}?`];
  if (hs[0]) out.push(`Explain "${hs[0]}" in simple words`);
  if (hs[1]) out.push(`What should I remember about "${hs[1]}"?`);
  if (hs[2]) out.push(`Give me an example of "${hs[2]}"`);
  if (out.length < 3) out.push("Which parts are most likely to come up in an exam?");
  if (out.length < 4) out.push("Explain the hardest idea here step by step");
  return out.slice(0, 4);
}

/* ---------- layout ---------- */

export const LEARN_WIDTH = { min: 28, max: 68, default: 45 };

export function clampLearnWidth(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return LEARN_WIDTH.default;
  return Math.min(LEARN_WIDTH.max, Math.max(LEARN_WIDTH.min, n));
}

/** Which page is "current" for a list of page boxes relative to a viewport top/height. */
export function currentPageFrom(pages: { pageNo: number; top: number; bottom: number }[], viewTop: number, viewHeight: number): number | null {
  if (!pages.length) return null;
  const probe = viewTop + viewHeight * 0.3;
  for (const p of pages) if (p.bottom > probe) return p.pageNo;
  return pages[pages.length - 1].pageNo;
}

/* ---------- tabs ---------- */

export type TabRef =
  | { type: "chat"; key: string; chatId: string | null; title: string }
  | { type: "set"; key: string; setId: string; kind: string; title: string };

export function parseTabs(raw: string | null): { tabs: TabRef[]; active: string | null } {
  if (!raw) return { tabs: [], active: null };
  try {
    const data = JSON.parse(raw) as { tabs?: unknown; active?: unknown };
    const tabs = Array.isArray(data.tabs)
      ? (data.tabs as TabRef[]).filter(
          (t) =>
            t &&
            typeof t.key === "string" &&
            ((t.type === "chat" && (t.chatId === null || typeof t.chatId === "string")) || (t.type === "set" && typeof t.setId === "string")),
        )
      : [];
    const active = typeof data.active === "string" && tabs.some((t) => t.key === data.active) ? data.active : (tabs[0]?.key ?? null);
    return { tabs: tabs.slice(0, 12), active };
  } catch {
    return { tabs: [], active: null };
  }
}

export function shortTitle(s: string, max = 28): string {
  const c = s.replace(/\s+/g, " ").trim();
  return c.length > max ? c.slice(0, max - 1).trimEnd() + "…" : c;
}

/**
 * A passage as one line of plain words, for a tooltip: markdown table rules and pipes, $ signs around formulas and
 * heading marks go (text read from a photo is stored as markdown).
 */
export function plainSnippet(s: string): string {
  return s
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^\|?\s*:?-{2,}[-:|\s]*$/.test(line))
    .map((line) =>
      line
        .replace(/^\|\s*|\s*\|$/g, "")
        .split(/\s*\|\s*/)
        .join(" · ")
        .replace(/\${1,2}/g, "")
        .replace(/^#{1,6}\s+/, "")
        .trim(),
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
