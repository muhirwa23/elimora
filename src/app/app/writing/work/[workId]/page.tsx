"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, ApiError, useApi } from "@/lib/client/api";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Label, Spinner, Textarea } from "@/components/ui";
import { ProcessRecord, type RecordEvent, type Version } from "@/components/writing/ProcessRecord";
import type { FeedbackExtras, WritingTask } from "@/components/writing/types";
import { wordCount } from "@/lib/writing/text";

interface Work {
  id: string;
  studentName: string;
  body: string;
  reflection: string | null;
  submittedAt: string | null;
  late: boolean;
  reopenedAt: string | null;
  stageSeconds: Record<string, number>;
  sessions: number;
  mark: { criteria?: Record<string, { level?: string; comment?: string }>; comment?: string; score?: number | null } | null;
  markedAt: string | null;
}
interface Resp { work: Work; task: WritingTask; events: RecordEvent[]; feedback: { content: string; extras: { feedback?: FeedbackExtras } | null; createdAt: string }[]; versions: Version[]; course: { id: string; name: string } }

export default function SubmissionPage() {
  const { workId } = useParams<{ workId: string }>();
  const { data, error, mutate } = useApi<Resp>(`/api/writing/work/${workId}`);
  if (error) return <div className="mx-auto max-w-xl px-4 py-16"><EmptyState title="Couldn't open this work">{error.message}</EmptyState></div>;
  if (!data) return <div className="grid min-h-[50vh] place-items-center"><Spinner /></div>;
  return <Submission key={data.work.id} data={data} onChange={() => void mutate()} />;
}

function Submission({ data, onChange }: { data: Resp; onChange: () => void }) {
  const { work, task } = data;
  const [criteria, setCriteria] = useState<Record<string, { level?: string; comment?: string }>>(work.mark?.criteria ?? {});
  const [comment, setComment] = useState(work.mark?.comment ?? "");
  const [score, setScore] = useState(work.mark?.score != null ? String(work.mark.score) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await api(`/api/writing/work/${work.id}`, { method: "PATCH", body });
      setSaved(true);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-6">
      <Link href={`/app/writing/${task.id}`} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="size-4" />{task.title}</Link>
      <header className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-extrabold">{work.studentName}</h1>
        <div className="flex gap-2">
          {work.late && <Badge tone="amber">Late</Badge>}
          {work.markedAt ? <Badge tone="mint">Marked</Badge> : work.submittedAt ? <Badge tone="lime">Handed in</Badge> : <Badge tone="sage">Reopened</Badge>}
        </div>
      </header>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-4">
          <Card className="p-4">
            <div className="text-[12px] text-muted">{wordCount(work.body)} words{work.submittedAt ? ` · handed in ${new Date(work.submittedAt).toLocaleString()}` : ""}</div>
            <div className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed">{work.body}</div>
          </Card>
          {work.reflection && (
            <Card className="p-4"><h2 className="text-[14px] font-bold">Their reflection</h2><p className="mt-1 whitespace-pre-wrap text-[14px]">{work.reflection}</p></Card>
          )}
          {data.feedback.length > 0 && (
            <Card className="p-4">
              <details>
                <summary className="cursor-pointer text-[14px] font-bold">Coach feedback they received ({data.feedback.length})</summary>
                {data.feedback.map((f, i) => (
                  <div key={i} className="mt-3 rounded-xl bg-cream p-3 text-[13px]">
                    <div className="text-muted">{new Date(f.createdAt).toLocaleString()}</div>
                    <p className="mt-1 whitespace-pre-wrap">{f.content}</p>
                    {f.extras?.feedback?.comments?.length ? (
                      <ul className="mt-1 list-disc pl-5">{f.extras.feedback.comments.map((c, j) => <li key={j}>“{c.quote}”: {c.text}</li>)}</ul>
                    ) : null}
                  </div>
                ))}
              </details>
            </Card>
          )}
          <Card className="p-4">
            <h2 className="text-[14px] font-bold">How it was written</h2>
            <div className="mt-2"><ProcessRecord stageSeconds={work.stageSeconds} sessions={work.sessions} events={data.events} versions={data.versions} /></div>
          </Card>
        </div>
        <aside className="space-y-4">
          <Card className="p-4">
            <h2 className="text-[14px] font-bold">Your marks</h2>
            <p className="text-[12px] text-muted">The student sees these once you save.</p>
            <div className="mt-3 space-y-3">
              {task.rubric.map((c) => (
                <div key={c.id}>
                  <Label>{c.name}</Label>
                  <select aria-label={`Level for ${c.name}`} className="h-9 w-full rounded-xl border border-line bg-paper px-2 text-[14px]" value={criteria[c.id]?.level ?? ""}
                    onChange={(e) => setCriteria((x) => ({ ...x, [c.id]: { ...x[c.id], level: e.target.value || undefined } }))}>
                    <option value="">Not marked</option>
                    {(c.levels.length ? c.levels : [{ label: "Strong" }, { label: "Secure" }, { label: "Developing" }, { label: "Not yet" }]).map((l) => <option key={l.label} value={l.label}>{l.label}</option>)}
                  </select>
                  <Input className="mt-1" aria-label={`Comment on ${c.name}`} placeholder="Comment (optional)" maxLength={2000} value={criteria[c.id]?.comment ?? ""}
                    onChange={(e) => setCriteria((x) => ({ ...x, [c.id]: { ...x[c.id], comment: e.target.value } }))} />
                </div>
              ))}
              <div>
                <Label>Score (optional)</Label>
                <Input aria-label="Score" inputMode="decimal" value={score} onChange={(e) => setScore(e.target.value.replace(/[^\d.]/g, ""))} />
              </div>
              <div>
                <Label>Comment to the student</Label>
                <Textarea aria-label="Comment to the student" rows={5} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} />
              </div>
              {error && <ErrorNote>{error}</ErrorNote>}
              {saved && <p className="text-[13px] text-moss">Saved.</p>}
              <Button className="w-full" loading={busy} disabled={!work.submittedAt}
                onClick={() => void save({ criteria, comment, score: score.trim() ? Number(score) : null })}>Save marks</Button>
            </div>
          </Card>
          {work.submittedAt && !work.reopenedAt && (
            <Card className="p-4">
              <h2 className="text-[14px] font-bold">Let them revise</h2>
              <p className="mt-1 text-[13px] text-muted">Reopens the work once so the student can change it and hand it in again. Any marks are cleared.</p>
              <Button className="mt-2 w-full" variant="outline" loading={busy} onClick={() => { if (confirm("Reopen this work for the student? Your marks for it will be cleared.")) void save({ reopen: true }); }}>Reopen for revision</Button>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
