"use client";
import type { z } from "zod";
import type { summarySchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function SummaryView(props: StudyViewProps<z.infer<typeof summarySchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
