import { parseHTML } from "linkedom";
import type { ParsedDocument, Paragraph } from "./types";
import { paginate } from "./text";

export function paragraphsFromHtml(html: string): Paragraph[] {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const out: Paragraph[] = [];
  const nodes = document.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote");
  for (const node of nodes) {
    // skip nested matches (e.g. p inside li) to avoid duplicates
    if (node.parentElement?.closest("li,td,th,blockquote") && node.tagName !== "LI") continue;
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const heading = /^H[1-6]$/.test(node.tagName);
    out.push({ text: node.tagName === "LI" ? `• ${text}` : text, heading, rects: [] });
  }
  return out;
}

export async function parseDocx(bytes: Uint8Array): Promise<ParsedDocument> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
  const paragraphs = paragraphsFromHtml(value);
  return { title: paragraphs.find((p) => p.heading)?.text, pages: paginate(paragraphs) };
}
