import type { ParsedDocument, ParsedPage, Paragraph } from "./types";

const WORDS_PER_PAGE = 450;

/** Lays text paragraphs out on virtual pages of about one printed page each. */
export function paginate(paragraphs: Paragraph[]): ParsedPage[] {
  const pages: ParsedPage[] = [];
  let cur: Paragraph[] = [];
  let words = 0;
  const push = () => {
    if (!cur.length) return;
    pages.push({ pageNo: pages.length + 1, width: 1, height: 1, paragraphs: cur });
    cur = [];
    words = 0;
  };
  for (const p of paragraphs) {
    const w = p.text.split(/\s+/).length;
    if (words + w > WORDS_PER_PAGE && words > 0 && !p.heading) push();
    if (p.heading && words > WORDS_PER_PAGE * 0.6) push();
    cur.push(p);
    words += w;
  }
  push();
  return pages;
}

export function parsePlainText(text: string): ParsedDocument {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  const paragraphs: Paragraph[] = blocks.map((b) => {
    const md = /^#{1,6}\s+/.test(b);
    const heading = md || (b.length < 80 && !/[.!?,;:]$/.test(b) && b.split(" ").length <= 10);
    return { text: b.replace(/^#{1,6}\s+/, ""), heading, rects: [] };
  });
  const firstHeading = paragraphs.find((p) => p.heading)?.text;
  return { title: firstHeading, pages: paginate(paragraphs) };
}
