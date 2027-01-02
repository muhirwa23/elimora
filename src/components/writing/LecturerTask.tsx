"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Pencil } from "lucide-react";
import { api, ApiError, useApi } from "@/lib/client/api";
import { Badge, Button, Card, EmptyState, ErrorNote } from "@/components/ui";
import { TASK_KIND_LABEL, type Stage } from "@/lib/writing/text";
import { TaskModal } from "./TaskModal";
import { dueLabel, STAGE_LABEL, wordRange, type WritingTask } from "./types";

interface StudentRow {
  userId: string;
  name: string;
  workId: string | null;
  stage: Stage | null;
  submittedAt: string | null;
  late: boolean | null;
  markedAt: string | null;
  feedbackRounds: number | null;
  savedAt: string | null;
  words: number;
  outsidePastes: number;
}

const COACH_LABEL = { full: "Full coach", feedback: "Feedback only", off: "Coach off" } as const;

export function LecturerTask({ task, sources, course, onChange }: { task: WritingTask; sources: { id: string; title: string }[]; course: { id: string; name: string }; onChange: () => void }) {
  const router = useRouter();
  const { data, mutate } = useApi<{ students: StudentRow[] }>(`/api/writing/${task.id}/submissions`);
  const { data: space } = useApi<{ documents: { id: string; title: string; purpose: string; status: string }[] }>(`/api/spaces/${course.id}`);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const students = data?.students ?? [];
  const handed = students.filter((s) => s.submittedAt).length;
  const toMark = students.filter((s) => s.submittedAt && !s.markedAt).length;
  const docs = (space?.documents ?? []).filter((d) => d.purpose === "material" && d.status === "ready").map((d) => ({ id: d.id, title: d.title }));

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/writing/${task.id}`, { method: "PATCH", body });
      onChange();
      void mutate();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm("Delete this writing task and any drafts students have started? This can't be undone.")) return;
    setBusy(true);
    try {
      await api(`/api/writing/${task.id}`, { method: "DELETE" });
      router.push(`/app/spaces/${course.id}#writing`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't delete. Try again.");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 pb-24 pt-6 sm:px-6">
      <Link href={`/app/spaces/${course.id}#writing`} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="size-4" />{course.name}</Link>
      <header className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] font-extrabold leading-tight sm:text-[26px]">{task.title}</h1>
          <p className="mt-1 text-[13px] text-muted">{[TASK_KIND_LABEL[task.kind], wordRange(task.minWords, task.maxWords), dueLabel(task.dueAt), COACH_LABEL[task.coachLevel]].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit</Button>
          {!task.published ? (
            <Button size="sm" loading={busy} onClick={() => void patch({ published: true })}>Give to students</Button>
          ) : task.closed ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void patch({ closed: false })}>Reopen task</Button>
          ) : (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void patch({ closed: true })}>Close task</Button>
          )}
          {handed === 0 && <Button size="sm" variant="ghost" loading={busy} onClick={() => void remove()}>Delete</Button>}
        </div>
      </header>
      {error && <ErrorNote>{error}</ErrorNote>}
      <Card className="mt-4 p-4 text-[14px]">
        <p className="whitespace-pre-wrap">{task.instructions}</p>
        {task.rubric.length > 0 && <p className="mt-2 text-[13px] text-muted">Rubric: {task.rubric.map((c) => c.name).join("; ")}</p>}
        {sources.length > 0 && <p className="mt-1 text-[13px] text-muted">Readings: {sources.map((s) => s.title).join(", ")}</p>}
      </Card>

      <section className="mt-6">
        <div className="mb-2 flex items-end justify-between">
          <h2 className="text-[18px] font-extrabold">Students</h2>
          <span className="text-[13px] text-muted">{handed} of {students.length} handed in{toMark ? ` · ${toMark} to mark` : ""}</span>
        </div>
        {!task.published && <p className="mb-2 text-[13px] text-muted">Students can&apos;t see this task until you give it to them.</p>}
        {data && students.length === 0 ? (
          <EmptyState title="No students in this course yet">Share the course&apos;s join code so students can join.</EmptyState>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
            {students.map((s) => {
              const row = (
                <div className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold">{s.name}</div>
                    <div className="text-[12px] text-muted">
                      {s.workId ? `${s.words} words` : "Not opened"}
                      {s.feedbackRounds ? ` · ${s.feedbackRounds} feedback ${s.feedbackRounds === 1 ? "round" : "rounds"}` : ""}
                      {s.outsidePastes ? ` · ${s.outsidePastes} large ${s.outsidePastes === 1 ? "paste" : "pastes"} from outside` : ""}
                    </div>
                  </div>
                  {s.markedAt ? <Badge tone="mint">Marked</Badge> : s.submittedAt ? <Badge tone={s.late ? "amber" : "lime"}>{s.late ? "Late" : "Handed in"}</Badge> : s.stage ? <Badge tone="sage">{STAGE_LABEL[s.stage]}</Badge> : <Badge tone="sage">Not started</Badge>}
                </div>
              );
              return (
                <li key={s.userId}>
                  {s.workId && s.submittedAt ? <Link href={`/app/writing/work/${s.workId}`} className="block transition hover:bg-cream">{row}</Link> : row}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-[12px] text-muted">You can read a student&apos;s work once they hand it in. Opening it is recorded in the school&apos;s access log.</p>
      </section>
      {editing && (
        <TaskModal open={editing} onClose={() => setEditing(false)} spaceId={course.id} docs={docs} task={task}
          onSaved={() => { setEditing(false); onChange(); }} />
      )}
    </div>
  );
}
