/**
 * What a student said back at the "Does that make sense?" beat, in live voice mode:
 * - "continue": a clear yes, carry on ("yes", "got it", "yego", "oui", "d'accord"…)
 * - "simpler": she wants it explained more simply ("simpler", "I don't understand", "oya", "je ne comprends pas"…)
 * - "ignore": only filler or noise ("uh", "hmm", "…"), which is dropped instead of being sent to the tutor
 * - "ask": anything else (a follow-up question, "give me an example", "explain in more detail"…), sent to the tutor.
 */

export type SpokenFollowUp = "continue" | "simpler" | "ask" | "ignore";

const FILLER = /\b(um+|uh+|erm+|er|ah+|hmm+|hm+|mm+)\b/g;

/** Lower-case words only, punctuation and filler ("um", "uh") removed. Accents are folded (d'accord -> daccord). */
export function normalizeSpeech(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘`]/g, "'")
    .replace(/\b(m+)-(h+m*)\b/g, "$1$2")
    .replace(/-/g, " ")
    .replace(/\b(m+h+m+|u+h+ hu+h*)\b/g, " mhm ")
    .replace(FILLER, " ")
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the transcript is empty, punctuation only, or only filler words. */
export function isNoise(raw: string): boolean {
  return normalizeSpeech(raw) === "";
}

const EXAMPLE_OR_DETAIL = /\b(examples?|for instance|more detail|in detail|details?|detailed|step by step|deeper|in depth|elaborate|more explanation|explain more(?! simply)|tell me more|more about|exemple|urugero)\b/;

const SIMPLER =
  /\b(simpler|simple terms|more simply|explain it simply|make it simple|too complicated|too complex|too hard|too difficult|too fast|dont understand|do not understand|didnt understand|did not understand|dont get it|didnt get it|not clear|unclear|confused|lost me|im lost|i am lost|dont follow)\b|^(no|nope|not really|not yet|no not really)$|\b(oya|ntabwo numva|sinumva|subiramo|nabyo ntabwo)\b|^(non|non merci)$|\b(je ne comprends pas|je comprends pas|pas compris|jai pas compris|je nai pas compris|plus simple|plus simplement|explique plus simplement|trop complique|je suis perdu|je suis perdue)\b/;

const AFFIRM = new Set([
  "yes", "yeah", "yea", "yep", "yup", "ya", "ok", "okay", "k", "sure", "alright", "all right", "fine", "cool", "great", "perfect", "sounds good",
  "got it", "i got it", "understood", "i understand", "i see", "makes sense", "that makes sense", "it makes sense", "this makes sense", "clear", "all clear", "all good", "thats clear",
  "carry on", "continue", "next", "go on", "keep going", "go ahead", "move on", "please continue", "please carry on",
  "mhm", "uh huh",
  // Kinyarwanda
  "yego", "nibyo", "ni byo", "ego", "yego komeza", "komeza", "numvise", "ndabyumva", "byumvikanye",
  // French
  "oui", "ouais", "daccord", "je comprends", "compris", "jai compris", "cest bon", "cest clair", "continuer", "continuez", "on continue", "ca va",
]);

const AFFIRM_START = /^(yes|yeah|yea|yep|yup|ok|okay|sure|alright|all right|yego|oui|daccord)\s+/;
const AFFIRM_END = /\s+(please|thanks|thank you|murakoze|merci|s il vous plait)$/;

function isAffirmation(t: string): boolean {
  let s = t;
  for (let i = 0; i < 3; i++) {
    if (AFFIRM.has(s)) return true;
    const next = s.replace(AFFIRM_END, "").replace(AFFIRM_START, "");
    if (next === s) break;
    s = next;
  }
  return AFFIRM.has(s);
}

export function classifySpokenFollowUp(raw: string): SpokenFollowUp {
  if (isNoise(raw)) return "ignore";
  const t = normalizeSpeech(raw);
  // Asking for an example or more detail is a follow-up for the tutor, even if it also says "simpler".
  if (EXAMPLE_OR_DETAIL.test(t)) return "ask";
  if (SIMPLER.test(t)) return "simpler";
  if (isAffirmation(t)) return "continue";
  return "ask";
}

/** A short, friendly message for a speech recognition error, or null when nothing needs saying. */
export function micErrorMessage(code: string): string | null {
  switch (code) {
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is off. Allow it in your browser, or type your question instead.";
    case "no-speech":
      return "I didn't hear anything. Tap the mic to try again, or type.";
    case "audio-capture":
      return "No microphone found. Check your mic or type your question.";
    case "network":
      return "Voice input couldn't connect. Try again, or type your question.";
    default:
      return "Couldn't hear that. Try again or type.";
  }
}

/** Default recognition locale for a bare language code ("fr" -> "fr-FR"). */
const DEFAULT_REGION: Record<string, string> = { en: "en-US", fr: "fr-FR", rw: "rw-RW", sw: "sw-KE" };

/** A BCP-47-looking tag: a 2-3 letter language, then optional script/region/variant subtags. */
const LANG_TAG = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

function normalizeLangTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const tag = raw.trim().replace(/_/g, "-").toLowerCase();
  if (!tag || !LANG_TAG.test(tag)) return null;
  const [lang, ...rest] = tag.split("-");
  if (!rest.length) return DEFAULT_REGION[lang] ?? lang;
  // Canonical case: language lower, script Title, region UPPER.
  const cased = rest.map((p) => (/^[a-z]{4}$/.test(p) ? p[0].toUpperCase() + p.slice(1) : /^([a-z]{2}|\d{3})$/.test(p) ? p.toUpperCase() : p));
  return [lang, ...cased].join("-");
}

/**
 * The language tag for speech recognition, from the first usable candidate: the lesson/study-set language,
 * then the browser's language(s). Bare codes get a default region ("fr" -> "fr-FR", "rw" -> "rw-RW",
 * "en" -> "en-US"); full tags are kept ("fr-CA", "en-GB"). Falls back to "en-US" only when nothing is usable.
 */
export function resolveRecognitionLang(...candidates: Array<string | readonly string[] | null | undefined>): string {
  for (const c of candidates) {
    const list: readonly unknown[] = Array.isArray(c) ? c : [c];
    for (const item of list) {
      const tag = normalizeLangTag(item);
      if (tag) return tag;
    }
  }
  return "en-US";
}

/** How many silent or filler turns in a row hands-free voice mode retries before it waits for a tap. */
export const MAX_SILENT_RELISTENS = 2;

export interface SilentTurnDecision {
  /** The silence count after this turn. */
  silent: number;
  /** "relisten": open the mic again shortly; "stop": stop auto-listening and say nothing was heard; "none": leave it. */
  outcome: "relisten" | "stop" | "none";
}

/**
 * What to do after a turn that heard nothing, or only filler/noise ("uh", "hmm"), at "Does that make sense?".
 * Filler counts exactly like silence, so background noise can't keep reopening the mic forever.
 */
export function decideSilentTurn(input: { silent: number; auto: boolean; voiceMode: boolean; onConfirm: boolean; max?: number }): SilentTurnDecision {
  const max = input.max ?? MAX_SILENT_RELISTENS;
  if (input.auto && input.voiceMode && input.onConfirm && input.silent < max) return { silent: input.silent + 1, outcome: "relisten" };
  if (input.auto && input.onConfirm && input.silent >= max) return { silent: max + 1, outcome: "stop" };
  return { silent: input.silent, outcome: "none" };
}
