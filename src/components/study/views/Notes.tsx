"use client";
import type { z } from "zod";
import type { notesSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function NotesView(props: StudyViewProps<z.infer<typeof notesSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
