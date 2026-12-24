"use client";
import type { z } from "zod";
import type { chaptersSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function ChaptersView(props: StudyViewProps<z.infer<typeof chaptersSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
