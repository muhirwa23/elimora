/**
 * YouTube videos as study material. Nothing is downloaded or re-hosted: the video plays in YouTube's own embedded
 * player, and only its words are kept, as a transcript with times, so chat, search and the study tools work on it
 * like on a file, and every citation can jump to its moment in the video.
 *
 * The transcript comes from one of two allowed routes:
 * - the student or lecturer pastes it (on YouTube: "...more", then "Show transcript", then copy), or
 * - Gemini watches the public video by its link (Gemini API video understanding; needs GEMINI_API_KEY; public
 *   videos only; the free tier allows 8 hours of video a day).
 * YouTube's own caption files aren't fetched: YouTube blocks that from cloud servers and its terms don't allow it.
 */
import type { Paragraph, ParsedDocument, ParsedPage } from "./types";
import { rateLimitInfo } from "../ai/tts";

/**
 * A reason the video can't be read that trying again soon won't fix (a used-up quota, a private video). The job
 * ends at once with this message, which is written for the student.
 */
export class VideoReadError extends Error {
  readonly final = true;
}

export const PASTE_HINT = "You can paste the video's transcript instead: on YouTube, open the description, choose Show transcript, and copy it.";

const ID = /^[A-Za-z0-9_-]{11}$/;

/** A video's title until YouTube (or the AI) tells us the real one. */
export const VIDEO_DEFAULT_TITLE = "YouTube video";

/** The 11-character video id from any usual YouTube link, or null. */
export function youTubeId(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return ID.test(raw.trim()) ? raw.trim() : null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else {
      const m = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname);
      id = m?.[1] ?? null;
    }
  }
  return id && ID.test(id) ? id : null;
}

export const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** A start time from a link (?t=90, ?t=1m30s, &start=90), in seconds. */
export function startFromUrl(raw: string): number {
  try {
    const u = new URL(raw);
    const t = u.searchParams.get("t") ?? u.searchParams.get("start") ?? "";
    if (/^\d+$/.test(t)) return Number(t);
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
  } catch {
    return 0;
  }
}

/** "1:02:03", "12:05" or "0:07" to seconds; NaN when it isn't a time. */
export function parseClock(s: string): number {
  const m = /^\s*(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:\.\d+)?\s*$/.exec(s);
  if (!m) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function clock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export interface Segment {
  start: number;
  text: string;
}

export interface Chapter {
  start: number;
  title: string;
}

export interface VideoTranscript {
  title?: string;
  summary?: string;
  chapters: Chapter[];
  segments: Segment[];
  source: "pasted" | "gemini";
}

/**
 * Reads a transcript pasted from YouTube's "Show transcript" panel: times on their own lines ("0:07") or at the start
 * of a line ("0:07 some words"), with the words after them. Chapter titles YouTube shows in the panel are kept.
 * Text without any times is accepted too, spread evenly as one block per paragraph (with no times to jump to).
 */
export function parsePastedTranscript(raw: string): Segment[] {
  const lines = raw.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const line of lines) {
    const inline = /^(\d{1,2}:\d{2}(?::\d{2})?)\s+(.+)$/.exec(line);
    const alone = parseClock(line);
    if (!Number.isNaN(alone)) {
      if (cur?.text) out.push(cur);
      cur = { start: alone, text: "" };
    } else if (inline) {
      if (cur?.text) out.push(cur);
      cur = { start: parseClock(inline[1]), text: inline[2] };
    } else if (cur) cur.text = cur.text ? `${cur.text} ${line}` : line;
    else cur = { start: -1, text: line };
    // YouTube writes "2 seconds" / "1 minute, 5 seconds" under each time for screen readers: drop those.
    if (cur && /^(\d+ (hours?|minutes?|seconds?),? ?)+$/i.test(cur.text)) cur.text = "";
  }
  if (cur?.text) out.push(cur);
  return out.map((s) => ({ start: s.start, text: s.text.replace(/\s+/g, " ").trim() })).filter((s) => s.text);
}

/** Whether a pasted transcript has times to jump to. */
export const hasTimes = (segs: Segment[]) => segs.some((s) => s.start >= 0);

/** Reads Gemini's JSON answer (it may come in a code fence); keeps only well-formed parts. */
export function parseGeminiTranscript(text: string): Omit<VideoTranscript, "source"> {
  const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    // An answer cut off at the length limit: keep the segments that are complete.
    const segs: Segment[] = [];
    for (const m of raw.matchAll(/\{\s*"start"\s*:\s*"([\d:]+)"\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g)) {
      segs.push({ start: parseClock(m[1]), text: JSON.parse(`"${m[2]}"`) });
    }
    return { chapters: [], segments: segs.filter((s) => !Number.isNaN(s.start) && s.text.trim()) };
  }
  const time = (v: unknown) => (typeof v === "number" ? v : parseClock(String(v ?? "")));
  const segments = (Array.isArray(data.transcript) ? data.transcript : [])
    .map((s: { start?: unknown; text?: unknown }) => ({ start: time(s?.start), text: String(s?.text ?? "").replace(/\s+/g, " ").trim() }))
    .filter((s) => !Number.isNaN(s.start) && s.text);
  const chapters = (Array.isArray(data.chapters) ? data.chapters : [])
    .map((c: { start?: unknown; title?: unknown }) => ({ start: time(c?.start), title: String(c?.title ?? "").trim().slice(0, 120) }))
    .filter((c) => !Number.isNaN(c.start) && c.title);
  return {
    title: typeof data.title === "string" ? data.title.slice(0, 160) : undefined,
    summary: typeof data.summary === "string" ? data.summary.slice(0, 2000) : undefined,
    chapters: chapters.sort((a, b) => a.start - b.start),
    segments: segments.sort((a, b) => a.start - b.start),
  };
}

const PROMPT = `Transcribe this video for students who will study from it.
Reply with JSON only, in this shape:
{"title": "...", "summary": "3 to 5 sentences on what the video teaches",
 "chapters": [{"start": "MM:SS", "title": "short chapter title"}],
 "transcript": [{"start": "MM:SS", "text": "what is said, word for word"}]}
Rules: the transcript is what is spoken, word for word, in the video's own language, in pieces of about 10 to 30
seconds, each with the time it starts (MM:SS, or H:MM:SS past an hour). Where the video shows formulas, code or
labelled diagrams that matter, add them in square brackets in the piece where they appear. Chapters: 3 to 12, by topic.
Do not add anything that isn't in the video.`;

type Env = Record<string, string | undefined>;

/** Whether Gemini can watch videos with the server's settings. */
export const canWatchVideos = (env: Env = process.env) => !!env.GEMINI_API_KEY?.trim();

/** Asks Gemini to watch a public YouTube video and write its transcript, chapters and summary. */
export async function geminiTranscript(id: string, env: Env = process.env, signal?: AbortSignal): Promise<Omit<VideoTranscript, "source">> {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("No AI model can watch videos here.");
  const base = (env.GEMINI_VIDEO_BASE_URL?.trim() || env.GEMINI_TTS_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
  const model = env.GEMINI_VIDEO_MODEL?.trim() || env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const ask = async () => {
    const started = Date.now();
    const r = await fetch(`${base}/interactions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ model, input: [{ type: "video", uri: watchUrl(id) }, { type: "text", text: PROMPT }] }),
      signal: signal ?? AbortSignal.timeout(200_000),
    });
    // Status and timing only: never the key or the reply.
    console.info(JSON.stringify({ video: r.ok ? "ok" : "failed", status: r.status, model, ms: Date.now() - started }));
    return r;
  };
  let res = await ask();
  if (res.status === 429) {
    const { retryAfterMs, daily } = await rateLimitInfo(res);
    // A per-minute limit clears soon: wait as long as Google asks (up to 45 s) and try once more, here.
    if (!daily && (retryAfterMs ?? 20_000) <= 45_000) {
      await new Promise((r) => setTimeout(r, retryAfterMs ?? 20_000));
      res = await ask();
    }
    if (res.status === 429) {
      if (!res.bodyUsed) await res.text().catch(() => "");
      throw new VideoReadError(
        daily
          ? `The AI's free daily limit for reading videos is used up, so this video couldn't be read today. ${PASTE_HINT} Or try again tomorrow.`
          : `The AI model is busy right now and couldn't read this video. ${PASTE_HINT} Or try again in a few minutes.`,
      );
    }
  }
  if (!res.ok) {
    await res.text().catch(() => "");
    if (res.status === 400 || res.status === 403 || res.status === 404)
      throw new VideoReadError(`The AI model couldn't open this video. It only reads public videos (not private or unlisted ones). ${PASTE_HINT}`);
    throw new Error(`The AI model couldn't read this video (${res.status}). ${PASTE_HINT}`);
  }
  const body = (await res.json()) as { steps?: { type?: string; content?: { type?: string; text?: string }[] }[]; output_text?: string };
  const text =
    body.output_text ??
    (body.steps ?? [])
      .filter((s) => !s.type || s.type === "model_output")
      .flatMap((s) => s.content ?? [])
      .filter((c) => c.type === "text" && c.text)
      .map((c) => c.text)
      .join("");
  return parseGeminiTranscript(text ?? "");
}

/** Title and channel from YouTube's public oEmbed (no key). Null when YouTube can't be reached or won't embed it. */
export async function videoInfo(id: string): Promise<{ title: string; author: string } | null> {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(id))}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { title?: string; author_name?: string };
    return j.title ? { title: String(j.title).slice(0, 160), author: String(j.author_name ?? "").slice(0, 80) } : null;
  } catch {
    return null;
  }
}

/** A paragraph's time, kept in its (otherwise empty) highlight box, so it survives chunking and reaches citations. */
const at = (t: number) => [{ x: 0, y: 0, w: 0, h: 0, t }];

/**
 * Turns a transcript into pages and paragraphs like any document: one page per chapter (or about 5 minutes when
 * there are none), paragraphs of about 45 seconds, each carrying its start time.
 */
export function transcriptToPages(t: Pick<VideoTranscript, "chapters" | "segments">): ParsedPage[] {
  const segs = t.segments;
  if (!segs.length) return [];
  const timed = hasTimes(segs);
  const chapters = timed && t.chapters.length ? t.chapters : [];
  const pages: ParsedPage[] = [];
  let paras: Paragraph[] = [];
  let pageStart = segs[0].start;
  let chapterIdx = -1;
  let buf: Segment | null = null;
  const flushPara = () => {
    if (buf?.text) paras.push({ text: buf.text, heading: false, rects: buf.start >= 0 ? at(buf.start) : [] });
    buf = null;
  };
  const flushPage = () => {
    flushPara();
    if (paras.length) pages.push({ pageNo: pages.length + 1, width: 1, height: 1, paragraphs: paras });
    paras = [];
  };
  for (const s of segs) {
    const nextChapter = chapters.findIndex((c, i) => i > chapterIdx && c.start <= s.start && (chapters[i + 1]?.start ?? Infinity) > s.start);
    if (nextChapter > chapterIdx) {
      flushPage();
      chapterIdx = nextChapter;
      paras.push({ text: chapters[chapterIdx].title, heading: true, rects: at(chapters[chapterIdx].start) });
      pageStart = s.start;
    } else if (!chapters.length && timed && s.start - pageStart >= 300 && !buf) {
      flushPage();
      pageStart = s.start;
    }
    if (!buf) buf = { start: s.start, text: s.text };
    else buf.text += ` ${s.text}`;
    const long = timed ? s.start - buf.start >= 40 : buf.text.split(/\s+/).length >= 90;
    if (long || /[.!?]$/.test(s.text) && buf.text.split(/\s+/).length >= 60) flushPara();
    if (!timed && paras.length >= 8) flushPage();
  }
  flushPage();
  return pages;
}

export function transcriptDocument(t: VideoTranscript, fallbackTitle: string): ParsedDocument {
  return { title: t.title || fallbackTitle, pages: transcriptToPages(t) };
}
