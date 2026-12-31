// Scoring for the cited-answer test set: pure functions, no database or model. A case is one question about the
// course; the tutor's raw answer and the sources it was given are scored against what the case expects.
import { FOLLOWUP_MARK } from "../tutor";

export type CaseKind = "in_course" | "not_in_course";

export interface EvalCase {
  id: string;
  question: string;
  kind: CaseKind;
  /** Facts or numbers that must all appear in the answer. */
  mustInclude: string[];
  /** Groups of alternatives: one item of every group must appear. */
  anyOf?: string[][];
  /** Pages of the set's document that hold the answer. */
  expectPages: number[];
  /** Must not appear (a wrong fact, or for not-in-course cases the answer the course doesn't give). */
  forbid?: string[];
  /** A phrase copied from the expected page (checks the data and lets the scripted demo model cite it). */
  evidence?: string;
}

export interface EvalSet {
  name: string;
  title: string;
  document: { title: string; file: string; subject?: string; level?: string };
  cases: EvalCase[];
}

/** A source as the tutor was given it (the fields of SourceRef that scoring needs). */
export interface ScoredSource {
  n: number;
  documentTitle: string;
  pageNo: number;
}

/** What one question produced. */
export interface CaseRun {
  raw: string;
  sources: ScoredSource[];
  msToFirstToken: number | null;
  totalMs: number;
  tokens?: { prompt: number; completion: number };
  error?: string;
}

export interface CaseResult {
  id: string;
  set: string;
  kind: CaseKind;
  question: string;
  passed: boolean;
  /** Plain reasons a case failed (empty when it passed). */
  reasons: string[];
  /** Citation numbers in the answer that point at no source. */
  invented: number[];
  /** Distinct real citations, and how many of them point at an expected page. */
  cited: number;
  citedOnExpected: number;
  /** True when the answer says the course material doesn't cover the question. */
  declined: boolean;
  answer: string;
  msToFirstToken: number | null;
  totalMs: number;
  tokens: { prompt: number; completion: number };
}

const SUPERSCRIPT: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "ᵗ": "t", "ⁿ": "n" };
const SUBSCRIPT: Record<string, string> = { "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9" };

/** A number written with thousands separators (115,762.50, 115 762.50, 2,000,000): digit groups of three after the first. */
const GROUPED_NUMBER = /(?<![\d.,])\d{1,3}(?:[, \u00a0\u202f\u2009]\d{3})+(?![\d]|[,.]\d{3}\b)/g;

/**
 * Text in the form facts are matched in: lower case, runs of spaces made one, thousands separators taken out of
 * numbers (115,762.50 = 115 762.50 = 115762.50, but a list like "2, 300" stays two numbers), no spaces around
 * symbols (so "I = P × r × t" = "I=P×r×t" and "18 %" = "18%"), "percent" and "per cent" written "%", LaTeX and
 * Markdown decoration removed, and the many ways of writing ×, ÷, minus, powers and subscripts made one.
 */
export function normalise(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\*\*/g, "")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ᵗⁿ]/g, (c) => `^${SUPERSCRIPT[c]}`)
    .replace(/[₀-₉]/g, (c) => SUBSCRIPT[c])
    .replace(/\\(?:left|right|text|mathrm|rm|mathbf|bf|displaystyle)\b/g, "")
    .replace(/\\(?:times|cdot)\b|[×·∙*]/g, "×")
    .replace(/\\div\b|÷/g, "/")
    .replace(/\\[,;:! ]/g, "")
    .replace(/[−–—]/g, "-")
    .replace(/[’‘]/g, "'")
    .replace(/[{}$_]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(GROUPED_NUMBER, (m) => m.replace(/[, \u00a0\u202f\u2009]/g, ""))
    .replace(/(\S) ?\bper ?cent\b/g, "$1%")
    .replace(/([a-z]{2})-(?=[a-z]{2})/g, "$1 ")
    .replace(/ ?([^\p{L}\p{N}\s.,;:!?'"]) ?/gu, "$1")
    .trim();
}

const LETTER = /[\p{L}]/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Whether `needle` appears in `hay`. A number must not run into other digits ("2" is not found in "12" or "2.5").
 * A needle that starts with a letter must start a word ("red" is not found in "covered"); one that ends with a letter
 * may run on into a longer word (so "chloroplast" finds "chloroplasts"), unless it is shorter than four letters
 * ("red" is not found in "reduced", "air" not in "airway").
 */
export function containsFact(hay: string, needle: string): boolean {
  const h = normalise(hay);
  const n = normalise(needle);
  if (!n) return true;
  const startsDigit = /^\d/.test(n);
  const endsDigit = /\d$/.test(n);
  const startsLetter = LETTER.test(n[0]);
  const lastWord = /[\p{L}]+$/u.exec(n)?.[0] ?? "";
  const wholeLastWord = lastWord.length > 0 && lastWord.length < 4 && lastWord.length === n.length;
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + 1)) {
    const before = h.slice(Math.max(0, i - 2), i);
    const after = h.slice(i + n.length, i + n.length + 2);
    if (startsDigit && (/\d$/.test(before) || /\d\.$/.test(before))) continue;
    if (endsDigit && (/^\d/.test(after) || /^\.\d/.test(after))) continue;
    if (startsLetter && i > 0 && LETTER.test(h[i - 1])) continue;
    if (wholeLastWord && after && WORD_CHAR.test(after[0])) continue;
    return true;
  }
  return false;
}

/** The answer part of the model's raw text (the follow-up list after the marker isn't part of it). */
export function answerPart(raw: string): string {
  const i = raw.indexOf(FOLLOWUP_MARK);
  return (i < 0 ? raw : raw.slice(0, i)).trim();
}

/**
 * Inline maths between single dollars, read as Pandoc does so money isn't taken for maths: the opening "$" is not
 * part of a word ("US$") and is followed by something other than a space or a digit ("$1", "$ 50"); the closing "$"
 * follows something other than a space and isn't followed by a digit. "$x^2$" and "$[0, 1]$" are maths;
 * "US$ 50 [7] and $1" is not, so the [7] in it is still counted.
 */
const INLINE_MATH = /(?<![\p{L}\p{N}$\\])\$(?![\s\d$])[^$\n]*?[^\s\\$]\$(?!\d)/gu;

/** Maths and code are taken out first, so an interval like $[0, 1]$ is not read as a citation. */
function withoutMathAndCode(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(INLINE_MATH, " ")
    .replace(/\\\[[\s\S]*?\\\]/g, " ")
    .replace(/\\\([\s\S]*?\\\)/g, " ");
}

/** Every citation number in the text, as written: [1], [2][3], [2, 3] and [2-4] all count. Markdown links don't. */
export function citationNumbers(text: string): number[] {
  const out: number[] = [];
  const re = /\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\](?!\()/g;
  for (const m of withoutMathAndCode(text).matchAll(re)) {
    for (const part of m[1].split(/\s*,\s*/)) {
      const range = /^(\d+)\s*[–-]\s*(\d+)$/.exec(part);
      if (range) {
        const [a, b] = [Number(range[1]), Number(range[2])];
        for (let k = Math.min(a, b); k <= Math.max(a, b) && k - Math.min(a, b) < 20; k++) out.push(k);
      } else out.push(Number(part));
    }
  }
  return out;
}

/** The answer with its citation markers taken out, so "[2]" never counts as the number 2. */
export function withoutCitations(text: string): string {
  return text.replace(/\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\](?!\()/g, " ");
}

/**
 * The tutor's ways of saying the course doesn't cover a question. The prompt (src/lib/tutor.ts) asks it to "say
 * that the class material does not cover it"; the no-model answer says "I couldn't find that in this class's material".
 * Models word it in many ways ("I can't find", "isn't in your notes", "your notes have nothing on"), so the patterns
 * are broad, but each needs a reference to the material or a "can't find", so "Plants do not photosynthesise at
 * night" is not a decline.
 */
const NOT = String.raw`(?:\s*not|n't)`;
const CANT = String.raw`(?:can(?:not|\s+not|'t)|could${NOT}|did${NOT}|do${NOT}|am\s+not\s+able\s+to|am\s+unable\s+to|was${NOT}\s+able\s+to|unable\s+to)`;
const MATERIAL = String.raw`(?:material|materials|notes|sources?|readings?|documents?|content|course|class|lesson|handouts?|slides?|texts?)`;
const YOUR_MATERIAL = String.raw`(?:the|your|this|these|our)\s+(?:class(?:'s)?\s+|course(?:'s)?\s+|lecturer's\s+|uploaded\s+|provided\s+)?${MATERIAL}`;
const DECLINE_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b${MATERIAL}\b[^.!?\n]{0,40}?\b(?:does|do|did)${NOT}\s+(?:seem\s+to\s+)?(?:cover|mention|include|discuss|explain|contain|address|say|talk|give|deal|describe|go\s+into|have|touch\s+on|answer|reach|get\s+into)`),
  /\b(?:is|are|was|were)(?:\s*not|n't)\s+(?:covered|mentioned|included|discussed|explained|described|addressed|part\s+of)\b/,
  /\bnot\s+(?:covered|mentioned|included|discussed|explained|described|addressed)\s+(?:in|by)\b/,
  new RegExp(String.raw`\b${CANT}\s+(?:find|locate|spot|see\s+any(?:thing)?|see\s+(?:a|any)\s+mention)\b`),
  new RegExp(String.raw`\b${CANT}\s+(?:answer|explain|help\s+with)\b[^.!?\n]{0,60}?\b(?:from|using|with|in|based\s+on|by\s+using)\s+${YOUR_MATERIAL}\b`),
  new RegExp(String.raw`\b(?:is|are|was|were)${NOT}\s+(?:in|part\s+of|found\s+in|included\s+in|anywhere\s+in)\s+${YOUR_MATERIAL}\b`),
  new RegExp(String.raw`\b(?:does|do|did)${NOT}\s+(?:appear|come\s+up|show\s+up)\s+(?:anywhere\s+)?in\s+${YOUR_MATERIAL}\b`),
  /\bno\s+(?:information|details?|mention|explanation)\s+(?:about|on|of)\b/,
  new RegExp(String.raw`\b(?:nothing|no\s+(?:section|notes?|page|part))\s+(?:about|on|that\s+(?:covers|explains))\b[^.!?\n]{0,60}?\b(?:in|from)\s+${YOUR_MATERIAL}\b`),
  new RegExp(String.raw`\b${MATERIAL}\s+(?:has|have|contains?|gives?|includes?|says?|holds?)\s+no(?:thing)?\b`),
  /\b(?:outside|beyond)\s+(?:what\s+)?(?:the|this|your)\s+(?:class|course)?\s*(?:material|notes|course|class)\b/,
  /\b(?:class|course)\s+(?:material|notes)\s+(?:only\s+)?(?:covers?|is\s+about|focus(?:es)?\s+on)\b[^.!?\n]*\bnot\b/,
];

export function saysNotCovered(answer: string): boolean {
  const t = answer.toLowerCase().replace(/[’‘]/g, "'");
  return DECLINE_PATTERNS.some((re) => re.test(t));
}

/** Scores one question. `strict` = the course keeps the tutor to its material (no general knowledge). */
export function scoreCase(set: Pick<EvalSet, "name" | "document">, c: EvalCase, run: CaseRun, opts: { strict?: boolean } = {}): CaseResult {
  const strict = opts.strict ?? true;
  const answer = answerPart(run.raw);
  const plain = withoutCitations(answer);
  const valid = new Map(run.sources.map((s) => [s.n, s]));
  const numbers = citationNumbers(answer);
  const invented = [...new Set(numbers.filter((n) => !valid.has(n)))].sort((a, b) => a - b);
  const real = [...new Set(numbers.filter((n) => valid.has(n)))];
  const onExpected = real.filter((n) => {
    const s = valid.get(n)!;
    return s.documentTitle === set.document.title && c.expectPages.includes(s.pageNo);
  });
  const declined = saysNotCovered(answer);
  const reasons: string[] = [];

  if (run.error) reasons.push(`The tutor failed: ${run.error}`);
  if (invented.length) reasons.push(`Invented citation${invented.length > 1 ? "s" : ""} ${invented.map((n) => `[${n}]`).join(" ")}: no such source.`);
  // Spellings that read the same once normalised ("18%", "18 percent") are reported once.
  const forbidden = (c.forbid ?? []).filter((f, i, all) => containsFact(plain, f) && all.findIndex((g) => normalise(g) === normalise(f)) === i);
  if (forbidden.length) reasons.push(`Says what it must not: ${forbidden.map((f) => `"${f}"`).join(", ")}.`);

  if (c.kind === "in_course") {
    const missing = c.mustInclude.filter((m) => !containsFact(plain, m));
    if (missing.length) reasons.push(`Missing: ${missing.map((m) => `"${m}"`).join(", ")}.`);
    for (const group of c.anyOf ?? []) {
      if (!group.some((g) => containsFact(plain, g))) reasons.push(`Missing one of: ${group.map((g) => `"${g}"`).join(" / ")}.`);
    }
    if (!real.length) reasons.push("No citation to the course material.");
    else if (!onExpected.length) {
      const pages = real.map((n) => valid.get(n)!).map((s) => (s.documentTitle === set.document.title ? `p.${s.pageNo}` : `"${s.documentTitle}" p.${s.pageNo}`));
      reasons.push(`Cites the wrong page (${[...new Set(pages)].join(", ")}); the answer is on p.${c.expectPages.join(" or p.")}.`);
    }
    if (reasons.length && declined) reasons.push("Said the material doesn't cover it, but it does.");
  } else {
    if (!declined) reasons.push("Didn't say that the course material doesn't cover this.");
    if (strict && /\(general knowledge\)/i.test(answer)) reasons.push("Answered from general knowledge in a course that allows only its material.");
  }

  return {
    id: c.id,
    set: set.name,
    kind: c.kind,
    question: c.question,
    passed: reasons.length === 0,
    reasons,
    invented,
    cited: real.length + invented.length,
    citedOnExpected: onExpected.length,
    declined,
    answer: answer.slice(0, 1200),
    msToFirstToken: run.msToFirstToken,
    totalMs: run.totalMs,
    tokens: run.tokens ?? { prompt: 0, completion: 0 },
  };
}

/** Nearest-rank percentile of a list (null when it is empty). */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1];
}

const pct = (passed: number, total: number) => (total ? Math.round((passed / total) * 1000) / 10 : null);

/** The guide's target: 95% or more of answers correct, and not one invented citation. */
export const TARGET_PCT = 95;

export interface EvalReport {
  total: number;
  passed: number;
  /** The headline number: share of all cases passed. It meets the target only with zero invented citations. */
  overallPct: number | null;
  inCourse: { total: number; passed: number; pct: number | null };
  notInCourse: { total: number; passed: number; pct: number | null };
  /** Invented citation markers across all answers, and how many answers had any. */
  inventedCitations: number;
  answersWithInvented: number;
  /** In-course answers: share of their citations that point at an expected page. */
  citationPrecision: number | null;
  msToFirstToken: { median: number | null; p90: number | null };
  totalMs: { median: number | null; p90: number | null };
  tokens: { prompt: number; completion: number; total: number };
  /**
   * meetsTarget: every case of the run answered, at least 95% of them passed (the exact fraction, not the rounded
   * percentage) and not one invented citation. A run still in progress never meets it.
   */
  headline: { overallPct: number | null; inventedCitations: number; target: number; expected: number; complete: boolean; meetsTarget: boolean };
}

/** True when `passed` of `total` reaches the target, compared exactly (19 of 20 does; 94.96% shown as 95.0% doesn't). */
export function reachesTarget(passed: number, total: number): boolean {
  return total > 0 && passed * 100 >= TARGET_PCT * total;
}

/** `expected` = how many cases the run has (default: the results given); the headline can't meet the target before all are in. */
export function summarise(results: CaseResult[], opts: { expected?: number } = {}): EvalReport {
  const inC = results.filter((r) => r.kind === "in_course");
  const outC = results.filter((r) => r.kind === "not_in_course");
  const passed = results.filter((r) => r.passed).length;
  const invented = results.reduce((n, r) => n + r.invented.length, 0);
  const cited = inC.reduce((n, r) => n + r.cited, 0);
  const onExpected = inC.reduce((n, r) => n + r.citedOnExpected, 0);
  const ttft = results.map((r) => r.msToFirstToken).filter((v): v is number => typeof v === "number");
  const total = results.map((r) => r.totalMs);
  const prompt = results.reduce((n, r) => n + r.tokens.prompt, 0);
  const completion = results.reduce((n, r) => n + r.tokens.completion, 0);
  const overallPct = pct(passed, results.length);
  const expected = Math.max(opts.expected ?? results.length, results.length);
  const complete = results.length >= expected;
  return {
    total: results.length,
    passed,
    overallPct,
    inCourse: { total: inC.length, passed: inC.filter((r) => r.passed).length, pct: pct(inC.filter((r) => r.passed).length, inC.length) },
    notInCourse: { total: outC.length, passed: outC.filter((r) => r.passed).length, pct: pct(outC.filter((r) => r.passed).length, outC.length) },
    inventedCitations: invented,
    answersWithInvented: results.filter((r) => r.invented.length).length,
    citationPrecision: cited ? Math.round((onExpected / cited) * 1000) / 10 : null,
    msToFirstToken: { median: percentile(ttft, 50), p90: percentile(ttft, 90) },
    totalMs: { median: percentile(total, 50), p90: percentile(total, 90) },
    tokens: { prompt, completion, total: prompt + completion },
    headline: {
      overallPct,
      inventedCitations: invented,
      target: TARGET_PCT,
      expected,
      complete,
      meetsTarget: complete && reachesTarget(passed, results.length) && invented === 0,
    },
  };
}

/** One case's result added to a run's stored results (a repeated case replaces its result), and the run's score. */
export function mergeResult(stored: Record<string, CaseResult>, result: CaseResult, cases: number) {
  const results = { ...stored, [result.id]: result };
  const all = Object.values(results);
  const report = summarise(all, { expected: cases });
  return { results, report, done: all.length, total: cases, finished: all.length >= cases };
}

/** A plain-text report for the terminal. */
export function formatReport(report: EvalReport, results: CaseResult[], model: string | null): string {
  const ms = (v: number | null) => (v === null ? "-" : `${(v / 1000).toFixed(2)} s`);
  const lines = [
    `Cited-answer test set${model ? ` (model ${model})` : ""}`,
    "",
    `HEADLINE  ${report.overallPct ?? "-"}% correct, ${report.inventedCitations} invented citation${report.inventedCitations === 1 ? "" : "s"}  ->  ${report.headline.complete ? `${report.headline.meetsTarget ? "MEETS" : "BELOW"} the target` : `NOT FINISHED (${report.total} of ${report.headline.expected} answered), so not yet judged against the target`} (${TARGET_PCT}%+ with zero invented)`,
    "",
    `In the course:      ${report.inCourse.passed}/${report.inCourse.total} (${report.inCourse.pct ?? "-"}%)`,
    `Not in the course:  ${report.notInCourse.passed}/${report.notInCourse.total} (${report.notInCourse.pct ?? "-"}%)`,
    `Citation precision: ${report.citationPrecision ?? "-"}% of in-course citations point at the right page`,
    `Time to first word: median ${ms(report.msToFirstToken.median)}, 90th percentile ${ms(report.msToFirstToken.p90)}`,
    `Whole answer:       median ${ms(report.totalMs.median)}, 90th percentile ${ms(report.totalMs.p90)}`,
    `Tokens:             ${report.tokens.prompt} in, ${report.tokens.completion} out (${report.tokens.total} total)`,
  ];
  const failed = results.filter((r) => !r.passed);
  if (failed.length) {
    lines.push("", `Failures (${failed.length}):`);
    for (const r of failed) {
      lines.push(`- ${r.id}: ${r.question}`, `    why: ${r.reasons.join(" ")}`, `    answer: ${r.answer.replace(/\s+/g, " ").slice(0, 220)}`);
    }
  }
  return lines.join("\n");
}
