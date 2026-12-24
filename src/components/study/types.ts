import type { StudyKind } from "@/lib/study/schemas";
export type { StudyKind };

export interface StudySet<C = unknown> {
  id: string;
  spaceId: string;
  documentId: string | null;
  kind: StudyKind;
  title: string;
  status: "queued" | "running" | "ready" | "failed";
  error: string | null;
  content: (C & { offline?: boolean }) | null;
  approvedAt: string | null;
  options: Record<string, unknown>;
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Props every study-set body view receives. */
export interface StudyViewProps<C> {
  set: StudySet<C>;
  content: C;
  /** "manage" = lecturer/owner (may edit/approve), "learn" = student */
  access: "manage" | "learn";
  /** Jump the document viewer to a page (and flash it). */
  onJump: (page: number) => void;
  /** Open another study tool for the same document, e.g. from a study-plan task. */
  onOpenTool?: (kind: StudyKind, options?: Record<string, unknown>) => void;
  /** Re-fetch the set (e.g. after saving edits). */
  refresh: () => void;
  /** Per-user flashcard progress rows (flashcards only). */
  progress?: { cardNo: number; dueAt: string; reps: number; lapses: number }[];
}
