import { embedBatchSize, embedPace, takeEmbedSlots } from "../ai/embed-pace";
import { db } from "../db";
import { chunkPages } from "./chunk";
import type { ParsedDocument } from "./types";
import { providerFor, embed, logUsage } from "../ai/provider";

/** What reading a file may need beyond its bytes: who it is for (which AI provider, whose usage) and consent. */
interface ParseContext {
  institutionId: string | null;
  uploadedBy: string | null;
  /** The uploader's material may go to an AI provider (see uploaderAiAllowed). */
  aiOk: boolean;
  mime: string | null;
  /** The latest time reading with the AI may run to, leaving room to save and embed. */
  visionDeadline?: number;
  scan?: Pick<IngestOptions, "keptScanPages" | "onScanPages" | "lastTry">;
}

/** What the job runner tells a reading: how long it has, and what an earlier try already read. */
export interface IngestOptions {
  /** When the host stops this run (the job runner's time limit). Reading with the AI stops SAVE_ROOM_MS before. */
  deadline?: number;
  /** The job's last try: a scan's pages still unread are left blank instead of failing it. */
  lastTry?: boolean;
  /** A scan's pages read on an earlier try of this job, by page number. */
  keptScanPages?: Record<string, string>;
  /** Keeps a scan's pages as they are read, for a later try. */
  onScanPages?: (pages: Record<string, string>) => Promise<void>;
}

/** Time kept back from the AI reading for saving the pages, setting up the course and embedding. */
export const SAVE_ROOM_MS = 30_000;
/** A scan isn't started with less time than this for reading it: the job waits for a longer run instead. */
export const MIN_SCAN_READ_MS = 120_000;

/** Thrown when this run has too little time left to read a scan: the job runner queues it again for a long run. */
export class IngestDeferred extends Error {
  readonly deferred = true;
  constructor() {
    super("Waiting for time to read this scan.");
  }
}

/** Fewer characters than this and a document has no text worth studying (a scan, an empty file). */
export const MIN_TEXT_CHARS = 40;

const charsOn = (p: ParsedDocument["pages"][number]) => p.paragraphs.reduce((m, x) => m + x.text.length, 0);

/**
 * A PDF with no text layer, or one where nearly every page holds only a line or two (a scanner's stamp such as
 * "Scanned with …", a page number), is a scan: its words are in the page images.
 */
export function looksScanned(pages: ParsedDocument["pages"]): boolean {
  if (!pages.length) return false;
  const chars = pages.map(charsOn);
  const total = chars.reduce((a, b) => a + b, 0);
  if (total < MIN_TEXT_CHARS) return true;
  const bare = chars.filter((c) => c < 40).length;
  return bare >= pages.length * 0.8 && total / pages.length < 60;
}

/** A photo's title: its first heading, else the first words of its notes (a camera's file name says nothing). */
export function photoTitle(paragraphs: { text: string; heading: boolean }[]): string | undefined {
  const heading = paragraphs.find((p) => p.heading && p.text.length > 3)?.text;
  if (heading) return heading.slice(0, 160);
  const first = paragraphs.find((p) => /[A-Za-z]{3}/.test(p.text) && !p.text.startsWith("|") && !p.text.startsWith("$$") && !p.text.startsWith("["))?.text;
  if (!first) return undefined;
  const words = first.replace(/[$*_`#]/g, "").split(/\s+/).filter(Boolean);
  return (words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "")).slice(0, 160);
}

/** A photo of notes, read by a model that can see. One photo is one page. */
async function parseImage(bytes: Uint8Array, ctx: ParseContext): Promise<ParsedDocument> {
  const v = await import("./vision");
  if (!ctx.aiOk) throw new v.VisionReadError(v.PHOTO_CONSENT_MESSAGE);
  const target = await v.visionTarget(ctx.institutionId);
  if (!target) throw new v.VisionReadError(v.NO_VISION_PHOTO);
  const mime = v.imageMimeOf(bytes) ?? (ctx.mime && /^image\/(jpeg|png|webp)$/.test(ctx.mime) ? ctx.mime : "image/jpeg");
  const { reserveVisionPages } = await import("./vision-budget");
  await reserveVisionPages({ userId: ctx.uploadedBy, institutionId: ctx.institutionId }, 1);
  // Never the photo's hidden details (where it was taken, the phone) to the AI.
  const { stripImageMetadata } = await import("./image-meta");
  const paragraphs = await v.transcribePhoto(
    target,
    { institutionId: ctx.institutionId, userId: ctx.uploadedBy, purpose: "read_photo" },
    { mime, bytes: stripImageMetadata(bytes) },
    { logUsage, deadline: ctx.visionDeadline },
  );
  return { title: photoTitle(paragraphs), pages: [{ pageNo: 1, width: 1, height: 1, paragraphs }] };
}

/**
 * A PDF's text layer, or, when it has none (a scan), its pages read by a model that can see, page by page so
 * citations keep their page numbers. Without such a model the old plain message stays.
 */
async function parsePdfOrScan(bytes: Uint8Array, ctx: ParseContext): Promise<ParsedDocument> {
  const { parsePdf } = await import("./pdf");
  const parsed = await parsePdf(bytes);
  if (!looksScanned(parsed.pages)) return parsed;
  const v = await import("./vision");
  if (!ctx.aiOk) throw new v.VisionReadError(`This PDF looks like a scan. ${v.PHOTO_CONSENT_MESSAGE}`);
  const target = await v.visionTarget(ctx.institutionId);
  if (!target) throw new v.VisionReadError(v.NO_VISION_SCAN);
  if (ctx.visionDeadline != null && ctx.visionDeadline - Date.now() < MIN_SCAN_READ_MS) throw new IngestDeferred();
  try {
    // Pages read on an earlier try are not counted (or sent) again.
    const kept = ctx.scan?.keptScanPages ?? {};
    const keptCount = parsed.pages.filter((p) => typeof kept[p.pageNo] === "string").length;
    if (parsed.pages.length <= v.MAX_SCANNED_PAGES) {
      const { reserveVisionPages } = await import("./vision-budget");
      await reserveVisionPages({ userId: ctx.uploadedBy, institutionId: ctx.institutionId }, parsed.pages.length - keptCount);
    }
    const pages = await v.transcribeScan(target, { institutionId: ctx.institutionId, userId: ctx.uploadedBy, purpose: "read_scan" }, bytes, parsed.pages, {
      logUsage,
      deadline: ctx.visionDeadline,
      kept,
      onPages: ctx.scan?.onScanPages,
      lastTry: ctx.scan?.lastTry,
    });
    const title = parsed.title ?? pages.slice(0, 2).flatMap((p) => p.paragraphs).find((p) => p.heading && p.text.length > 3)?.text.slice(0, 160);
    return { title, pages };
  } catch (err) {
    const msg = `This PDF looks like a scan. ${err instanceof Error ? err.message : "Reading it didn't work."}`;
    throw err instanceof v.VisionReadError ? new v.VisionReadError(msg) : new Error(msg);
  }
}

async function parse(kind: string, bytes: Uint8Array | null, sourceUrl: string | null, ctx: ParseContext): Promise<ParsedDocument> {
  switch (kind) {
    case "pdf":
      return parsePdfOrScan(bytes!, ctx);
    case "image":
      return parseImage(bytes!, ctx);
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

/** The person who uploaded is a student here (or it's their own library), not course staff. */
async function uploadedByLearner(userId: string, institutionId: string | null): Promise<boolean> {
  if (!institutionId) return true;
  const [m] = await db()<{ role: string }[]>`select role from memberships where user_id = ${userId} and institution_id = ${institutionId} and status = 'active'`;
  return !m || m.role === "student";
}

export async function runIngest(documentId: string, opts: IngestOptions = {}): Promise<void> {
  const sql = db();
  const [doc] = await sql<{ id: string; spaceId: string; kind: string; sourceUrl: string | null; title: string; uploadedBy: string | null; institutionId: string | null }[]>`
    update documents d set status = 'processing', error = null from spaces s where d.id = ${documentId} and s.id = d.space_id
    returning d.id, d.space_id, d.kind, d.source_url, d.title, d.uploaded_by, s.institution_id`;
  if (!doc) return;
  const aiOk = await uploaderConsents(doc.uploadedBy);
  const [file] = await sql<{ mime: string; bytes: Uint8Array }[]>`select mime, bytes from document_files where document_id = ${documentId}`;
  let bytes = file ? new Uint8Array(file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength)) : null;
  if (doc.kind === "image" && bytes) {
    // A photo is kept without its hidden details (GPS, the phone, the owner's name), whoever stored it.
    const { stripImageMetadata } = await import("./image-meta");
    const clean = stripImageMetadata(bytes);
    if (clean.byteLength !== bytes.byteLength) {
      await sql`update document_files set bytes = ${Buffer.from(clean)} where document_id = ${documentId}`;
      bytes = clean;
    }
  }
  const visionDeadline = opts.deadline != null && Number.isFinite(opts.deadline) ? opts.deadline - SAVE_ROOM_MS : undefined;
  const parsed =
    doc.kind === "video"
      ? await parseVideo(documentId, doc.sourceUrl, bytes ? { mime: file.mime, bytes } : null, doc.title, aiOk)
      : await parse(doc.kind, bytes, doc.sourceUrl, {
          institutionId: doc.institutionId,
          uploadedBy: doc.uploadedBy,
          aiOk,
          mime: file?.mime ?? null,
          visionDeadline,
          scan: { keptScanPages: opts.keptScanPages, onScanPages: opts.onScanPages, lastTry: opts.lastTry },
        });
  const chunks = chunkPages(parsed.pages);
  const textChars = chunks.reduce((n, c) => n + c.text.length, 0);
  if (textChars < MIN_TEXT_CHARS) {
    throw new Error(
      doc.kind === "pdf"
        ? "No text could be read from this PDF. Upload a PDF with selectable text, or paste the text instead."
        : doc.kind === "video"
          ? "The transcript is too short to study from."
          : doc.kind === "image"
            ? "No words could be read in this photo. Try a clearer, brighter photo taken straight on, or type the notes instead."
            : "No readable text was found in this file.",
    );
  }

  // A photo a student sends is checked like their typed words before anything is made from it. A flagged photo isn't
  // read into the library (the student sees a plain note), and the flag keeps a redacted excerpt for staff.
  if (doc.kind === "image" && doc.uploadedBy && (await uploadedByLearner(doc.uploadedBy, doc.institutionId))) {
    const { checkStudentTextById } = await import("../safety/check");
    const text = parsed.pages.map((p) => p.paragraphs.map((x) => x.text).join("\n")).join("\n").slice(0, 4000);
    const safety = await checkStudentTextById({ userId: doc.uploadedBy, institutionId: doc.institutionId, spaceId: doc.spaceId }, text, "image", documentId);
    if (safety.action === "reply") {
      await sql`delete from document_files where document_id = ${documentId}`;
      throw Object.assign(new Error(safety.severity === "urgent" && safety.reply ? safety.reply : "This photo can't be used here. Try a photo of your course notes."), { final: true });
    }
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
      ((doc.kind === "video" && doc.title === "YouTube video") || /\.(pdf|docx|pptx|txt|md|jpe?g|png|webp)$/i.test(doc.title)) && parsed.title ? parsed.title.slice(0, 160) : doc.title;
    await tx`update documents set status = 'ready', page_count = ${parsed.pages.length}, title = ${betterTitle} where id = ${documentId}`;
  });

  // Course set-up: notes when it was read, and queues the lesson, quiz and flashcards a lecturer asked for.
  const { afterIngestReady } = await import("../setup");
  await afterIngestReady(documentId, aiOk);

  // Embeddings are optional; keyword search works without them. A minor's upload waits for consent: its chunks
  // stay without embeddings (that is the mark) and embedAfterConsent fills them in once consent is recorded.
  // The reading job never waits for the embeddings model: it embeds what the per-minute limit allows right now and
  // ends, so the next uploaded file isn't kept waiting in line. embedLeftovers finishes the rest in the background.
  if (aiOk) await embedDocument(documentId, { waitBudgetMs: 0 });
}

async function uploaderConsents(userId: string | null): Promise<boolean> {
  if (!userId) return true;
  const [u] = await db()<{ needsGuardianConsent: boolean; guardianConsentAt: Date | null }[]>`
    select needs_guardian_consent, guardian_consent_at from users where id = ${userId}`;
  return uploaderAiAllowed(u);
}

/** Passages sent in one embeddings request. */
export const EMBED_BATCH = 64;
/** The most time one document waits in all for a busy embeddings model (a free tier's per-minute limit) before it stops. */
export const EMBED_WAIT_BUDGET_MS = 150_000;

/**
 * How long to wait before trying an embeddings request again, or null when waiting won't help. A per-minute limit
 * (429) waits as long as the provider asks (60 s when it doesn't say); a busy or unreachable model waits a little.
 * A daily limit or any other refusal is not waited for.
 */
export function embedRetryWait(err: unknown): number | null {
  const e = err as { status?: unknown; headers?: { get?: (k: string) => string | null }; message?: unknown; constructor?: { name?: string } };
  const msg = String(e?.message ?? "");
  if (e?.status === 429) {
    if (/PerDay|per day|daily/i.test(msg)) return null;
    const header = Number(e.headers?.get?.("retry-after"));
    if (Number.isFinite(header) && header > 0) return Math.min(60_000, header * 1000);
    const m = /retry(?:Delay"?\s*:\s*"|\s+in\s+)(\d+(?:\.\d+)?)\s*s/i.exec(msg);
    return m ? Math.min(60_000, Math.ceil(Number(m[1]) * 1000)) : 60_000;
  }
  if (typeof e?.status === "number") return [500, 502, 503, 504].includes(e.status) ? 3000 : null;
  return /APIConnection|Timeout/.test(e?.constructor?.name ?? "") || /timed? ?out|fetch failed|econnreset/i.test(msg) ? 3000 : null;
}

/**
 * Adds embeddings to a document's chunks that have none, EMBED_BATCH passages a request. A busy model (a free
 * tier's per-minute limit) is waited for, up to EMBED_WAIT_BUDGET_MS in all, so a long book still gets every
 * passage embedded. Other failures are logged and stop it; keyword search still works.
 */
export interface EmbedOptions {
  sleep?: (ms: number) => Promise<void>;
  waitBudgetMs?: number;
  /** Checked before each wait: true stops (new work arrived that matters more). */
  stopWhen?: () => boolean;
}

export async function embedDocument(documentId: string, opts: EmbedOptions = {}): Promise<number> {
  return (await embedDocumentDetailed(documentId, opts)).done;
}

/** As embedDocument, and also whether it stopped to respect a per-minute limit (paused) rather than failing. */
export async function embedDocumentDetailed(documentId: string, opts: EmbedOptions = {}): Promise<{ done: number; paused: boolean }> {
  const sql = db();
  const pause = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  // A long wait is taken a second at a time when something may need it to stop (a new upload waiting in line).
  const sleep = async (ms: number) => {
    if (!opts.stopWhen) return pause(ms);
    for (let left = ms; left > 0 && !opts.stopWhen(); left -= 1000) await pause(Math.min(1000, left));
  };
  let budget = opts.waitBudgetMs ?? EMBED_WAIT_BUDGET_MS;
  const [space] = await sql<{ institutionId: string | null }[]>`
    select s.institution_id from documents d join spaces s on s.id = d.space_id where d.id = ${documentId}`;
  if (!space) return { done: 0, paused: false };
  const provider = await providerFor(space.institutionId);
  if (!provider?.embeddingModel) return { done: 0, paused: false };
  let done = 0;
  const pace = embedPace(provider);
  const size = embedBatchSize(pace, EMBED_BATCH);
  try {
    const ids = await sql<{ id: number; text: string }[]>`select id, text from chunks where document_id = ${documentId} and embedding is null order by id`;
    for (let i = 0; i < ids.length; i += size) {
      const batch = ids.slice(i, i + size);
      let vecs: number[][] | null;
      // Wait for room in the provider's per-minute limit (shared with every other upload and question).
      if (pace) {
        for (;;) {
          const wait = await takeEmbedSlots(pace, batch.length, pace.forUploads);
          if (!wait) break;
          if (wait > budget || opts.stopWhen?.()) {
            console.info(JSON.stringify({ embed: "paused", reason: "per-minute limit", done, left: ids.length - done }));
            return { done, paused: true };
          }
          budget -= wait;
          await sleep(wait);
        }
      }
      for (;;) {
        try {
          vecs = await embed(provider, { institutionId: space.institutionId, purpose: "embed" }, batch.map((b) => b.text.slice(0, 6000)));
          break;
        } catch (err) {
          const wait = embedRetryWait(err);
          if (wait !== null && (wait > budget || opts.stopWhen?.())) {
            // Not a failure: the rest is finished later (embedLeftovers), and word search covers it meanwhile.
            console.info(JSON.stringify({ embed: "paused", reason: "model busy", done, left: ids.length - done }));
            return { done, paused: true };
          }
          if (wait === null) throw err;
          budget -= wait;
          console.info(JSON.stringify({ embed: "waiting", ms: wait, done, left: ids.length - done }));
          await sleep(wait);
        }
      }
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
  return { done, paused: false };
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

/** A document left with some passages unembedded (a busy free tier) is tried again after this long... */
export const LEFTOVER_RETRY_MS = 10 * 60_000;
/** ...up to this many tries in a row that embed nothing. */
export const LEFTOVER_MAX_TRIES = 6;
export const LEFTOVER_KEY_PREFIX = "app:embed-leftover:";

/**
 * Finishes embedding documents whose reading stopped part-way (a free tier's per-minute limit outlasted the wait):
 * ready documents no longer being read, with passages still unembedded, whose uploader's material may go to the
 * AI. Up to `limit` documents a run. A try that embeds nothing waits LEFTOVER_RETRY_MS, and after LEFTOVER_MAX_TRIES
 * it is given up on (keyword search still works). Returns how many documents got new embeddings.
 */
/** Whether any document still has passages waiting to be made searchable by meaning (same rule as embedLeftovers). */
export async function hasEmbedLeftovers(): Promise<boolean> {
  const sql = db();
  const now = Date.now();
  const [row] = await sql`
    select 1 from documents d left join users u on u.id = d.uploaded_by
    where d.status = 'ready'
      and (u.id is null or not u.needs_guardian_consent or u.guardian_consent_at is not null)
      and exists (select 1 from chunks c where c.document_id = d.id and c.embedding is null)
      and not exists (select 1 from rate_limits r where r.key = ${LEFTOVER_KEY_PREFIX} || d.id::text and r.last_request > ${now}::bigint)
    limit 1`;
  return !!row;
}

export async function embedLeftovers(limit = 3, opts: { stopWhen?: () => boolean; waitBudgetMs?: number } = {}): Promise<number> {
  const sql = db();
  const now = Date.now();
  // Not a document still being read (its reading job embeds what it can itself).
  const docs = await sql<{ id: string }[]>`
    select d.id from documents d left join users u on u.id = d.uploaded_by
    where d.status = 'ready'
      and not exists (select 1 from jobs j where j.kind = 'ingest' and j.status in ('queued', 'running') and j.payload->>'documentId' = d.id::text)
      and (u.id is null or not u.needs_guardian_consent or u.guardian_consent_at is not null)
      and exists (select 1 from chunks c where c.document_id = d.id and c.embedding is null)
      and not exists (select 1 from rate_limits r where r.key = ${LEFTOVER_KEY_PREFIX} || d.id::text and r.last_request > ${now}::bigint)
    order by d.created_at desc limit ${limit}`;
  let n = 0;
  for (const d of docs) {
    if (opts.stopWhen?.()) break;
    const key = LEFTOVER_KEY_PREFIX + d.id;
    const r = await embedDocumentDetailed(d.id, { waitBudgetMs: opts.waitBudgetMs ?? 60_000, stopWhen: opts.stopWhen });
    if (r.done > 0) {
      n++;
      await sql`delete from rate_limits where key = ${key}`;
      continue;
    }
    // Waiting its turn under the per-minute limit is not a failed try.
    if (r.paused) break;
    await sql`
      insert into rate_limits (key, count, last_request) values (${key}, 1, ${now + LEFTOVER_RETRY_MS}::bigint)
      on conflict (key) do update set
        count = rate_limits.count + 1,
        last_request = case when rate_limits.count + 1 >= ${LEFTOVER_MAX_TRIES}::int then ${now + GIVE_UP_MS}::bigint
          else ${now + LEFTOVER_RETRY_MS}::bigint end`;
  }
  return n;
}
