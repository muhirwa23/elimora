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
