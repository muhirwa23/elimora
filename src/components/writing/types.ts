import type { CoachLevel, OutlinePoint, Stage, TaskKind } from "@/lib/writing/text";

export interface Criterion {
  id: string;
  name: string;
  levels: { label: string; description: string }[];
}

export interface WritingTask {
  id: string;
  spaceId: string;
  title: string;
  instructions: string;
  kind: TaskKind;
  minWords: number | null;
  maxWords: number | null;
  dueAt: string | null;
  coachLevel: CoachLevel;
  rubric: Criterion[];
  sourceDocumentIds: string[];
  published: boolean;
  closed: boolean;
}

export interface WritingWork {
  id: string;
  stage: Stage;
  restatement: string | null;
  outline: OutlinePoint[] | null;
  body: string;
  reflection: string | null;
  feedbackRounds: number;
  rev: number;
  saveDevice: string | null;
  saveSeq: string | null;
  savedAt: string | null;
  submittedAt: string | null;
  late: boolean;
  mark: { criteria?: Record<string, { level?: string; comment?: string }>; comment?: string; score?: number | null } | null;
  markedAt: string | null;
}

export interface FeedbackExtras {
  strengths: string[];
  nextSteps: string[];
  comments: { paragraph: number; quote: string; criterion: string; kind: "question" | "praise" | "suggestion"; text: string }[];
  round: number;
  bodyWords: number;
}

export interface CoachMessage {
  id: string;
  role: "user" | "coach";
  stage: Stage;
  content: string;
  extras: { sources?: { documentId: string; title: string; page: number | null }[]; safety?: string; feedback?: FeedbackExtras } | null;
  createdAt: string;
}

export const STAGE_LABEL: Record<Stage, string> = {
  understand: "Understand",
  plan: "Plan",
  draft: "Draft",
  feedback: "Feedback",
  submitted: "Submit",
};

export function dueLabel(dueAt: string | null): string | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  return `Due ${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export function wordRange(min: number | null, max: number | null): string | null {
  if (min && max) return `${min} to ${max} words`;
  if (min) return `At least ${min} words`;
  if (max) return `Up to ${max} words`;
  return null;
}
