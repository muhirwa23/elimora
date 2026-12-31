// Cuts personal details out of text before it leaves for an outside AI provider: email addresses, phone numbers,
// Rwandan national ID numbers and payment card numbers become neutral tags. Course material is full of numbers
// (years, amounts, formulas, page numbers, ISBNs, table rows), so every number rule is narrow on purpose: a number
// is only replaced when its length, grouping and prefix all look like a personal detail, and ID and card numbers
// also need a word such as "ID" or "card" just before them.

export const REDACTION_TAGS = { email: "[email]", phone: "[phone]", nationalId: "[national ID]", card: "[card]" } as const;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}/g;

/**
 * A run of digit groups joined by one space, no-break space or hyphen, with an optional leading "+" and optional
 * "(...)" groups. It may not touch a letter, a digit, a decimal point or a thousands comma on either side, so
 * "6CO2", "3.14159…", "100,000" and "x-1234…" never start one.
 */
const NUMBER_RUN = /(?<![\p{L}\p{N}_.,/+-])(\+?)((?:\(\d{1,5}\)|\d+)(?:[ \u00a0-]?(?:\(\d{1,5}\)|\d+))*)(?![\p{L}\p{N}_]|[.,]\d)/gu;

/** Luhn check, as used by payment cards. */
export function passesLuhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function isIsbn13(digits: string): boolean {
  if (!/^97[89]\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += (digits.charCodeAt(i) - 48) * (i % 2 ? 3 : 1);
  return sum % 10 === 0;
}

const sameGroups = (groups: number[], shape: number[]) => groups.length === shape.length && groups.every((g, i) => g === shape[i]);

/** Groups of four with a shorter last group (4-4-4-4, 4-4-4-1…), Amex style 4-6-5, or one unbroken run. */
function cardGrouping(groups: number[]): boolean {
  if (groups.length === 1) return true;
  if (sameGroups(groups, [4, 6, 5]) || sameGroups(groups, [4, 6, 4])) return true;
  return groups.slice(0, -1).every((g) => g === 4) && groups[groups.length - 1] >= 1 && groups[groups.length - 1] <= 4;
}

/** Rwanda's ID card prints the 16 digits as 1 1990 8 0012345 0 12; people also write it in fours or unbroken. */
function nationalIdGrouping(groups: number[]): boolean {
  return groups.length === 1 || sameGroups(groups, [1, 4, 1, 7, 1, 2]) || sameGroups(groups, [4, 4, 4, 4]);
}

/**
 * The Rwandan ID structure: 1 (Rwandan citizen) + birth year 1900-2025 + 7 (female) or 8 (male), then a 7-digit
 * sequence, 1 issue digit and 2 check digits. Only about 1 in 400 random 16-digit numbers that start with 1 fit it,
 * and big powers of two, factorials and timestamps do not.
 */
export function hasRwandanIdStructure(digits: string): boolean {
  return /^1(?:19\d\d|20[01]\d|202[0-5])[78]\d{10}$/.test(digits);
}

/** How far before a number a context word may stand ("ID: ", "Visa card no. "). */
const CONTEXT_WINDOW = 30;
const TAG_TEXT = /\[(?:email|phone|national ID|card)\]/g;
const ID_CONTEXT = /(?<![\p{L}\p{N}_])(?:id|nid|indangamuntu|irangamuntu|identity|identité)(?![\p{L}\p{N}_])/iu;
const CARD_CONTEXT = /(?<![\p{L}\p{N}_])(?:cards?|visa|master ?card|carte|ikarita|amex|american express)(?![\p{L}\p{N}_])/iu;
const PHONE_CONTEXT = /(?<![\p{L}\p{N}_])(?:tel|tél|phone|telephone|téléphone|telefone|telefoni|call|whatsapp|mob|mobile|cell)(?![\p{L}])/iu;

/** The text just before a number, without tags an earlier pass wrote, so that "[phone]" never counts as a word. */
function contextBefore(before: string): string {
  return before.slice(-CONTEXT_WINDOW).replace(TAG_TEXT, " ");
}

/** What a number run is, or null when it should stay as it is. */
export function classifyNumber(run: string, plus: boolean, before: string): keyof typeof REDACTION_TAGS | null {
  const digits = run.replace(/\D/g, "");
  const groups = run.split(/[ \u00a0-]|(?=\()|(?<=\))/).map((g) => g.replace(/\D/g, "").length).filter((n) => n > 0);
  if (digits.length < 9) return null;
  // Book numbers: "ISBN 978-0-306-40615-7", or any valid 978/979 book number.
  if (/ISBN(?:-1[03])?:?[ \u00a0]*$/i.test(before) || isIsbn13(digits)) return null;
  // Binary strings from computing courses.
  if (/^[01]+$/.test(digits)) return null;
  // A list of years ("2019 2020 2021 2022").
  if (groups.length > 1 && run.split(/[ \u00a0-]/).every((g) => /^(1[5-9]|20)\d\d$/.test(g))) return null;
  const parens = run.includes("(");
  const context = contextBefore(before);

  if (plus) return digits.length <= 15 ? "phone" : null;
  // ID and card numbers look like table rows, big powers and timestamps, so they need a word such as "ID" or
  // "card" just before them. The one exception is a 16-digit number with the full Rwandan ID structure, written
  // unbroken or in the card's printed 1-4-1-7-1-2 layout.
  if (!parens && digits.length === 16) {
    const structured = hasRwandanIdStructure(digits) && (groups.length === 1 || sameGroups(groups, [1, 4, 1, 7, 1, 2]));
    if (structured) return "nationalId";
    if (/^[123]/.test(digits) && nationalIdGrouping(groups) && ID_CONTEXT.test(context)) return "nationalId";
  }
  if (!parens && digits.length >= 13 && digits.length <= 19 && /^[2-6]/.test(digits) && cardGrouping(groups) && passesLuhn(digits) && CARD_CONTEXT.test(context)) return "card";

  // Phones written without "+": every group after the first has at least two digits ("0 7 8 8 …" is a list).
  if (groups.slice(1).some((g) => g < 2)) return null;
  if (/^07\d{8}$/.test(digits)) return "phone"; // Rwandan mobile: 07xx xxx xxx
  if (/^2507\d{8}$/.test(digits)) return "phone"; // 250 7xx xxx xxx
  if (/^00[1-9]\d{8,14}$/.test(digits)) return "phone"; // 00 + country code
  if (parens && /^\(\d{2,5}\)/.test(run) && digits.length >= 10 && digits.length <= 12) return "phone"; // (0788) 123 456, (555) 123-4567
  // A Rwandan mobile without its leading 0 ("788 123 456") only after a word such as "tel" or "WhatsApp".
  if (!parens && /^7\d{8}$/.test(digits) && (groups.length === 1 || sameGroups(groups, [3, 3, 3])) && PHONE_CONTEXT.test(context)) return "phone";
  return null;
}

/** "(+250) 788 123 456" and "(+44) 20 7946 0958": a country code in brackets, then groups of digits. */
const BRACKETED_COUNTRY_CODE = /(?<![\p{L}\p{N}_])\(\+\d{1,4}\)(?:[ \u00a0.-]?\d{2,4}){2,5}(?![\p{L}\p{N}_]|[.,]\d)/gu;
/** "0788.123.456", "078.812.3456", "+250.788.123.456": groups joined only by dots. */
const DOTTED_NUMBER = /(?<![\p{L}\p{N}_.,/-])\+?\d{2,4}(?:\.\d{2,4}){2,4}(?![\p{L}\p{N}_]|[.,]\d)/gu;
/** "+250788123456" glued to a word ("na+250788123456"), which the general rule refuses because of the letter. */
const GLUED_RWANDAN_MOBILE = /(?<=\p{L})\+250[ \u00a0.-]?7\d{2}[ \u00a0.-]?\d{3}[ \u00a0.-]?\d{3}(?![\p{N}]|[.,]\d)/gu;

function redactPhoneForms(text: string): string {
  return text
    .replace(BRACKETED_COUNTRY_CODE, (m) => {
      // The match may run on into a following number ("(+250) 788 123 456 2026"): drop trailing groups until it fits.
      const parts = m.match(/^\(\+\d+\)|[ \u00a0.-]?\d+/g) ?? [m];
      for (let end = parts.length; end >= 3; end--) {
        const n = parts.slice(0, end).join("").replace(/\D/g, "").length;
        if (n >= 9 && n <= 15) return REDACTION_TAGS.phone + parts.slice(end).join("");
      }
      return m;
    })
    // Version numbers, IP addresses and dates also use dots, so only Rwandan mobiles are cut here.
    .replace(DOTTED_NUMBER, (m) => (/^(?:07|2507)\d{8}$/.test(m.replace(/\D/g, "")) ? REDACTION_TAGS.phone : m))
    .replace(GLUED_RWANDAN_MOBILE, REDACTION_TAGS.phone);
}

/**
 * Replaces email addresses, phone numbers, Rwandan national ID numbers and card numbers with neutral tags.
 * Running it twice changes nothing more. Never log the text before or after.
 */
export function redactPersonal(text: string): string {
  if (!text) return text;
  const noEmails = text.replace(EMAIL, REDACTION_TAGS.email);
  if (!/\d{3}/.test(noEmails.replace(/[ \u00a0().+-]/g, ""))) return noEmails;
  const noPhoneForms = redactPhoneForms(noEmails);
  return noPhoneForms.replace(NUMBER_RUN, (match: string, plus: string, run: string, offset: number, whole: string) => {
    const kind = classifyNumber(run, plus === "+", whole.slice(Math.max(0, offset - CONTEXT_WINDOW), offset));
    return kind ? REDACTION_TAGS[kind] : match;
  });
}

/**
 * Every message bound for an AI provider, with personal details cut. All roles are covered: user messages carry
 * questions, selected text, raised-hand questions and course passages; the system message carries the student's
 * memory block; assistant messages replay earlier answers that may quote the student.
 */
export function redactMessages<T extends { content: string }>(messages: T[]): T[] {
  return messages.map((m) => {
    const content = redactPersonal(m.content);
    return content === m.content ? m : { ...m, content };
  });
}
