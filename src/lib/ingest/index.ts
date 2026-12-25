import { db } from "../db";
import { chunkPages } from "./chunk";
import type { ParsedDocument } from "./types";
import { providerFor, embed } from "../ai/provider";

async function parse(kind: string, bytes: Uint8Array | null, sourceUrl: string | null): Promise<ParsedDocument> {
  switch (kind) {
    case "pdf": {
      const { parsePdf } = await import("./pdf");
      return parsePdf(bytes!);
    }
    case "docx": {
      const { parseDocx } = await import("./docx");
      return parseDocx(bytes!);
    }
    case "pptx": {
      const { parsePptx } = await import("./pptx");
      return parsePptx(bytes!);
    }
    case "text": {
      const { parsePlainText } = await import("./text");
      return parsePlainText(Buffer.from(bytes!).toString("utf8"));
    }
    case "web": {
      const { fetchWebPage } = await import("./web");
      return (await fetchWebPage(sourceUrl!)).parsed;
    }
    default:
      throw new Error(`Unsupported document type ${kind}`);
  }
}

export async function runIngest(documentId: string): Promise<void> {
  const sql = db();
  const [doc] = await sql<{ id: string; spaceId: string; kind: string; sourceUrl: string | null; title: string }[]>`
    update documents set status = 'processing', error = null where id = ${documentId}
    returning id, space_id, kind, source_url, title`;
  if (!doc) return;
  const [file] = await sql<{ bytes: Uint8Array }[]>`select bytes from document_files where document_id = ${documentId}`;
  const bytes = file ? new Uint8Array(file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength)) : null;
  const parsed = await parse(doc.kind, bytes, doc.sourceUrl);
  const chunks = chunkPages(parsed.pages);
  const textChars = chunks.reduce((n, c) => n + c.text.length, 0);
  if (textChars < 40) {
    throw new Error(
      doc.kind === "pdf"
        ? "No text could be read from this PDF. It looks like a scan, and Algojua can't read scanned pages yet. Upload a PDF with selectable text, or paste the text instead."
        : "No readable text was found in this file.",
    );
  }

  await sql.begin(async (tx) => {
    await tx`delete from pages where document_id = ${documentId}`;
    await tx`delete from chunks where document_id = ${documentId}`;
    for (const p of parsed.pages) {
      const text = p.paragraphs.map((x) => x.text).join("\n\n");
      await tx`insert into pages (document_id, page_no, width, height, text) values (${documentId}, ${p.pageNo}, ${p.width}, ${p.height}, ${text})`;
    }
    const rows = chunks.map((c) => ({
      documentId,
      spaceId: doc.spaceId,
      pageNo: c.pageNo,
      paraNo: c.paraNo,
      heading: c.heading,
      text: c.text,
      rects: JSON.stringify(c.rects),
    }));
    for (let i = 0; i < rows.length; i += 200) {
      const batch = rows.slice(i, i + 200);
      await tx`insert into chunks ${tx(batch, "documentId", "spaceId", "pageNo", "paraNo", "heading", "text", "rects")}`;
    }
    // rects arrive as JSON text; store them as real JSON arrays
    await tx`update chunks set rects = (rects #>> '{}')::jsonb where document_id = ${documentId} and jsonb_typeof(rects) = 'string'`;
    const betterTitle = /\.(pdf|docx|pptx|txt|md)$/i.test(doc.title) && parsed.title ? parsed.title.slice(0, 160) : doc.title;
    await tx`update documents set status = 'ready', page_count = ${parsed.pages.length}, title = ${betterTitle} where id = ${documentId}`;
  });

  // Embeddings are optional; keyword search works without them.
  const [space] = await sql<{ institutionId: string | null }[]>`select institution_id from spaces where id = ${doc.spaceId}`;
  const provider = await providerFor(space.institutionId);
  if (provider?.embeddingModel) {
    try {
      const ids = await sql<{ id: number; text: string }[]>`select id, text from chunks where document_id = ${documentId} order by id`;
      for (let i = 0; i < ids.length; i += 64) {
        const batch = ids.slice(i, i + 64);
        const vecs = await embed(provider, { institutionId: space.institutionId, purpose: "embed" }, batch.map((b) => b.text.slice(0, 6000)));
        if (!vecs) break;
        for (const [j, v] of vecs.entries()) {
          await sql`update chunks set embedding = ${JSON.stringify(v)}::vector where id = ${batch[j].id}`;
        }
      }
    } catch (err) {
      console.error("embedding failed; keyword search still works", err);
    }
  }
}
