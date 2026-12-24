import JSZip from "jszip";
import type { ParsedDocument, ParsedPage, Paragraph } from "./types";

function textRuns(xml: string): string[] {
  const paras: string[] = [];
  for (const p of xml.split(/<a:p[ >]/).slice(1)) {
    const runs = [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);
    const t = decode(runs.join("")).replace(/\s+/g, " ").trim();
    if (t) paras.push(t);
  }
  return paras;
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

export async function parsePptx(bytes: Uint8Array): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const slideFiles = Object.keys(zip.files)
    .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/(\d+)/)![1]) - Number(b.match(/(\d+)/)![1]));
  const pages: ParsedPage[] = [];
  for (const [i, file] of slideFiles.entries()) {
    const xml = await zip.file(file)!.async("string");
    const n = file.match(/slide(\d+)\.xml$/)![1];
    const notesFile = zip.file(`ppt/notesSlides/notesSlide${n}.xml`);
    const texts = textRuns(xml);
    const paragraphs: Paragraph[] = texts.map((t, idx) => ({ text: t, heading: idx === 0, rects: [] }));
    if (notesFile) {
      const notes = textRuns(await notesFile.async("string")).filter((t) => !/^\d+$/.test(t));
      if (notes.length) paragraphs.push({ text: `Speaker notes: ${notes.join(" ")}`, heading: false, rects: [] });
    }
    pages.push({ pageNo: i + 1, width: 1, height: 1, paragraphs });
  }
  return { title: pages[0]?.paragraphs[0]?.text, pages };
}
