"use client";
import { useParams } from "next/navigation";
import { useApi } from "@/lib/client/api";
import { EmptyState, Spinner } from "@/components/ui";
import { StudentWriting } from "@/components/writing/StudentWriting";
import { LecturerTask } from "@/components/writing/LecturerTask";
import type { CoachMessage, WritingTask, WritingWork } from "@/components/writing/types";

interface TaskResponse { task: WritingTask; sources: { id: string; title: string }[]; manage: boolean; course: { id: string; name: string }; counts: { submitted: number; started: number } | null }

export default function WritingTaskPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const { data, error, mutate } = useApi<TaskResponse>(`/api/writing/${taskId}`);
  const learn = data && !data.manage;
  const { data: mine, error: workError } = useApi<{ work: WritingWork; messages: CoachMessage[]; closed: boolean }>(learn ? `/api/writing/${taskId}/work` : null);
  if (error || workError) return <div className="mx-auto max-w-xl px-4 py-16"><EmptyState title="Couldn't open this writing task">{(error ?? workError)?.message ?? "It may have been removed."}</EmptyState></div>;
  if (!data || (learn && !mine)) return <div className="grid min-h-[50vh] place-items-center"><Spinner /></div>;
  if (data.manage) return <LecturerTask task={data.task} sources={data.sources} course={data.course} onChange={() => void mutate()} />;
  return <StudentWriting key={mine!.work.id} task={data.task} sources={data.sources} course={data.course} initial={mine!.work} initialMessages={mine!.messages} closed={mine!.closed} />;
}
