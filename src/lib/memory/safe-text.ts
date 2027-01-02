import { MOCK_HIDDEN_MISTAKE, MOCK_REVEALED_FALLBACK } from "./core";

/**
 * A recorded mistake as the class view may show it: only descriptions the app itself writes from the question's
 * own key (an option chosen, true/false, a blank, a flashcard forgotten, lab tests passed, a mock exam). Where the
 * text holds what the student typed (a fill-in answer, a lab value), that part becomes "a different answer". Any
 * other text, such as the AI's feedback on a written answer (which can quote the student), is not shown: null.
 */
export function safeMistakeText(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  if (text === MOCK_HIDDEN_MISTAKE || text === MOCK_REVEALED_FALLBACK || text === "Didn't remember this flashcard.") return text;
  // Multiple choice and lesson checks: the options are the question's own text.
  if (/^Chose "[\s\S]*" instead of "[\s\S]*"\.( [\s\S]*)?$/.test(text)) return text;
  if (/^(Also picked|Missed) "[\s\S]*"\.$/.test(text)) return text;
  if (/^Said (true|false) when it is (true|false)\.$/.test(text)) return text;
  if (/^Left it blank; (the answer is "[\s\S]*"|it is (true|false))\.$/.test(text)) return text;
  if (/^Code passed \d+ of \d+ tests in the lab\.$/.test(text)) return text;
  // Graph place tasks: written by the app from the positions it checked (numbers and a point's letter only).
  if (/^Placed [A-Z] at \(-?[\d.,]+, -?[\d.,]+\) in the graph lab\.$/.test(text)) return text;
  if (/^Set [a-zA-Z] to -?[\d.,]+ in the graph lab\.$/.test(text)) return text;
  if (text === "Didn't place the point in the graph lab.") return text;
  // The student's own typed answer is dropped; the right answer (the question's key) stays.
  const fill = /^Wrote "[\s\S]*" instead of ("[^"]*")\.$/.exec(text);
  if (fill) return `Wrote a different answer instead of ${fill[1]}.`;
  const lab = /^Got [\s\S]* instead of ([\s\S]+) in the (spreadsheet|graph) lab\.$/.exec(text);
  if (lab) return `Got a different answer instead of ${lab[1]} in the ${lab[2]} lab.`;
  return null;
}

