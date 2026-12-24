"use client";
import type { z } from "zod";
import type { whiteboardSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function WhiteboardView(props: StudyViewProps<z.infer<typeof whiteboardSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
