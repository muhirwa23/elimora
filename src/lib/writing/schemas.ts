import { z } from "zod";
import { COACH_LEVELS, TASK_KINDS } from "./text";

const criterion = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(80),
  levels: z.array(z.object({ label: z.string().trim().min(1).max(40), description: z.string().trim().max(300).default("") })).max(6).default([]),
});

export const taskInput = z
  .object({
    title: z.string().trim().min(2).max(160),
    instructions: z.string().trim().min(10).max(8000),
    kind: z.enum(TASK_KINDS),
    minWords: z.number().int().min(0).max(20000).nullable().default(null),
    maxWords: z.number().int().min(1).max(20000).nullable().default(null),
    dueAt: z.string().datetime({ offset: true }).nullable().default(null),
    coachLevel: z.enum(COACH_LEVELS).default("full"),
    rubric: z.array(criterion).max(10).default([]),
    sourceDocumentIds: z.array(z.string().uuid()).max(20).default([]),
    published: z.boolean().default(false),
  })
  .refine((t) => t.minWords === null || t.maxWords === null || t.minWords <= t.maxWords, { message: "The least words must be no more than the most words.", path: ["maxWords"] });

export const taskPatch = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  instructions: z.string().trim().min(10).max(8000).optional(),
  kind: z.enum(TASK_KINDS).optional(),
  minWords: z.number().int().min(0).max(20000).nullable().optional(),
  maxWords: z.number().int().min(1).max(20000).nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  coachLevel: z.enum(COACH_LEVELS).optional(),
  rubric: z.array(criterion).max(10).optional(),
  sourceDocumentIds: z.array(z.string().uuid()).max(20).optional(),
  published: z.boolean().optional(),
  closed: z.boolean().optional(),
});

const outline = z.array(z.object({ text: z.string().max(600), children: z.array(z.string().max(600)).max(12).default([]) })).max(30);

export const saveInput = z.object({
  stage: z.enum(["understand", "plan", "draft", "feedback"]).optional(),
  restatement: z.string().max(4000).nullable().optional(),
  outline: outline.nullable().optional(),
  body: z.string().max(120_000).optional(),
  reflection: z.string().max(4000).nullable().optional(),
  device: z.string().min(8).max(80),
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  baseRev: z.number().int().min(0),
  seconds: z.number().min(0).max(3600).optional(),
  newSession: z.boolean().optional(),
  pastes: z.array(z.object({ words: z.number().int().min(0).max(100000), preview: z.string().max(200), text: z.string().max(20000).optional() })).max(20).optional(),
});

export const coachInput = z.object({
  stage: z.enum(["understand", "plan", "draft", "feedback"]),
  message: z.string().trim().min(1).max(3000),
  paragraph: z.string().max(4000).optional(),
});

export const submitInput = z.object({ reflection: z.string().trim().max(4000) });

export const markInput = z.object({
  criteria: z.record(z.string().max(40), z.object({ level: z.string().max(40).optional(), comment: z.string().max(2000).optional() })).default({}),
  comment: z.string().max(4000).optional(),
  score: z.number().min(0).max(1000).nullable().optional(),
  reopen: z.boolean().optional(),
});
