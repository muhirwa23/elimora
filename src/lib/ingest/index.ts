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

/** The kept form of a video's transcript (replaces a pasted transcript once read), so a retry needs no new AI call. */
interface VideoFile {
  videoId: string;
  author?: string;
  summary?: string;
  source: "pasted" | "gemini";
  chapters: { start: number; title: string }[];
  segments: { start: number; text: string }[];
}

/** Reads a YouTube video's words: from a pasted transcript, a kept one, or by having Gemini watch it. */
async function parseVideo(documentId: string, sourceUrl: string | null, file: { mime: string; bytes: Uint8Array } | null, title: string): Promise<ParsedDocument> {
  const yt = await import("./youtube");
  const id = sourceUrl ? yt.youTubeId(sourceUrl) : null;
  if (!id) throw new Error("This isn't a YouTube video link.");
  let kept: VideoFile | null = null;
  if (file?.mime === VIDEO_MIME) kept = JSON.parse(Buffer.from(file.bytes).toString("utf8")) as VideoFile;
  const info = kept?.author ? null : await yt.videoInfo(id);
  if (!kept) {
    const pasted = file ? yt.parsePastedTranscript(Buffer.from(file.bytes).toString("utf8")) : [];
    if (pasted.length) kept = { videoId: id, source: "pasted", chapters: [], segments: pasted };
    else {
      if (!yt.canWatchVideos()) {
        throw new Error(
          "To learn from a video here, paste its transcript: on YouTube, open the description, choose Show transcript, then copy it. (Reading videos by link needs the Gemini AI model.)",
        );
      }
      const t = await yt.geminiTranscript(id);
      if (!t.segments.length) throw new Error("The AI model couldn't write a transcript for this video. You can paste the transcript instead.");
      kept = { videoId: id, source: "gemini", summary: t.summary, chapters: t.chapters, segments: t.segments };
      if (t.title && !info) title = t.title;
    }
    kept.author = info?.author;
    await db()`
      insert into document_files (document_id, mime, bytes) values (${documentId}, ${VIDEO_MIME}, ${Buffer.from(JSON.stringify(kept))})
      on conflict (document_id) do update set mime = excluded.mime, bytes = excluded.bytes`;
  }
  return { title: info?.title ?? title, pages: yt.transcriptToPages(kept) };
}

export const VIDEO_MIME = "application/vnd.algojua.video+json";

export async function runIngest(documentId: string): Promise<void> {
  const sql = db();
  const [doc] = await sql<{ id: string; spaceId: string; kind: string; sourceUrl: string | null; title: string }[]>`
    update documents set status = 'processing', error = null where id = ${documentId}
    returning id, space_id, kind, source_url, title`;
  if (!doc) return;
  const [file] = await sql<{ mime: string; bytes: Uint8Array }[]>`select mime, bytes from document_files where document_id = ${documentId}`;
  const bytes = file ? new Uint8Array(file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength)) : null;
  const parsed =
    doc.kind === "video"
      ? await parseVideo(documentId, doc.sourceUrl, bytes ? { mime: file.mime, bytes } : null, doc.title)
      : await parse(doc.kind, bytes, doc.sourceUrl);
  const chunks = chunkPages(parsed.pages);
  const textChars = chunks.reduce((n, c) => n + c.text.length, 0);
  if (textChars < 40) {
    throw new Error(
      doc.kind === "pdf"
        ? "No text could be read from this PDF. It looks like a scan, and Algojua can't read scanned pages yet. Upload a PDF with selectable text, or paste the text instead."
        : doc.kind === "video"
          ? "The transcript is too short to study from."
          : "No readable text was found in this file.",
    );
  }

  await sql.begin(async (tx) => {
    await tx`delete from pages where document_id = ${documentId}`;
    await tx`delete from chunks where document_id = ${documentId}`;
    const pageRows = parsed.pages.map((p) => ({
      documentId,
      pageNo: p.pageNo,
      width: p.width,
      height: p.height,
      text: p.paragraphs.map((x) => x.text).join("\n\n"),
    }));
    for (let i = 0; i < pageRows.length; i += 100) {
      const batch = pageRows.slice(i, i + 100);
      await tx`insert into pages ${tx(batch, "documentId", "pageNo", "width", "height", "text")}`;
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
    // A title someone typed is kept; a file name, or a video's placeholder, gives way to the real title.
    const betterTitle =
      ((doc.kind === "video" && doc.title === "YouTube video") || /\.(pdf|docx|pptx|txt|md)$/i.test(doc.title)) && parsed.title ? parsed.title.slice(0, 160) : doc.title;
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
        const chunkIds = vecs.map((_, j) => batch[j].id);
        const embeddings = vecs.map((v) => JSON.stringify(v));
        if (chunkIds.length) {
          await sql`
            update chunks as c set embedding = data.embedding::vector
            from unnest(${chunkIds}::bigint[], ${embeddings}::text[]) as data(id, embedding)
            where c.id = data.id`;
        }
      }
    } catch (err) {
      console.error("embedding failed; keyword search still works", err);
    }
  }
}
