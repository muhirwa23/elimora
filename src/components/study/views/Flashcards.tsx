"use client";
import type { z } from "zod";
import type { flashcardsSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function FlashcardsView(props: StudyViewProps<z.infer<typeof flashcardsSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
