"use client";
import type { z } from "zod";
import type { podcastSchema } from "@/lib/study/schemas";
import type { StudyViewProps } from "../types";

// STUB: replaced by the real view.
export function PodcastView(props: StudyViewProps<z.infer<typeof podcastSchema>>) {
  return <pre className="text-xs">{JSON.stringify(props.content, null, 2)}</pre>;
}
