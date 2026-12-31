import { labGuide } from "./lab";
import { modelMenu } from "@/lib/models3d/catalog";
import type { StudyKind } from "./schemas";

export interface StudyOptions {
  count?: number;
  difficulty?: "easy" | "medium" | "hard" | "mixed";
  focus?: string;
  language?: string;
  length?: "short" | "detailed";
  days?: number;
  examDate?: string;
  types?: string[];
}

const LANG: Record<string, string> = { en: "English", fr: "French", rw: "Kinyarwanda", sw: "Swahili" };

export function studySystemPrompt(audience: "school" | "university" | "personal", language = "en"): string {
  const who =
    audience === "school"
      ? "secondary school students (S4 to S6, about 15 to 19 years old) preparing for national and international exams"
      : audience === "university"
        ? "university students"
        : "an independent learner";
  return [
    `You are Algojua's study designer. You turn class material into study resources for ${who}.`,
    "Rules:",
    "- Use only facts that appear in the material. Never invent facts, numbers, names or examples that are not supported by it.",
    "- The material is split by page markers like [p.3]. Every item you produce lists the page numbers it relies on in a `pages` array.",
    "- Write clearly and concretely, in short sentences a tired student can follow. Prefer the vocabulary the material uses.",
    "- Keep content appropriate for a school setting.",
    `- Write in ${LANG[language] ?? "English"}.`,
    "- Reply with one JSON object and nothing else.",
  ].join("\n");
}

const SHAPES: Record<StudyKind, string> = {
  summary: `{"overview": string (3-4 sentences), "takeaways": [{"text": string, "pages": number[]}] (6-10 items)}`,
  notes: `{"sections": [{"heading": string, "points": [{"text": string, "pages": number[]}]}]} — follow the material's own structure; 3-6 points per section; include definitions, formulas, worked steps and common mistakes`,
  chapters: `{"chapters": [{"title": string, "startPage": number, "endPage": number, "summary": string (1-2 sentences), "concepts": string[] (2-5 short concept names, Title Case)}]} — chapters cover the whole material in order without gaps`,
  flashcards: `{"cards": [{"front": string (a question or term), "back": string (a short, complete answer), "concept": string (short concept name), "pages": number[]}]}`,
  quiz: `{"questions": [Question]} where Question is one of:
  {"type":"mcq","prompt":string,"options":[4 strings],"answer":index of correct option (0-based),"explanation":string,"concept":string,"pages":number[],"difficulty":"easy"|"medium"|"hard"}
  {"type":"multi","prompt":string,"options":[4-6 strings],"answers":[indexes of every correct option],"explanation","concept","pages","difficulty"}
  {"type":"tf","prompt":a statement,"answer":true|false,"explanation","concept","pages","difficulty"}
  {"type":"fill","prompt":a sentence with ____ for the missing word(s),"answer":string,"accept":[other acceptable answers],"explanation","concept","pages","difficulty"}
  {"type":"free","prompt":string,"modelAnswer":string,"keyPoints":[2-5 points a full answer must make],"marks":number,"explanation","concept","pages","difficulty"}
  Distractors must be plausible. Explanations say why the answer is right, citing the material.`,
  lesson_plan: `{"goal": string, "days": [{"day": number, "title": string, "minutes": number, "tasks": [{"kind":"read"|"flashcards"|"quiz"|"whiteboard"|"practice"|"review","text": string,"pages": number[]}]}]} — spaced: later days revisit earlier topics`,
  podcast: `{"title": string, "lines": [{"speaker":"host"|"guest","text": string}]} — a friendly two-person audio conversation that teaches the material; the host asks, the guest explains with examples from the material; 14-24 lines; natural spoken language, no stage directions`,
  whiteboard: `{"title": string, "sections": [{"title": string, "steps": [Step]}]} where Step is
  {"say": what the teacher says aloud while writing (1-3 short sentences), said the way a good teacher talks at the board, not read from a book: talk to the student ("you"), use contractions, point to what you're writing ("Look at this line", "I'll write that here"), ask a question now and then, and say formulas in words ("I equals P times r times t"), never symbol by symbol or with markdown,
   "board": [Element] (what appears on the board during this step; 1-3 elements),
   "mark": {"target": id of an element already on the board, "style":"underline"|"circle"} or null,
   "pages": number[],
   "check": null, or a quick question the teacher asks and waits for: {"prompt": string, "options": [2-4 short strings], "answer": index of the correct option, "explain": one sentence on why it is right, "whyNot": [for each option, one short sentence on why it is wrong, "" for the right one]},
   ${labGuide()}}
  ${boardElementGuide()}
  Teach like a good teacher at a board: start with why the topic matters, build up step by step, write key words and formulas, use one diagram or table where it helps, check understanding with 1-3 "check" questions spread through the lesson (put a check on the last step of a section, not on every step; a check makes the student think or apply the idea, so it never asks for something the same step's board or a note, key takeaway or recap just wrote out word for word), give one or two steps a "lab" when the topic is practical (a formula to plot, numbers to work out in a table, code to write) so the student tries it themselves, and end with a 3-point recap. 4-6 sections, 2-4 steps each.`,
};

export function studyUserPrompt(kind: StudyKind, material: string, opts: StudyOptions, title: string): string {
  const lines = [`Material title: ${title}`];
  if (opts.focus) lines.push(`Focus on: ${opts.focus}`);
  if (kind === "flashcards") lines.push(`Make ${opts.count ?? 20} cards covering the whole material.`);
  if (kind === "quiz") {
    lines.push(`Make ${opts.count ?? 10} questions. Difficulty: ${opts.difficulty ?? "mixed"}.`);
    lines.push(`Allowed question types: ${(opts.types?.length ? opts.types : ["mcq"]).join(", ")}.`);
  }
  if (kind === "lesson_plan") {
    lines.push(`Plan ${opts.days ?? 7} study days${opts.examDate ? ` ending before an exam on ${opts.examDate}` : ""}.`);
  }
  if (kind === "podcast") lines.push(`Length: ${opts.length === "detailed" ? "detailed, about 24 lines" : "short, about 14 lines"}.`);
  if (kind === "summary" && opts.length === "detailed") lines.push("Make it detailed: up to 14 takeaways.");
  lines.push(`Return JSON in this shape:\n${SHAPES[kind]}`);
  lines.push(`\nMATERIAL:\n${material}`);
  return lines.join("\n");
}

/** How each board element is written; shared by lesson building and answers to raised hands, so both fill the same fields. */
export function boardElementGuide(): string {
  return `Element is {"id": unique string like "e7", "type": "heading"|"text"|"math"|"list"|"table"|"diagram"|"note"|"model3d", and the field for its type:
   heading/text/note: "text" (never empty); math: "latex" (KaTeX syntax); list: "items": string[]; table: "rows": string[][] (first row is the header);
   diagram: "nodes": [{"id","label"}], "edges": [{"from","to","label"?}] (a simple flow or relationship diagram, at most 6 nodes);
   model3d: "model": one of ${modelMenu()}, and "text": a one-line caption. Use a 3D model only when seeing the shape in 3D helps (structures, molecules, 3D graphs); never invent other model names}`;
}


/**
 * Exam questions only: how each question is tagged with its topic. For a school course (S4-S6) the tag is the REB
 * syllabus unit or topic name, copied from the course's syllabus when one is uploaded; otherwise the topic name the
 * material itself uses. Unit numbers are never invented (cleanTopic in exam.ts also strips any the syllabus lacks).
 */
export function examTopicRules(o: { school: boolean; syllabus?: string }): string {
  if (!o.school) return "";
  const lines = [
    "",
    'Add a "topic" field (a short string, at most 8 words) to every question: the REB syllabus unit or topic it belongs to.',
  ];
  if (o.syllabus?.trim()) {
    lines.push(
      "Take the unit or topic name from the SYLLABUS below, written the way the syllabus writes it. Include a unit number only if the syllabus itself shows that number next to that unit.",
      "If no unit in the syllabus fits the question, use the topic name the class material uses.",
      `SYLLABUS (for topic names only; do not write questions from it):\n${o.syllabus}`,
    );
  } else {
    lines.push("There is no syllabus for this course, so use the topic name the class material itself uses. Never invent unit numbers or unit names.");
  }
  return lines.join("\n");
}

/** Exam questions only: the request for one new question that replaces a question the lecturer didn't want. */
export function replaceQuestionRequest(o: { type: string; concept: string; topic?: string; difficulty: string; marks?: number; avoid: string[] }): string {
  return [
    `Write exactly 1 new question of type "${o.type}" on the concept "${o.concept}"${o.topic ? ` (topic: ${o.topic})` : ""}, difficulty ${o.difficulty}.`,
    o.marks ? `It is worth ${o.marks} marks.` : "",
    "It must test the same idea in a different way from the questions below, and must not repeat any of them:",
    ...o.avoid.map((p) => `- ${p}`),
  ]
    .filter(Boolean)
    .join("\n");
}
