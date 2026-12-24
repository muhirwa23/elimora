"use client";
import type { z } from "zod";
import type { quizSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function QuizView(props: StudyViewProps<z.infer<typeof quizSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
