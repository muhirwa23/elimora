import { isYouTubeLink, normaliseUrl } from "@/components/AddMaterial";

/** "Time to learn, {firstName}" from the signed-in user's name; just "Time to learn" when there is no usable name. */
export function firstNameOf(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  // An email address used as a display name is not a first name.
  if (!first || first.includes("@")) return null;
  return first;
}

export function learnGreeting(name: string | null | undefined): string {
  const first = firstNameOf(name);
  return first ? `Time to learn, ${first}` : "Time to learn";
}

export type OmniboxIntent =
  | { kind: "empty" }
  | { kind: "youtube"; url: string }
  | { kind: "web"; url: string }
  | { kind: "text"; text: string; title: string };

/** A YouTube address typed without "https://", e.g. "youtu.be/…" or "www.youtube.com/watch?v=…". */
const BARE_YOUTUBE = /^(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\/\S+$/i;
/** A bare web address such as "en.wikipedia.org/wiki/Photosynthesis" (a dot, a real-looking TLD, no spaces). */
const BARE_WEB = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;

/** Shortest text the documents API accepts for pasted notes. */
export const MIN_TEXT_CHARS = 20;
/** Longest pasted notes the documents API accepts. */
export const MAX_TEXT_CHARS = 400_000;

/** Sensible title for notes or a question typed into the omnibox: its first line, trimmed to a word boundary. */
export function titleFromText(text: string, max = 60): string {
  const line = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
    .find(Boolean) ?? "";
  const clean = line.replace(/\s+/g, " ");
  if (!clean) return "My notes";
  if (clean.length <= max) return clean.replace(/[\s.,;:]+$/, "") || "My notes";
  const cut = clean.slice(0, max);
  const atWord = cut.lastIndexOf(" ");
  return (atWord > max * 0.5 ? cut.slice(0, atWord) : cut).replace(/[\s.,;:]+$/, "") + "…";
}

/**
 * What the omnibox should do with what the user typed or pasted:
 * a YouTube link, any other web address, or plain notes / a question / a topic.
 * Only a single address on its own counts as a link; text that merely mentions a URL stays text.
 */
export function classifyOmniboxInput(raw: string): OmniboxIntent {
  const text = raw.trim();
  if (!text) return { kind: "empty" };
  if (!/\s/.test(text)) {
    if (isYouTubeLink(text) || BARE_YOUTUBE.test(text)) {
      return { kind: "youtube", url: /^https?:\/\//i.test(text) ? text : `https://${text}` };
    }
    const explicit = /^https?:\/\//i.test(text);
    if (explicit || BARE_WEB.test(text)) {
      const url = normaliseUrl(text);
      if (url) return { kind: "web", url };
    }
  }
  return { kind: "text", text, title: titleFromText(text) };
}

/** Study tools the home quick actions can open in the document workspace (?tool=). */
export const OMNIBOX_TOOLS = ["summary", "quiz", "flashcards", "whiteboard"] as const;
export type OmniboxTool = (typeof OMNIBOX_TOOLS)[number];

/** Longest question passed to the chat via ?ask=. */
export const MAX_ASK_CHARS = 500;
/** Longest focus the study-set API accepts (options.focus). */
export const MAX_FOCUS_CHARS = 200;

export function isOmniboxTool(value: string | null | undefined): value is OmniboxTool {
  return Boolean(value) && (OMNIBOX_TOOLS as readonly string[]).includes(value as string);
}

/**
 * Address of a document opened from the home omnibox.
 * - A quick action opens its tool (?tool=) and, when the user typed something, passes that text as the tool's
 *   focus (?focus=). It never adds ?ask=, so no hidden chat answer is generated in the background.
 * - A direct submit (no tool) sends typed text to the chat as ?ask=, as before.
 * So ?tool= and ?ask= are mutually exclusive by construction.
 */
export function documentHandoffHref(id: string, opts: { tool?: OmniboxTool | null; text?: string | null }): string {
  const q = new URLSearchParams();
  const text = (opts.text ?? "").trim();
  if (opts.tool) {
    q.set("tool", opts.tool);
    if (text) q.set("focus", text.slice(0, MAX_FOCUS_CHARS));
  } else if (text) {
    q.set("ask", text.slice(0, MAX_ASK_CHARS));
  }
  const s = q.toString();
  return `/app/docs/${encodeURIComponent(id)}${s ? `?${s}` : ""}`;
}

export interface DocumentHandoff {
  /** Valid study tool from ?tool=, else null. */
  tool: OmniboxTool | null;
  /** Question for the chat from ?ask=; always null when a tool is opened. */
  ask: string | null;
  /** Focus for the tool from ?focus=; only meaningful with a tool. */
  focus: string | null;
  /** Whether the address carries any one-shot handoff parameter that should be cleaned up. */
  present: boolean;
}

/** Reads the one-shot handoff parameters of a document address. A tool wins over ?ask= in old or hand-edited links. */
export function readDocumentHandoff(search: { get(name: string): string | null; has(name: string): boolean }): DocumentHandoff {
  const rawTool = search.get("tool");
  const tool = isOmniboxTool(rawTool) ? rawTool : null;
  const rawAsk = search.get("ask");
  const ask = !tool && rawAsk ? rawAsk.slice(0, MAX_ASK_CHARS) : null;
  const rawFocus = tool ? search.get("focus")?.trim() : "";
  const focus = rawFocus ? rawFocus.slice(0, MAX_FOCUS_CHARS) : null;
  return { tool, ask, focus, present: search.has("tool") || search.has("ask") || search.has("focus") };
}

/** The query string (without "?") with the one-shot handoff parameters tool, ask and focus removed. */
export function stripHandoffParams(search: string): string {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  q.delete("tool");
  q.delete("ask");
  q.delete("focus");
  return q.toString();
}
