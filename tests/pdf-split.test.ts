import { deflateSync } from "node:zlib";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openPdfPages } from "@/lib/ingest/pdf-split";
import { makePdf } from "./ingest-fixtures";

/** The text of every page, read back with pdf.js (the same reader the app uses). */
async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: path.join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts") + path.sep,
    verbosity: 0,
  });
  const doc = await task.promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    out.push(tc.items.map((x) => ("str" in x ? x.str : "")).join(" ").trim());
  }
  await task.destroy();
  return out;
}

/** PNG "up" filter, as a PDF writer puts on a cross-reference stream (Predictor 12). */
function pngUp(rows: Buffer[]): Buffer {
  const out: Buffer[] = [];
  let prev: Buffer = Buffer.alloc(rows[0].length);
  for (const r of rows) {
    const f = Buffer.alloc(r.length + 1);
    f[0] = 2;
    for (let i = 0; i < r.length; i++) f[i + 1] = (r[i] - prev[i]) & 0xff;
    out.push(f);
    prev = r;
  }
  return Buffer.concat(out);
}

/**
 * A "modern" scan: page dictionaries in a compressed object stream, a cross-reference stream with a PNG predictor,
 * and one shared resource list holding every page's image (as some scanners write it).
 */
function compressedScan(n: number): Uint8Array {
  // 1 catalog, 2 pages, 3 font, 4 shared resources, then per page: page dict, content, image.
  const pageNo = (i: number) => 5 + i * 3;
  const contentNo = (i: number) => 6 + i * 3;
  const imageNo = (i: number) => 7 + i * 3;
  const objstmNo = 5 + n * 3;
  const xrefNo = objstmNo + 1;
  const inStream: [number, string][] = [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, `<< /Type /Pages /Kids [${Array.from({ length: n }, (_, i) => `${pageNo(i)} 0 R`).join(" ")}] /Count ${n} /MediaBox [0 0 300 300] /Resources 4 0 R >>`],
    [3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
    [4, `<< /Font << /F1 3 0 R >> /XObject << ${Array.from({ length: n }, (_, i) => `/Im${i + 1} ${imageNo(i)} 0 R`).join(" ")} >> >>`],
  ];
  for (let i = 0; i < n; i++) inStream.push([pageNo(i), `<< /Type /Page /Parent 2 0 R /Contents ${contentNo(i)} 0 R /Annots [<< /Type /Annot /Subtype /Link /Dest [${pageNo((i + 1) % n)} 0 R /Fit] >>] >>`]);
  let header = "";
  let body = "";
  for (const [num, text] of inStream) {
    header += `${num} ${body.length} `;
    body += text + "\n";
  }
  const objstmData = deflateSync(Buffer.from(header + body, "latin1"));
  const parts: Buffer[] = [Buffer.from("%PDF-1.5\n", "latin1")];
  let len = parts[0].length;
  const at = new Map<number, number>();
  const add = (num: number, dict: string, stream?: Buffer) => {
    at.set(num, len);
    const b = Buffer.concat([Buffer.from(`${num} 0 obj\n${dict}${stream ? "\nstream\n" : ""}`, "latin1"), stream ?? Buffer.alloc(0), Buffer.from(`${stream ? "\nendstream" : ""}\nendobj\n`, "latin1")]);
    parts.push(b);
    len += b.length;
  };
  for (let i = 0; i < n; i++) {
    const content = deflateSync(Buffer.from(`q 10 0 0 10 0 0 cm /Im${i + 1} Do Q BT /F1 12 Tf 20 200 Td (Scan page ${i + 1}) Tj ET`, "latin1"));
    add(contentNo(i), `<< /Length ${content.length} /Filter /FlateDecode >>`, content);
    add(imageNo(i), `<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>`, Buffer.from([i * 10]));
  }
  add(objstmNo, `<< /Type /ObjStm /N ${inStream.length} /First ${header.length} /Filter /FlateDecode /Length ${objstmData.length} >>`, objstmData);
  const size = xrefNo + 1;
  const rows: Buffer[] = [];
  const row = (type: number, a: number, b: number) => {
    const r = Buffer.alloc(7);
    r[0] = type;
    r.writeUInt32BE(a, 1);
    r.writeUInt16BE(b, 5);
    rows.push(r);
  };
  const xrefAt = len;
  at.set(xrefNo, xrefAt);
  const inStreamIndex = new Map(inStream.map(([num], i) => [num, i]));
  for (let num = 0; num < size; num++) {
    if (num === 0) row(0, 0, 65535);
    else if (inStreamIndex.has(num)) row(2, objstmNo, inStreamIndex.get(num)!);
    else row(1, at.get(num)!, 0);
  }
  const xref = deflateSync(pngUp(rows));
  add(xrefNo, `<< /Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 7 >> /Length ${xref.length} >>`, xref);
  parts.push(Buffer.from(`startxref\n${xrefAt}\n%%EOF\n`, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

describe("cutting pages out of a PDF", () => {
  it("copies only the pages asked for, in order, from a plain PDF", async () => {
    const pdf = makePdf(Array.from({ length: 12 }, (_, i) => [`Page ${i + 1} words`]));
    const pager = openPdfPages(pdf)!;
    expect(pager.pageCount).toBe(12);
    const part = pager.extract(4, 6);
    expect(await pageTexts(part)).toEqual(["Page 4 words", "Page 5 words", "Page 6 words"]);
    expect(await pageTexts(pager.extract(12, 12))).toEqual(["Page 12 words"]);
    expect(() => pager.extract(0, 2)).toThrow(RangeError);
    expect(() => pager.extract(5, 13)).toThrow(RangeError);
  });

  it("reads object streams and a predicted cross-reference stream, and leaves other pages' images out", async () => {
    const pdf = compressedScan(20);
    const pager = openPdfPages(pdf)!;
    expect(pager).not.toBeNull();
    expect(pager.pageCount).toBe(20);
    const part = pager.extract(16, 18);
    expect(await pageTexts(part)).toEqual(["Scan page 16", "Scan page 17", "Scan page 18"]);
    const text = Buffer.from(part).toString("latin1");
    // Three images, not twenty: the shared resource list is cut to what each page draws, and links are dropped.
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(3);
    expect(text).not.toContain("/Annots");
    expect(part.byteLength).toBeLessThan(pdf.byteLength);
  });

  it("still finds the pages when the cross-reference table is broken", async () => {
    const good = Buffer.from(makePdf([["First page"], ["Second page"], ["Third page"]])).toString("latin1");
    const broken = good.replace(/startxref\n\d+/, "startxref\n99999");
    const pager = openPdfPages(new Uint8Array(Buffer.from(broken, "latin1")))!;
    expect(pager.pageCount).toBe(3);
    expect(await pageTexts(pager.extract(2, 3))).toEqual(["Second page", "Third page"]);
  });

  it("gives null for an encrypted PDF or something that isn't a PDF", () => {
    const good = Buffer.from(makePdf([["A"]])).toString("latin1");
    const encrypted = good.replace("/Root 1 0 R", "/Root 1 0 R /Encrypt << /Filter /Standard >>");
    expect(openPdfPages(new Uint8Array(Buffer.from(encrypted, "latin1")))).toBeNull();
    expect(openPdfPages(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull();
    expect(openPdfPages(new Uint8Array(4))).toBeNull();
  });
});
