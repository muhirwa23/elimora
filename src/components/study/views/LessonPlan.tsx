"use client";
import type { z } from "zod";
import type { lessonPlanSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function LessonPlanView(props: StudyViewProps<z.infer<typeof lessonPlanSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
