import type { ParsedPage, Rect } from "./types";

export interface ChunkDraft {
  pageNo: number;
  paraNo: number;
  heading: string | null;
  text: string;
  rects: Rect[];
}

const MIN_WORDS = 25;
const MAX_WORDS = 220;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * One chunk per paragraph so a citation can highlight the exact paragraph.
 * Very short paragraphs merge with the next one on the same page; very long ones split by sentence.
 */
export function chunkPages(pages: ParsedPage[]): ChunkDraft[] {
  const out: ChunkDraft[] = [];
  let heading: string | null = null;
  for (const page of pages) {
    let pending: ChunkDraft | null = null;
    let paraNo = 0;
    const push = (c: ChunkDraft) => out.push(c);
    for (const p of page.paragraphs) {
      if (p.heading) {
        if (pending) {
          push(pending);
          pending = null;
        }
        heading = p.text.slice(0, 200);
        // keep headings as their own small chunk so "where is X" questions can land on them
        push({ pageNo: page.pageNo, paraNo: paraNo++, heading, text: p.text, rects: p.rects });
        continue;
      }
      if (words(p.text) > MAX_WORDS) {
        if (pending) {
          push(pending);
          pending = null;
        }
        const sentences = p.text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [p.text];
        let buf = "";
        for (const s of sentences) {
          if (words(buf + s) > MAX_WORDS && buf) {
            push({ pageNo: page.pageNo, paraNo: paraNo++, heading, text: buf.trim(), rects: p.rects });
            buf = "";
          }
          buf += s;
        }
        if (buf.trim()) push({ pageNo: page.pageNo, paraNo: paraNo++, heading, text: buf.trim(), rects: p.rects });
        continue;
      }
      if (pending) {
        pending.text += "\n" + p.text;
        pending.rects.push(...p.rects);
      } else {
        pending = { pageNo: page.pageNo, paraNo: paraNo++, heading, text: p.text, rects: [...p.rects] };
      }
      if (words(pending.text) >= MIN_WORDS) {
        push(pending);
        pending = null;
      }
    }
    if (pending) push(pending);
  }
  return out;
}
