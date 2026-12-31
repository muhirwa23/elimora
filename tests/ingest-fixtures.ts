// Small PDFs written by hand for the ingest tests and the timing script (no PDF library is installed).
// A text page holds real, selectable lines; a "scanned" page holds only a grey box, so it has no text layer.

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** One PDF page per entry: an array of lines is a text page (a line starting "# " is set as a heading), null is a scan. */
export function makePdf(pages: (string[] | null)[], title?: string): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) - 1 + 1; // object numbers start at 1
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES"); // filled in below
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const kids: number[] = [];
  for (const lines of pages) {
    let stream: string;
    if (lines) {
      const out: string[] = ["BT", "72 740 Td"];
      for (const line of lines) {
        const heading = line.startsWith("# ");
        out.push(heading ? `/F2 16 Tf` : `/F1 11 Tf`);
        out.push(`(${esc(heading ? line.slice(2) : line)}) Tj`);
        out.push(heading ? "0 -26 Td" : "0 -15 Td");
      }
      out.push("ET");
      stream = out.join("\n");
    } else {
      stream = "0.85 g 60 60 492 672 re f 0.4 g 90 600 400 12 re f 90 570 380 12 re f";
    }
    const content = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  const info = title ? add(`<< /Title (${esc(title)}) >>`) : null;
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${info ? ` /Info ${info} 0 R` : ""} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

const TOPICS = ["cells", "respiration", "photosynthesis", "enzymes", "genetics", "ecology", "the heart", "the kidney", "hormones", "evolution"];

/** A course book of `n` text pages, about 380 words each, with a heading on every page. */
export function bookPages(n: number): string[][] {
  const pages: string[][] = [];
  for (let p = 1; p <= n; p++) {
    const topic = TOPICS[(p - 1) % TOPICS.length];
    const lines = [`# Chapter ${p}: ${topic}`];
    for (let para = 0; para < 5; para++) {
      for (let l = 0; l < 6; l++) lines.push(`Page ${p} paragraph ${para + 1} line ${l + 1}: students learn how ${topic} works and why it matters.`);
      lines.push("");
    }
    pages.push(lines.filter((x, i, a) => x || a[i - 1]));
  }
  return pages;
}

/** The smallest real JPEG header (enough for the upload check, which reads the first bytes). */
export const TINY_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
