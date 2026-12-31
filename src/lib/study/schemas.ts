import { z } from "zod";
import { normaliseLab, settleLessonLabs } from "./lab";

const pages = z.array(z.coerce.number().int()).catch([]).default([]);
const str = z.coerce.string();

export const summarySchema = z.object({
  overview: str,
  takeaways: z.array(z.object({ text: str, pages })).min(1),
});

export const notesSchema = z.object({
  sections: z.array(z.object({ heading: str, points: z.array(z.object({ text: str, pages })).min(1) })).min(1),
});

export const chaptersSchema = z.object({
  chapters: z
    .array(
      z.object({
        title: str,
        startPage: z.coerce.number().int(),
        endPage: z.coerce.number().int(),
        summary: str,
        concepts: z.array(str).catch([]).default([]),
      }),
    )
    .min(1),
});

export const flashcardsSchema = z.object({
  cards: z.array(z.object({ front: str, back: str, concept: str.catch("General"), pages })).min(1),
});

const base = {
  prompt: str,
  explanation: str.catch(""),
  concept: str.catch("General"),
  pages,
  difficulty: z.enum(["easy", "medium", "hard"]).catch("medium"),
  /** Optional: the syllabus unit or topic (for schools, the REB unit name). Shown to students as a small tag. */
  topic: z
    .string()
    .transform((s) => s.trim().slice(0, 80) || undefined)
    .optional()
    .catch(undefined),
  /** Optional: a lecturer's exam question has been checked (true) or not yet (false). Absent on older questions. Never shown to students. */
  reviewed: z.boolean().optional().catch(undefined),
};

/** Marks for an objective question; absent = 1 (see marksOf in exam.ts). */
const objectiveMarks = z.coerce.number().int().min(1).max(20).optional().catch(undefined);

export const questionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mcq"), options: z.array(str).min(2).max(6), answer: z.coerce.number().int(), marks: objectiveMarks, ...base }),
  z.object({ type: z.literal("multi"), options: z.array(str).min(3).max(7), answers: z.array(z.coerce.number().int()).min(1), marks: objectiveMarks, ...base }),
  z.object({ type: z.literal("tf"), answer: z.coerce.boolean(), marks: objectiveMarks, ...base }),
  z.object({ type: z.literal("fill"), answer: str, accept: z.array(str).catch([]).default([]), marks: objectiveMarks, ...base }),
  z.object({
    type: z.literal("free"),
    modelAnswer: str,
    keyPoints: z.array(str).min(1),
    marks: z.coerce.number().int().min(1).max(20).catch(4),
    ...base,
  }),
]);
export type Question = z.infer<typeof questionSchema>;
export type QuestionType = Question["type"];
export const QUESTION_TYPES: QuestionType[] = ["mcq", "multi", "tf", "fill", "free"];

export const quizSchema = z.object({ questions: z.array(questionSchema).min(1) });

export const lessonPlanSchema = z.object({
  goal: str,
  days: z
    .array(
      z.object({
        day: z.coerce.number().int(),
        title: str,
        minutes: z.coerce.number().int().catch(30),
        tasks: z
          .array(
            z.object({
              kind: z.enum(["read", "flashcards", "quiz", "whiteboard", "practice", "review"]).catch("read"),
              text: str,
              pages,
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

export const podcastSchema = z.object({
  title: str,
  lines: z.array(z.object({ speaker: z.enum(["host", "guest"]).catch("host"), text: str })).min(2),
});

/** Models sometimes put an element's words under another name ("content", "body"...); keep them instead of drawing an empty card. */
function normaliseElement(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const el = { ...(raw as Record<string, unknown>) };
  const words = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  if (!words(el.text)) {
    const alias = ["content", "body", "value", "label", "caption", "title", "note", "description"].map((k) => words(el[k])).find(Boolean);
    if (alias) el.text = alias;
    else if (Array.isArray(el.items) && el.type !== "list") el.text = el.items.filter((i) => typeof i === "string").join(" · ");
  }
  return el;
}

export const boardElementSchema = z.preprocess(normaliseElement, z.object({
  id: str,
  type: z.enum(["heading", "text", "math", "list", "table", "diagram", "note", "model3d"]).catch("text"),
  text: str.optional(),
  latex: str.optional(),
  items: z.array(str).optional(),
  rows: z.array(z.array(str)).optional(),
  nodes: z.array(z.object({ id: str, label: str })).optional(),
  edges: z.array(z.object({ from: str, to: str, label: str.optional() })).optional(),
  /** model3d: a name from Algojua's own model library (see src/lib/models3d), e.g. "atom:O" or "molecule:water". */
  model: str.optional(),
}));
export type BoardElement = z.infer<typeof boardElementSchema>;

/** A quick multiple-choice question the tutor asks during the lesson; the lesson waits for the answer. */
export const checkSchema = z
  .object({
    prompt: str,
    options: z.array(str).min(2).max(4),
    answer: z.coerce.number().int(),
    explain: str.catch(""),
    /** Optional: for each option, one short reason it is wrong ("" for the right one), said when a student picks it. */
    whyNot: z.array(str).max(4).optional().catch(undefined),
  })
  .refine((c) => c.answer >= 0 && c.answer < c.options.length, "answer must point at an option");
export type CheckQuestion = z.infer<typeof checkSchema>;

export const whiteboardStepSchema = z
  .object({
    say: str,
    board: z.array(boardElementSchema).catch([]).default([]),
    mark: z.object({ target: str, style: z.enum(["underline", "circle"]).catch("underline") }).nullish(),
    pages,
    check: checkSchema.nullish().catch(null),
    /** A graph, spreadsheet or code box the student works in while the lesson waits (see lab.ts). */
    lab: z.unknown().transform((v) => (v ? normaliseLab(v) : null)).optional(),
  })
  // A step with a lab waits on the lab, not on a quick question as well.
  .transform((st) => (st.lab ? { ...st, check: null } : st));
export type WhiteboardStep = z.infer<typeof whiteboardStepSchema>;

export const whiteboardSchema = z
  .object({
    title: str,
    sections: z.array(z.object({ title: str, steps: z.array(whiteboardStepSchema).min(1) })).min(1),
  })
  // At most two labs, and a spreadsheet lab's data matches the formulas the lesson teaches around it.
  .transform((c) => settleLessonLabs(c));

export const STUDY_KINDS = ["summary", "notes", "chapters", "flashcards", "quiz", "lesson_plan", "podcast", "whiteboard"] as const;
export type StudyKind = (typeof STUDY_KINDS)[number];

export const schemaFor = {
  summary: summarySchema,
  notes: notesSchema,
  chapters: chaptersSchema,
  flashcards: flashcardsSchema,
  quiz: quizSchema,
  lesson_plan: lessonPlanSchema,
  podcast: podcastSchema,
  whiteboard: whiteboardSchema,
} satisfies Record<StudyKind, z.ZodType>;

export const KIND_LABEL: Record<StudyKind, string> = {
  summary: "Summary",
  notes: "Notes",
  chapters: "Chapters",
  flashcards: "Flashcards",
  quiz: "Quiz",
  lesson_plan: "Study plan",
  podcast: "Audio recap",
  whiteboard: "Whiteboard lesson",
};
