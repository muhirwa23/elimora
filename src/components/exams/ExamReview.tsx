"use client";
// The lecturer checks each question of a class exam before sharing it: edit, delete, replace with a new question,
// or tick it as checked. The server refuses to share a class exam while any question is unchecked.
import { useState } from "react";
import { CheckCircle2, Circle, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type { Question } from "@/lib/study/schemas";
import { api } from "@/lib/client/api";
import { QuestionCard } from "@/components/study/QuestionCard";
import { Badge, Button, Card, cn, ErrorNote, Modal } from "@/components/ui";
import { QuestionEditor } from "@/components/exams/QuestionEditor";

export interface ReviewState {
  needed: boolean;
  unchecked: number;
  total: number;
  /** Students have started the exam: questions can be fixed but not deleted or replaced. */
  started: boolean;
}

const EDIT_WARNING = "Students have already answered this exam. Fix typos if you need to: students who already answered keep the marks they got.";

/** Marks a question is worth, as the server counts them. */
export const marksFor = (q: { type: string; marks?: number }) => q.marks ?? (q.type === "free" ? 4 : 1);

/** "Checked" is shown for a ticked question and for older questions that never had a tick. */
const isChecked = (q: Question) => q.reviewed !== false;

export function TopicTag({ topic, className }: { topic?: string; className?: string }) {
  if (!topic) return null;
  return (
    <span className={cn("inline-flex max-w-[16rem] items-center truncate rounded-full bg-mint/40 px-2 py-0.5 text-[11px] font-semibold text-ink", className)} title={`Topic: ${topic}`}>
      {topic}
    </span>
  );
}

type Confirm = { kind: "delete" | "replace"; index: number } | { kind: "all" } | null;

export function ExamReview({
  examId,
  questions,
  published,
  classExam,
  review,
  onChanged,
}: {
  examId: string;
  questions: Question[];
  published: boolean;
  classExam: boolean;
  review: ReviewState;
  onChanged: () => Promise<unknown> | void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState<Confirm>(null);
  const count = questions.length;
  const checked = questions.filter(isChecked).length;
  const left = count - checked;
  const percent = count ? Math.round((checked / count) * 100) : 0;
  // Replacing changes the question students see, so it waits until the exam is hidden; deleting waits for no attempts.
  const canReplace = !review.started && !(published && classExam);
  const canDelete = !review.started && count > 1;
  // Ticks matter for class exams (and any exam with unchecked questions); a personal practice exam just gets editing.
  const showTicks = classExam || left > 0;

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError("");
    setNote("");
    try {
      await fn();
      await onChanged();
      if (done) setNote(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Reload the page and try again.");
    } finally {
      setBusy(null);
    }
  }

  const tick = (i: number, reviewed: boolean) =>
    run(`tick-${i}`, () => api(`/api/exams/${examId}/questions/${i}`, { method: "PATCH", body: { count, reviewed } }));

  async function saveEdit(i: number, question: Record<string, unknown>) {
    const out = await api<{ warning?: string }>(`/api/exams/${examId}/questions/${i}`, { method: "PATCH", body: { count, question } });
    setEditing(null);
    setNote(out.warning ?? `Question ${i + 1} saved and marked as checked.`);
    await onChanged();
  }

  function doConfirm() {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    if (c.kind === "all") void run("all", () => api(`/api/exams/${examId}/check-all`, { body: { count } }), "Every question is marked as checked.");
    else if (c.kind === "delete") void run(`delete-${c.index}`, () => api(`/api/exams/${examId}/questions/${c.index}?count=${count}`, { method: "DELETE" }), `Question ${c.index + 1} deleted.`);
    else
      void run(
        `replace-${c.index}`,
        () => api(`/api/exams/${examId}/questions/${c.index}/replace`, { body: { count } }),
        `Question ${c.index + 1} replaced. Read the new one and tick it when it's right.`,
      );
  }

  return (
    <section aria-labelledby="review-heading" className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="review-heading" className="text-[16px] font-bold">
            {showTicks ? "Check the questions" : "Questions and answers"}
          </h2>
          <p className="text-[13px] text-muted">
            {classExam ? "Read each question and its answer. Students can see the exam only after every question is checked and you share it." : "Read each question and its answer."}
          </p>
        </div>
        {left > 0 && (
          <Button variant="soft" className="min-h-11" onClick={() => setConfirm({ kind: "all" })} loading={busy === "all"}>
            Mark all as checked
          </Button>
        )}
      </div>

      {showTicks && (
      <Card className="grid gap-2 p-4" aria-live="polite">
        <div className="flex items-center justify-between text-[14px] font-semibold">
          <span>
            {checked} of {count} checked
          </span>
          {left === 0 ? <Badge tone="lime">All checked</Badge> : <span className="text-[13px] text-muted">{left} to go</span>}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-sage" role="progressbar" aria-valuemin={0} aria-valuemax={count} aria-valuenow={checked} aria-label="Questions checked">
          <div className={cn("h-full rounded-full transition-all", left ? "bg-moss" : "bg-lime")} style={{ width: `${Math.max(2, percent)}%` }} />
        </div>
      </Card>
      )}

      {review.started && <p className="rounded-xl bg-amber/20 px-3 py-2 text-[13px] text-[#7a4a1d]">{EDIT_WARNING} Questions can&apos;t be deleted or replaced now, because answers are kept by question number.</p>}
      {!review.started && published && classExam && (
        <p className="rounded-xl bg-sage px-3 py-2 text-[13px] text-ink-3">Students can see this exam. To replace a question, hide the exam from students first.</p>
      )}
      {note && (
        <p className="rounded-xl bg-mint/40 px-3 py-2 text-[13px] text-ink" role="status">
          {note}
        </p>
      )}
      <ErrorNote>{error}</ErrorNote>

      <ol className="grid gap-3">
        {questions.map((q, i) => (
          <li key={`${i}-${q.prompt.slice(0, 40)}`}>
            {editing === i ? (
              <QuestionEditor question={q} index={i} onSave={(nq) => saveEdit(i, nq)} onCancel={() => setEditing(null)} warning={review.started ? EDIT_WARNING : undefined} />
            ) : (
              <div className={cn("overflow-hidden rounded-[var(--radius-card)] border", isChecked(q) ? "border-line" : "border-amber/70")}>
                <QuestionCard
                  question={q}
                  index={i}
                  total={count}
                  value={undefined}
                  reveal
                  className="rounded-none border-0 shadow-none"
                  headerExtra={
                    <span className="flex flex-wrap items-center gap-1.5">
                      <TopicTag topic={q.topic} />
                      {q.type !== "free" && <span>{marksFor(q)} {marksFor(q) === 1 ? "mark" : "marks"}</span>}
                    </span>
                  }
                />
                <div className="flex flex-wrap items-center gap-2 border-t border-line bg-cream/60 px-3 py-2">
                  {showTicks && (
                  <Button
                    variant={isChecked(q) ? "lime" : "outline"}
                    className="min-h-11"
                    aria-pressed={isChecked(q)}
                    loading={busy === `tick-${i}`}
                    disabled={isChecked(q) && published && classExam}
                    title={isChecked(q) && published && classExam ? "Hide the exam from students before you uncheck a question." : undefined}
                    icon={isChecked(q) ? <CheckCircle2 className="size-4" /> : <Circle className="size-4" />}
                    onClick={() => void tick(i, !isChecked(q))}
                  >
                    {isChecked(q) ? "Checked" : "Mark as checked"}
                  </Button>
                  )}
                  <Button variant="ghost" className="min-h-11" icon={<Pencil className="size-4" />} onClick={() => setEditing(i)} disabled={!!busy}>
                    Edit
                  </Button>
                  {canReplace && (
                    <Button variant="ghost" className="min-h-11" icon={<RefreshCw className="size-4" />} loading={busy === `replace-${i}`} disabled={!!busy && busy !== `replace-${i}`} onClick={() => setConfirm({ kind: "replace", index: i })}>
                      Replace with a new question
                    </Button>
                  )}
                  {canDelete && (
                    <Button
                      variant="ghost"
                      className="min-h-11 text-coral hover:bg-coral/10 sm:ml-auto"
                      icon={<Trash2 className="size-4" />}
                      loading={busy === `delete-${i}`}
                      disabled={!!busy && busy !== `delete-${i}`}
                      onClick={() => setConfirm({ kind: "delete", index: i })}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === "all" ? "Mark every question as checked?" : confirm?.kind === "delete" ? `Delete question ${confirm.index + 1}?` : confirm ? `Replace question ${confirm.index + 1}?` : ""}
      >
        <p className="text-sm text-ink-3">
          {confirm?.kind === "all"
            ? `Only do this if you have read all ${left} remaining ${left === 1 ? "question" : "questions"} and their answers. Students can see the exam once you share it.`
            : confirm?.kind === "delete"
              ? "The question and its answer are removed from the exam. This can't be undone."
              : confirm
                ? `We'll write a new question of the same type on the same idea, from the same material and worth the same marks. The old question is removed. Check the new one before you share the exam.`
                : null}
        </p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" size="lg" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button variant={confirm?.kind === "delete" ? "danger" : "primary"} size="lg" onClick={doConfirm}>
            {confirm?.kind === "all" ? "Yes, all checked" : confirm?.kind === "delete" ? "Delete question" : "Replace it"}
          </Button>
        </div>
      </Modal>
    </section>
  );
}
