import OpenAI from "openai";
import type { Paragraph, ParsedPage } from "./types";
import { GEMINI_DEFAULT_MODEL, isGeminiUrl, logUsage, providerFor, type CallMeta, type ProviderConfig } from "../ai/provider";
import { guardedFetch, guardProvider } from "../ai/provider-fetch";
import { openPdfPages, type PdfPager } from "./pdf-split";

/**
 * Reading photos of notes and scanned PDFs with a model that can see. The words are transcribed as they are
 * (tables as markdown tables, formulas as LaTeX) and split by page, so answers can cite the page they came from.
 * The image itself goes to the model; the text it gives back is stored and, like any upload's text, has personal
 * details cut (../ai/redact) whenever it is sent anywhere again (search embeddings, answers).
 */

type Env = Record<string, string | undefined>;

/** A reason the file can't be read that trying again soon won't fix. The job ends at once with this message. */
export class VisionReadError extends Error {
  readonly final = true;
  /** Nothing else in this file can be read either (a refused key, a used-up daily limit), so stop every request. */
  readonly stopAll: boolean;
  constructor(message: string, opts: { stopAll?: boolean } = {}) {
    super(message);
    this.stopAll = opts.stopAll === true;
  }
}

export const IMAGE_MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
export type ImageExt = keyof typeof IMAGE_MIME;

/** The real type of a photo from its first bytes (a renamed file can't pass as another), or null when it is none of the three. */
export function imageMimeOf(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Gemini takes at most about 20 MB in one request, base64 included; stay under it. */
export const MAX_VISION_BYTES = 14 * 1024 * 1024;
/** Pages asked for in one request, so the answer fits the model's output limit. */
export const PAGES_PER_PART = 15;
/** Parts read at the same time: a 100-page scan (7 parts of 15) is read in one go. */
export const PART_CONCURRENCY = 7;
/** The longest scanned PDF read. */
export const MAX_SCANNED_PAGES = 300;
/** The whole reading of one file, retries included (less when the job runner has less time left). */
export const VISION_DEADLINE_MS = 230_000;

export const PHOTO_CONSENT_MESSAGE = "Reading photos and scanned pages uses the AI, so it waits for a parent's or guardian's consent.";
export const NO_VISION_PHOTO = "Photos of notes can't be read here yet: no AI model that can see pictures is set up. Type or paste the notes instead.";
export const NO_VISION_SCAN =
  "No text could be read from this PDF. It looks like a scan, and no AI model that can read scanned pages is set up here. Upload a PDF with selectable text, or paste the text instead.";

/** How a file reaches a model that can see: Gemini's own API, or an OpenAI-compatible chat endpoint. */
export type VisionTarget =
  | { transport: "gemini"; name: string; baseUrl: string; apiKey: string; model: string }
  | { transport: "openai"; name: string; provider: ProviderConfig; model: string };

export const GEMINI_NATIVE_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

const isDeepSeek = (baseUrl: string) => {
  try {
    return new URL(baseUrl).hostname.endsWith("deepseek.com");
  } catch {
    return false;
  }
};

/** The server's Gemini, from settings only: GEMINI_API_KEY, GEMINI_VISION_MODEL (else the first GEMINI_MODEL), GEMINI_VISION_BASE_URL. */
export function envVisionTarget(env: Env = process.env): VisionTarget | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const model = env.GEMINI_VISION_MODEL?.trim() || (env.GEMINI_MODEL || "").split(",")[0]?.trim() || GEMINI_DEFAULT_MODEL;
  const baseUrl = (env.GEMINI_VISION_BASE_URL?.trim() || env.GEMINI_VIDEO_BASE_URL?.trim() || env.GEMINI_TTS_BASE_URL?.trim() || GEMINI_NATIVE_BASE_URL).replace(/\/$/, "");
  return { transport: "gemini", name: "Google Gemini", baseUrl, apiKey, model };
}

/**
 * Which model reads a file for this institution. An institution with its own AI provider keeps its files there:
 * Gemini through its own API, another OpenAI-compatible provider through chat (DeepSeek can't see, so none).
 * Otherwise the server's Gemini. Null when nothing here can see.
 */
export function visionTargetFor(p: ProviderConfig | null, env: Env = process.env): VisionTarget | null {
  if (p?.source === "institution") {
    if (p.gemini || isGeminiUrl(p.baseUrl)) {
      const base = (env.GEMINI_VISION_BASE_URL?.trim() || GEMINI_NATIVE_BASE_URL).replace(/\/$/, "");
      return { transport: "gemini", name: p.name, baseUrl: base, apiKey: p.apiKey, model: p.defaultModel };
    }
    if (isDeepSeek(p.baseUrl)) return null;
    return { transport: "openai", name: p.name, provider: p, model: p.defaultModel };
  }
  const gemini = envVisionTarget(env);
  if (gemini) return gemini;
  // A generic server provider (ELIMORA_LLM_*) may see; DeepSeek can't.
  if (p && !p.deepseek && !isDeepSeek(p.baseUrl)) return { transport: "openai", name: p.name, provider: p, model: p.defaultModel };
  return null;
}

export async function visionTarget(institutionId: string | null): Promise<VisionTarget | null> {
  return visionTargetFor(await providerFor(institutionId));
}

/* ---------------------------------------------------------------- prompts */

const RULES = `Rules:
- Copy the words exactly as written, in the language they are written in. Do not summarise, explain, correct or add anything.
- Keep headings as markdown headings (#, ##), lists as lists, and paragraphs separated by a blank line.
- Write every table as a markdown table with a header row.
- Write every formula, equation and chemical equation in LaTeX: $...$ inside a line, $$...$$ on its own line. Write a money dollar sign as \\$.
- For a diagram or picture, write one short line in square brackets saying what it shows, with any labels on it, like [Diagram: a leaf cell, labelled chloroplast, nucleus, vacuole].
- If a word can't be read, write [unclear]. Never guess words that aren't there.
- Leave out page furniture that repeats on every page (running headers, footers, watermarks).
- Reply with the transcription only: no introduction, no comments, no code fences.`;

export const PHOTO_PROMPT = `This is a photo of study notes, a textbook page, a handout or a board. Transcribe all the text in it.
${RULES}
If the photo has no readable text at all, reply with exactly: [no text]`;

/** Asks for pages `from`..`to` of a scanned PDF, each one under its own marker so the text can be split by page. */
export function scanPrompt(from: number, to: number, total: number): string {
  return `This PDF has ${total} pages, scanned or photographed, so it has no text layer. Transcribe pages ${from} to ${to} only.
Start each page with a line of its own that says exactly "=== Page N ===", where N is the page's number in the PDF file (1 is the first page), not the number printed on it. Write a marker for every page from ${from} to ${to}, in order, even a blank one (then write [blank page] under it).
${RULES}`;
}

/* ---------------------------------------------------------------- parsing the answer */

const MARKER = /^[ \t]*(?:=+|#+|\*\*)?[ \t]*Page[ \t]+(\d+)[ \t]*(?:=+|\*\*)?[ \t]*$/gim;

/** Cuts a fenced answer down to what is inside the fence. */
function unfence(text: string): string {
  const t = text.trim();
  const m = /^```[a-z]*\n([\s\S]*?)\n?```$/i.exec(t);
  return m ? m[1] : t;
}

/** Splits a page-by-page transcription at its "=== Page N ===" markers. Text before the first marker is dropped. */
export function splitByPageMarkers(text: string): Map<number, string> {
  const out = new Map<number, string>();
  const body = unfence(text);
  const marks = [...body.matchAll(MARKER)];
  for (let i = 0; i < marks.length; i++) {
    const n = Number(marks[i][1]);
    const start = marks[i].index! + marks[i][0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index! : body.length;
    const piece = body.slice(start, end).trim();
    // The same page twice (a model repeating itself): keep the longer reading.
    if (!out.has(n) || piece.length > (out.get(n) ?? "").length) out.set(n, piece);
  }
  return out;
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
/** A table longer than this many words is split into parts that each repeat its header, so every part is citable. */
const TABLE_WORDS = 180;
const countWords = (s: string) => s.split(/\s+/).filter(Boolean).length;

function tableParagraphs(lines: string[]): Paragraph[] {
  const hasHeader = lines.length > 1 && TABLE_RULE.test(lines[1]);
  const head = hasHeader ? lines.slice(0, 2) : [];
  const rows = hasHeader ? lines.slice(2) : lines;
  const out: Paragraph[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length) out.push({ text: [...head, ...cur].join("\n"), heading: false, rects: [] });
    cur = [];
  };
  for (const r of rows) {
    if (cur.length && countWords([...head, ...cur, r].join(" ")) > TABLE_WORDS) flush();
    cur.push(r);
  }
  flush();
  if (!out.length && head.length) out.push({ text: head.join("\n"), heading: false, rects: [] });
  return out;
}

/**
 * Turns a markdown transcription into paragraphs: headings (# lines) on their own, tables and $$ formula blocks
 * kept whole with their line breaks, other blocks joined into one line each. "[blank page]" and "[no text]" go.
 */
export function markdownParagraphs(md: string): Paragraph[] {
  const out: Paragraph[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let buf: string[] = [];
  const flushText = () => {
    const text = buf.join(" ").replace(/\s+/g, " ").trim();
    buf = [];
    if (!text || /^\[(blank page|no text)\]$/i.test(text)) return;
    out.push({ text, heading: false, rects: [] });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flushText();
      continue;
    }
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(trimmed);
    if (h) {
      flushText();
      out.push({ text: h[1].replace(/\*\*/g, "").trim(), heading: true, rects: [] });
      continue;
    }
    if (TABLE_ROW.test(line)) {
      flushText();
      const rows: string[] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(lines[i++].trim());
      i--;
      out.push(...tableParagraphs(rows));
      continue;
    }
    if (trimmed.startsWith("$$")) {
      flushText();
      const block = [trimmed];
      if (!(trimmed.length > 2 && trimmed.endsWith("$$") && trimmed !== "$$")) {
        while (++i < lines.length) {
          block.push(lines[i].trim());
          if (lines[i].trim().endsWith("$$")) break;
        }
      }
      out.push({ text: block.join("\n").trim(), heading: false, rects: [] });
      continue;
    }
    // A list item starts its own paragraph so short items don't run together.
    if (/^([-*•]|\d+[.)])\s+/.test(trimmed)) flushText();
    buf.push(trimmed);
  }
  flushText();
  return out;
}

/* ---------------------------------------------------------------- calling the model */

export interface VisionAnswer {
  text: string;
  /** The model stopped because it ran out of room, so the end may be missing. */
  truncated: boolean;
  promptTokens: number;
  completionTokens: number;
}

export interface VisionDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Writes the usage row; tests leave it out to skip the database. */
  logUsage?: typeof logUsage;
  /** The latest time the reading may run to (the job runner's time left); VISION_DEADLINE_MS from now at most. */
  deadline?: number;
}

/** What reading a scan can carry over from an earlier try of the same job. */
export interface ScanDeps extends VisionDeps {
  /** Pages already read, by page number: not asked for again. */
  kept?: Record<string, string>;
  /** Called with the pages each request read, so a retry of the job can skip them. */
  onPages?: (pages: Record<string, string>) => Promise<void> | void;
  /** The job's last try: pages still unread at the end are left blank rather than failing the job. */
  lastTry?: boolean;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
    readonly daily: boolean,
  ) {
    super(`The AI model answered ${status}.`);
  }
}

/** The wait Google asks for after a 429 (RetryInfo), and whether the limit is counted per day. */
async function limitInfo(res: Response): Promise<{ retryAfterMs: number | null; daily: boolean }> {
  const header = Number(res.headers.get("retry-after"));
  let retryAfterMs = Number.isFinite(header) && header > 0 ? header * 1000 : null;
  let daily = false;
  try {
    const raw = await res.text();
    const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(raw);
    if (m) retryAfterMs = Math.round(Number(m[1]) * 1000);
    daily = /PerDay/i.test(raw);
  } catch {
    /* no body */
  }
  return { retryAfterMs, daily };
}

const withStop = (timeoutMs: number, stop?: AbortSignal) => (stop ? AbortSignal.any([AbortSignal.timeout(timeoutMs), stop]) : AbortSignal.timeout(timeoutMs));

async function callGemini(
  t: Extract<VisionTarget, { transport: "gemini" }>,
  mime: string,
  data: string,
  prompt: string,
  timeoutMs: number,
  f: typeof fetch,
  stop?: AbortSignal,
): Promise<VisionAnswer> {
  const res = await f(`${t.baseUrl}/models/${encodeURIComponent(t.model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": t.apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data } }, { text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 32_768 },
    }),
    signal: withStop(timeoutMs, stop),
  });
  if (!res.ok) {
    const info = res.status === 429 ? await limitInfo(res) : (await res.text().catch(() => ""), { retryAfterMs: null, daily: false });
    throw new HttpError(res.status, info.retryAfterMs, info.daily);
  }
  const body = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  const c = body.candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought && p.text).map((p) => p.text).join("");
  return {
    text,
    truncated: c?.finishReason === "MAX_TOKENS",
    promptTokens: body.usageMetadata?.promptTokenCount ?? 0,
    completionTokens: (body.usageMetadata?.candidatesTokenCount ?? 0) + (body.usageMetadata?.thoughtsTokenCount ?? 0),
  };
}

async function callOpenAi(
  t: Extract<VisionTarget, { transport: "openai" }>,
  mime: string,
  data: string,
  prompt: string,
  timeoutMs: number,
  f: typeof fetch,
  stop?: AbortSignal,
): Promise<VisionAnswer> {
  const client = new OpenAI({
    baseURL: t.provider.baseUrl,
    apiKey: t.provider.apiKey,
    maxRetries: 0,
    timeout: timeoutMs,
    fetch: guardProvider(t.provider) ? guardedFetch : f,
  });
  const dataUrl = `data:${mime};base64,${data}`;
  const part =
    mime === "application/pdf"
      ? ({ type: "file", file: { filename: "scan.pdf", file_data: dataUrl } } as const)
      : ({ type: "image_url", image_url: { url: dataUrl, detail: "high" } } as const);
  try {
    const res = await client.chat.completions.create(
      {
        model: t.model,
        temperature: 0,
        max_tokens: 16_000,
        messages: [{ role: "user", content: [part, { type: "text", text: prompt }] }],
      },
      stop ? { signal: stop } : undefined,
    );
    const choice = res.choices[0];
    return {
      text: choice?.message?.content ?? "",
      truncated: choice?.finish_reason === "length",
      promptTokens: res.usage?.prompt_tokens ?? 0,
      completionTokens: res.usage?.completion_tokens ?? 0,
    };
  } catch (err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number") {
      const headers = (err as { headers?: Headers }).headers;
      const ra = Number(headers?.get?.("retry-after"));
      throw new HttpError(status, Number.isFinite(ra) && ra > 0 ? ra * 1000 : null, /PerDay/i.test(String((err as Error).message)));
    }
    throw err;
  }
}

const transient = (err: unknown) =>
  err instanceof HttpError ? [408, 409, 429, 500, 502, 503, 504].includes(err.status) : /timeout|timed out|abort|fetch failed|econnreset|connection/i.test(String((err as Error)?.name) + " " + String((err as Error)?.message));

/**
 * One request to the model, tried again once after a short wait when it is busy (or as long as a per-minute limit
 * asks, up to 45 s). Every try is counted in ai_usage, with tokens only: never the file or the text.
 */
export async function askVision(
  t: VisionTarget,
  meta: CallMeta,
  file: { mime: string; bytes: Uint8Array },
  prompt: string,
  opts: { deadline: number; signal?: AbortSignal } & Omit<VisionDeps, "deadline">,
): Promise<VisionAnswer> {
  const f = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const stop = opts.signal;
  // A wait between tries ends early when the job gives up.
  const pause = (ms: number) =>
    stop ? Promise.race([sleep(ms), new Promise<void>((r) => (stop.aborted ? r() : stop.addEventListener("abort", () => r(), { once: true })))]) : sleep(ms);
  const log = opts.logUsage;
  const data = Buffer.from(file.bytes).toString("base64");
  let last: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const left = opts.deadline - Date.now();
    if (left < 5000 || stop?.aborted) break;
    const startedAt = Date.now();
    try {
      const a =
        t.transport === "gemini" ? await callGemini(t, file.mime, data, prompt, left, f, stop) : await callOpenAi(t, file.mime, data, prompt, left, f, stop);
      console.info(JSON.stringify({ vision: "ok", model: t.model, ms: Date.now() - startedAt, tries: attempt + 1 }));
      await log?.(meta, { provider: t.name, model: t.model, usage: { prompt_tokens: a.promptTokens, completion_tokens: a.completionTokens }, startedAt, ok: true, fallback: false });
      return a;
    } catch (err) {
      last = err;
      // Status and timing only: never the key, the file or the reply.
      console.warn(JSON.stringify({ vision: "failed", model: t.model, status: err instanceof HttpError ? err.status : (err as Error)?.name ?? "error", ms: Date.now() - startedAt }));
      await log?.(meta, { provider: t.name, model: t.model, startedAt, ok: false, fallback: false });
      if (stop?.aborted || !transient(err)) break;
      if (err instanceof HttpError && err.status === 429 && err.daily) break;
      const wait = err instanceof HttpError && err.status === 429 ? Math.min(45_000, err.retryAfterMs ?? 15_000) : 2000 * (attempt + 1);
      if (opts.deadline - Date.now() < wait + 10_000) break;
      await pause(wait);
    }
  }
  throw readFailure(last);
}

/** A plain message for a failed reading. Busy models are worth another go later (the job retries); the rest are final. */
function readFailure(err: unknown): Error {
  if (err instanceof HttpError) {
    if (err.status === 429 && err.daily)
      return new VisionReadError("The AI's daily limit for reading pictures is used up, so this file couldn't be read today. Try again tomorrow, or paste the text instead.", { stopAll: true });
    if (err.status === 429) return new Error("The AI model is busy reading other files. Algojua will try again in a moment.");
    if (err.status === 401 || err.status === 403) return new VisionReadError("The AI model that reads pictures refused its key. An admin needs to check the AI settings.", { stopAll: true });
    if (err.status === 400 || err.status === 413 || err.status === 415 || err.status === 422)
      return new VisionReadError("The AI model couldn't open this file. Try a clearer photo or a smaller file, or paste the text instead.");
    if (err.status === 404) return new VisionReadError("The AI model set up here can't read pictures. An admin needs to check the AI settings.", { stopAll: true });
    return new Error("The AI model couldn't read this file just now. Algojua will try again in a moment.");
  }
  return new Error("The AI model took too long to read this file. Algojua will try again in a moment.");
}

/* ---------------------------------------------------------------- photos and scans */

export async function transcribePhoto(t: VisionTarget, meta: CallMeta, file: { mime: string; bytes: Uint8Array }, deps: VisionDeps = {}): Promise<Paragraph[]> {
  if (file.bytes.byteLength > MAX_VISION_BYTES) throw new VisionReadError(`This photo is too big to read (over ${Math.round(MAX_VISION_BYTES / 1024 / 1024)} MB). Take it again at a lower size, or crop it.`);
  const a = await askVision(t, meta, file, PHOTO_PROMPT, { ...deps, deadline: visionDeadline(deps.deadline) });
  // A photo answered with markers anyway (a two-page spread): keep all of the words.
  const text = unfence(a.text).replace(MARKER, "");
  return markdownParagraphs(text);
}

/** VISION_DEADLINE_MS from now, or the caller's deadline when that is sooner. */
export const visionDeadline = (cap?: number) => Math.min(Date.now() + VISION_DEADLINE_MS, cap ?? Infinity);

/** Page ranges of at most `size` pages: [1,15], [16,30], ... */
export function pageParts(total: number, size = PAGES_PER_PART): [number, number][] {
  const out: [number, number][] = [];
  for (let from = 1; from <= total; from += size) out.push([from, Math.min(total, from + size - 1)]);
  return out;
}

/** Runs `work` on each item, at most `limit` at a time, keeping the order of the results. */
export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i], i);
    }
  });
  await Promise.all(lanes);
  return out;
}

/** Runs of page numbers next to each other, each at most `size` long: [3,4,5,9] with size 2 gives [3,4], [5,5], [9,9]. */
export function pageRuns(pageNos: number[], size: number): [number, number][] {
  const runs: [number, number][] = [];
  for (const n of [...pageNos].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && n === last[1] + 1 && n - last[0] < size) last[1] = n;
    else runs.push([n, n]);
  }
  return runs;
}

/** Shown when some pages of a scan failed and the job will try them again (pages already read are kept). */
export const SCAN_PARTLY_READ = "Some pages of this scan couldn't be read yet. Algojua will try again in a moment.";

/** One request's pages: a small PDF of only those pages, or the whole file when it can't be cut. */
interface ScanPart {
  from: number;
  to: number;
  file: { mime: string; bytes: Uint8Array };
  prompt: string;
  /** The page numbers in the answer are counted from the start of this part, not of the whole file. */
  offset: number;
}

/**
 * The parts for some page ranges. A part of its own pages is cut out of the scan; one still too big to send is
 * halved until it fits. Without a pager (the PDF can't be cut) every part is the whole file, asked for a range.
 */
function scanParts(ranges: [number, number][], total: number, pager: PdfPager | null, whole: Uint8Array): ScanPart[] {
  if (!pager) return ranges.map(([from, to]) => ({ from, to, file: { mime: "application/pdf", bytes: whole }, prompt: scanPrompt(from, to, total), offset: 0 }));
  const out: ScanPart[] = [];
  const cut = (from: number, to: number) => {
    const bytes = pager.extract(from, to);
    if (bytes.byteLength > MAX_VISION_BYTES) {
      if (from === to) throw new VisionReadError(`Page ${from} of this scan is too big to read (over ${Math.round(MAX_VISION_BYTES / 1024 / 1024)} MB). Scan it again at a lower quality.`);
      const mid = Math.floor((from + to) / 2);
      cut(from, mid);
      cut(mid + 1, to);
      return;
    }
    out.push({ from, to, file: { mime: "application/pdf", bytes }, prompt: scanPrompt(1, to - from + 1, to - from + 1), offset: from - 1 });
  };
  for (const [from, to] of ranges) cut(from, to);
  return out;
}

/**
 * Reads a PDF without a text layer, part by part, and fills each page's paragraphs (its size stays as it was, so
 * the scan is still shown as it is and citations land on the right page).
 *
 * Each request sends only its own pages (cut out by ./pdf-split), so a 300-page scan is paid for once, not once a
 * part. A part that fails leaves its pages for a second pass in smaller parts; a failure that stops everything (a
 * refused key, a used-up daily limit) stops the other requests too. Pages already read (`kept`, from an earlier try
 * of the job) are not asked for again, and each part's pages are handed to `onPages` as they come.
 */
export async function transcribeScan(t: VisionTarget, meta: CallMeta, bytes: Uint8Array, pages: ParsedPage[], deps: ScanDeps = {}): Promise<ParsedPage[]> {
  const total = pages.length;
  if (total > MAX_SCANNED_PAGES) throw new VisionReadError(`This scanned PDF has ${total} pages. Algojua reads scans of up to ${MAX_SCANNED_PAGES} pages: split it into smaller files.`);
  const opened = openPdfPages(bytes);
  const pager = opened && opened.pageCount === total ? opened : null;
  if (!pager && bytes.byteLength > MAX_VISION_BYTES)
    throw new VisionReadError(`This scanned PDF is too big to read (over ${Math.round(MAX_VISION_BYTES / 1024 / 1024)} MB). Split it into smaller files, or scan it at a lower quality.`);
  if (!pager) console.warn(JSON.stringify({ vision: "scan-sent-whole", pages: total }));
  const { kept, onPages, lastTry, deadline: cap, ...callDeps } = deps;
  const deadline = visionDeadline(cap);
  const found = new Map<number, string>();
  for (const [k, text] of Object.entries(kept ?? {})) {
    const n = Number(k);
    if (Number.isInteger(n) && n >= 1 && n <= total && typeof text === "string") found.set(n, text);
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), Math.max(0, deadline - Date.now()));
  timer.unref?.();
  const failed = new Set<number>();
  let fatal: VisionReadError | null = null;
  let lastError: unknown = null;
  const read = async (part: ScanPart) => {
    if (stop.signal.aborted) {
      for (let n = part.from; n <= part.to; n++) if (!found.has(n)) failed.add(n);
      return;
    }
    try {
      const a = await askVision(t, meta, part.file, part.prompt, { ...callDeps, deadline, signal: stop.signal });
      const got: Record<string, string> = {};
      for (const [m, text] of splitByPageMarkers(a.text)) {
        const n = m + part.offset;
        if (n >= part.from && n <= part.to && !found.has(n)) {
          found.set(n, text);
          got[n] = text;
        }
      }
      for (let n = part.from; n <= part.to; n++) failed.delete(n);
      if (Object.keys(got).length) {
        try {
          await onPages?.(got);
        } catch (err) {
          console.warn(JSON.stringify({ vision: "keep-pages-failed", error: (err as Error)?.name }));
        }
      }
    } catch (err) {
      lastError = err;
      for (let n = part.from; n <= part.to; n++) if (!found.has(n)) failed.add(n);
      if (err instanceof VisionReadError && err.stopAll) {
        fatal ??= err;
        stop.abort();
      }
    }
  };
  try {
    const todo = pages.map((p) => p.pageNo).filter((n) => !found.has(n));
    await mapLimit(scanParts(pageRuns(todo, PAGES_PER_PART), total, pager, bytes), PART_CONCURRENCY, read);
    // One more go, in smaller parts, for pages that came back missing (the model ran out of room) or whose part failed.
    const missing = pages.map((p) => p.pageNo).filter((n) => !found.has(n));
    if (!fatal && missing.length && found.size > 0 && deadline - Date.now() > 30_000 && !stop.signal.aborted) {
      await mapLimit(scanParts(pageRuns(missing, Math.ceil(PAGES_PER_PART / 2)), total, pager, bytes), PART_CONCURRENCY, read);
    }
  } finally {
    clearTimeout(timer);
  }
  if (fatal) throw fatal;
  if (found.size === 0) {
    if (failed.size && lastError instanceof Error) throw lastError;
    throw new VisionReadError("The AI model couldn't find any words on these scanned pages. Try a clearer scan, or paste the text instead.");
  }
  // Pages whose request failed are tried again by the job, unless this was its last try (then they stay blank).
  if ([...failed].some((n) => !found.has(n)) && !lastTry) throw new Error(SCAN_PARTLY_READ);
  return pages.map((p) => ({ ...p, paragraphs: markdownParagraphs(found.get(p.pageNo) ?? "") }));
}
