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

/** Shown when a student under 16 without a guardian's consent links a video that only the AI could read. */
export const VIDEO_CONSENT_MESSAGE = "Video reading waits for a parent's or guardian's consent.";

/**
 * Whether what this person uploads may go to an AI provider. The same rule as aiAllowed in ../auth: a student
 * under 16 needs a parent's or guardian's consent first. Nobody (a deleted uploader) means yes: no person's data.
 */
export function uploaderAiAllowed(u: { needsGuardianConsent: boolean; guardianConsentAt: Date | string | null } | null | undefined): boolean {
  return !u || !u.needsGuardianConsent || !!u.guardianConsentAt;
}

/**
 * Reads a YouTube video's words: from a pasted transcript, a kept one, or by having Gemini watch it. Without the
 * uploader's consent only a pasted or kept transcript is used (read here, sent nowhere); the AI never watches.
 */
async function parseVideo(documentId: string, sourceUrl: string | null, file: { mime: string; bytes: Uint8Array } | null, title: string, aiOk: boolean): Promise<ParsedDocument> {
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
      if (!aiOk) throw new yt.VideoReadError(VIDEO_CONSENT_MESSAGE);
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
  const [doc] = await sql<{ id: string; spaceId: string; kind: string; sourceUrl: string | null; title: string; uploadedBy: string | null }[]>`
    update documents set status = 'processing', error = null where id = ${documentId}
    returning id, space_id, kind, source_url, title, uploaded_by`;
  if (!doc) return;
  const aiOk = await uploaderConsents(doc.uploadedBy);
  const [file] = await sql<{ mime: string; bytes: Uint8Array }[]>`select mime, bytes from document_files where document_id = ${documentId}`;
  const bytes = file ? new Uint8Array(file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength)) : null;
  const parsed =
    doc.kind === "video"
      ? await parseVideo(documentId, doc.sourceUrl, bytes ? { mime: file.mime, bytes } : null, doc.title, aiOk)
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

  // Course set-up: notes when it was read, and queues the lesson, quiz and flashcards a lecturer asked for.
  const { afterIngestReady } = await import("../setup");
  await afterIngestReady(documentId, aiOk);

  // Embeddings are optional; keyword search works without them. A minor's upload waits for consent: its chunks
  // stay without embeddings (that is the mark) and embedAfterConsent fills them in once consent is recorded.
  if (aiOk) await embedDocument(documentId);
}

async function uploaderConsents(userId: string | null): Promise<boolean> {
  if (!userId) return true;
  const [u] = await db()<{ needsGuardianConsent: boolean; guardianConsentAt: Date | null }[]>`
    select needs_guardian_consent, guardian_consent_at from users where id = ${userId}`;
  return uploaderAiAllowed(u);
}

/** Adds embeddings to a document's chunks that have none. Failures are logged; keyword search still works. */
export async function embedDocument(documentId: string): Promise<number> {
  const sql = db();
  const [space] = await sql<{ institutionId: string | null }[]>`
    select s.institution_id from documents d join spaces s on s.id = d.space_id where d.id = ${documentId}`;
  if (!space) return 0;
  const provider = await providerFor(space.institutionId);
  if (!provider?.embeddingModel) return 0;
  let done = 0;
  try {
    const ids = await sql<{ id: number; text: string }[]>`select id, text from chunks where document_id = ${documentId} and embedding is null order by id`;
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
        done += chunkIds.length;
      }
    }
  } catch (err) {
    console.error("embedding failed; keyword search still works", err instanceof Error ? err.message : err);
  }
  return done;
}

/** A document whose embedding after consent failed is tried again after this many days... */
export const EMBED_RETRY_DAYS = 7;
/** ...and given up on after this many tries (keyword search still works for it). */
export const EMBED_MAX_TRIES = 3;
/**
 * Tries are kept in rate_limits, under this prefix and the document's id: count = tries so far, last_request = the
 * earliest time of the next try (in the future while it waits, so the 2-day purge of old rate limits never removes
 * a waiting row early). A document given up on waits ~10 years, which the purge leaves alone.
 */
export const EMBED_TRY_KEY_PREFIX = "app:embed-after-consent:";
const DAY_MS = 24 * 3600_000;
const GIVE_UP_MS = 3650 * DAY_MS;

/** When a document may next be tried, after its `tries`-th failed try at `nowMs`. */
export function nextEmbedTryAt(tries: number, nowMs: number): number {
  return nowMs + (tries >= EMBED_MAX_TRIES ? GIVE_UP_MS : EMBED_RETRY_DAYS * DAY_MS);
}

/**
 * Documents read while their uploader waited for a guardian's consent have chunks without embeddings. Once consent
 * is recorded, this embeds them (up to `limit` documents a run; called by the daily upkeep, and can be called
 * for one student right after consent is recorded). Returns how many documents were embedded.
 * A document that embeds nothing (no embedding model, the provider failing) is skipped for EMBED_RETRY_DAYS and given
 * up on after EMBED_MAX_TRIES, so documents that never embed can't fill every run and keep newer ones waiting.
 */
export async function embedAfterConsent(userId?: string, limit = 20): Promise<number> {
  const sql = db();
  const now = Date.now();
  const docs = await sql<{ id: string }[]>`
    select d.id from documents d join users u on u.id = d.uploaded_by
    where u.needs_guardian_consent and u.guardian_consent_at is not null
      and (${userId ?? null}::uuid is null or u.id = ${userId ?? null}::uuid)
      and d.status = 'ready' and d.created_at <= u.guardian_consent_at
      and exists (select 1 from chunks c where c.document_id = d.id and c.embedding is null)
      and not exists (select 1 from rate_limits r where r.key = ${EMBED_TRY_KEY_PREFIX} || d.id::text and r.last_request > ${now}::bigint)
    order by d.created_at limit ${limit}`;
  let n = 0;
  for (const d of docs) {
    const key = EMBED_TRY_KEY_PREFIX + d.id;
    if ((await embedDocument(d.id)) > 0) {
      n++;
      await sql`delete from rate_limits where key = ${key}`;
      continue;
    }
    await sql`
      insert into rate_limits (key, count, last_request) values (${key}, 1, ${nextEmbedTryAt(1, now)}::bigint)
      on conflict (key) do update set
        count = rate_limits.count + 1,
        last_request = case when rate_limits.count + 1 >= ${EMBED_MAX_TRIES}::int then ${nextEmbedTryAt(EMBED_MAX_TRIES, now)}::bigint
          else ${nextEmbedTryAt(1, now)}::bigint end`;
  }
  return n;
}
