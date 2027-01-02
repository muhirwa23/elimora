"use client";
// The lecturer's list of the class's attempts on one exam, with late hand-ins, answers waiting to be marked,
// the tutor level each was taken under, and a dialog to mark written answers.
import { useState } from "react";
import { Clock, PenLine } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Badge, Button, Card, ErrorNote, Input, Label, Modal, Spinner, Textarea } from "@/components/ui";
import { HelpLevelBadge, isHelp } from "@/components/exams/HelpLevel";
import { IntegrityBadges, IntegritySummaryLine, IntegrityTimeline, type IntegritySummary } from "@/components/exams/Integrity";

export interface ClassAttempt {
  id: string;
  userId: string;
  name: string;
  startedAt: string;
  submittedAt: string | null;
  score: number | null;
  maxScore: number | null;
  late: boolean;
  pendingCount: number;
  helpLevel: string | null;
  /** What the integrity watch noted (null when it was off or nothing was sent). */
  integrity?: IntegritySummary | null;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const round1 = (n: number) => Math.round(n * 10) / 10;

export interface TopicResult {
  topic: string;
  percent: number;
  answers: number;
}

export function ClassAttempts({ attempts, onChanged, topics }: { attempts: ClassAttempt[]; onChanged: () => void; topics?: TopicResult[] }) {
  const [marking, setMarking] = useState<ClassAttempt | null>(null);
  const [timeline, setTimeline] = useState<ClassAttempt | null>(null);
  const waiting = attempts.filter((a) => a.pendingCount > 0).length;
  return (
    <section aria-labelledby="class-attempts-heading" className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="class-attempts-heading" className="text-[16px] font-bold">
          Students&apos; attempts
        </h2>
        {waiting > 0 && <span className="text-[13px] font-semibold text-[#7a4a1d]">{waiting === 1 ? "1 attempt has" : `${waiting} attempts have`} answers to mark</span>}
      </div>
      {attempts.some((a) => a.integrity) && <IntegritySummaryLine attempts={attempts} />}
      {!attempts.length ? (
        <p className="rounded-2xl border border-dashed border-line bg-cream/60 px-4 py-5 text-[14px] text-muted">No student has started this exam yet.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
          {attempts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold">{a.name}</div>
                <div className="text-[12px] text-muted">
                  {a.submittedAt ? `Handed in ${when(a.submittedAt)}` : `Started ${when(a.startedAt)} · not handed in`}
                  {a.submittedAt && a.score !== null && a.maxScore ? ` · ${round1(a.score)}/${round1(a.maxScore)}` : ""}
                </div>
              </div>
              {a.late && (
                <Badge tone="coral">
                  <Clock className="size-3" aria-hidden /> Late: time ran out
                </Badge>
              )}
              {isHelp(a.helpLevel) && <HelpLevelBadge level={a.helpLevel} short />}
              <IntegrityBadges s={a.integrity ?? null} onOpen={() => setTimeline(a)} />
              {a.pendingCount > 0 && (
                <Button size="sm" variant="soft" className="min-h-11" icon={<PenLine className="size-4" />} onClick={() => setMarking(a)}>
                  Mark {a.pendingCount}
                </Button>
              )}
              {a.submittedAt && a.pendingCount === 0 && (
                <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setMarking(a)}>
                  Written answers
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {topics && topics.length > 0 && <TopicAverages topics={topics} />}
      {timeline?.integrity && <IntegrityTimeline name={timeline.name} s={timeline.integrity} onClose={() => setTimeline(null)} />}
      {marking && (
        <MarkDialog
          attempt={marking}
          onClose={() => setMarking(null)}
          onSaved={() => {
            setMarking(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

/** The class's average per topic tag, weakest first (handed-in attempts; answers still to mark left out). */
function TopicAverages({ topics }: { topics: TopicResult[] }) {
  return (
    <Card className="mt-1 grid gap-3 p-4">
      <div>
        <h3 className="text-[14px] font-bold">Class average by topic</h3>
        <p className="text-[12px] text-muted">From handed-in attempts. Weakest topics first.</p>
      </div>
      <ul className="grid gap-2.5">
        {topics.map((t) => (
          <li key={t.topic} className="grid gap-1">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-semibold" title={t.topic}>
                {t.topic}
              </span>
              <span className="tabular-nums text-muted">
                {t.percent}% · {t.answers} {t.answers === 1 ? "answer" : "answers"}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-sage">
              <div className={t.percent < 40 ? "h-full rounded-full bg-coral" : t.percent < 70 ? "h-full rounded-full bg-amber" : "h-full rounded-full bg-moss"} style={{ width: `${Math.max(3, t.percent)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface FreeAnswer {
  index: number;
  prompt: string;
  marks: number;
  modelAnswer: string;
  keyPoints: string[];
  answer: string;
  score: number | null;
  feedback: string;
  pending: boolean;
}

function MarkDialog({ attempt, onClose, onSaved }: { attempt: ClassAttempt; onClose: () => void; onSaved: () => void }) {
  const { data, error } = useApi<{ answers: FreeAnswer[] }>(`/api/attempts/${attempt.id}/mark`);
  const [marks, setMarks] = useState<Record<number, { score: string; feedback: string }>>({});
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");

  const value = (a: FreeAnswer) => marks[a.index] ?? { score: a.pending || a.score === null ? "" : String(a.score), feedback: a.pending ? "" : a.feedback };
  const set = (a: FreeAnswer, patch: Partial<{ score: string; feedback: string }>) => setMarks((m) => ({ ...m, [a.index]: { ...value(a), ...patch } }));

  async function save() {
    const list = data?.answers ?? [];
    const out: { index: number; score: number; feedback?: string }[] = [];
    for (const a of list) {
      const v = marks[a.index];
      if (!v || v.score.trim() === "") continue;
      const n = Number(v.score);
      if (!Number.isFinite(n) || n < 0 || n > a.marks) {
        setSaveError(`Question ${a.index + 1}: give a mark from 0 to ${a.marks}.`);
        return;
      }
      out.push({ index: a.index, score: n, ...(v.feedback.trim() ? { feedback: v.feedback.trim() } : {}) });
    }
    if (!out.length) {
      setSaveError("Give at least one mark first.");
      return;
    }
    setBusy(true);
    setSaveError("");
    try {
      await api(`/api/attempts/${attempt.id}/mark`, { body: { marks: out } });
      onSaved();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "We couldn't save the marks. Try again.");
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Written answers: ${attempt.name}`} wide>
      {error ? (
        <ErrorNote>{error.message}</ErrorNote>
      ) : !data ? (
        <div className="grid min-h-32 place-items-center">
          <Spinner />
        </div>
      ) : !data.answers.length ? (
        <p className="text-sm text-muted">This exam has no written answers.</p>
      ) : (
        <div className="grid gap-4">
          {data.answers.map((a) => {
            const v = value(a);
            return (
              <Card key={a.index} className="grid gap-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[14px] font-semibold">
                    {a.index + 1}. {a.prompt}
                  </p>
                  {a.pending ? <Badge tone="amber">To mark</Badge> : <Badge tone="sage">Marked</Badge>}
                </div>
                <div className="rounded-xl bg-cream px-3 py-2 text-[14px] whitespace-pre-wrap">{a.answer || <span className="text-muted">No answer given.</span>}</div>
                <details className="text-[13px] text-muted">
                  <summary className="cursor-pointer py-1 font-semibold text-ink-3">Model answer and key points</summary>
                  <p className="mt-1">{a.modelAnswer}</p>
                  <ul className="mt-1 list-disc pl-5">
                    {a.keyPoints.map((k, i) => (
                      <li key={i}>{k}</li>
                    ))}
                  </ul>
                </details>
                <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
                  <label className="block">
                    <Label hint={`of ${a.marks}`}>Mark</Label>
                    <Input type="number" inputMode="decimal" min={0} max={a.marks} step={0.5} value={v.score} onChange={(e) => set(a, { score: e.target.value })} />
                  </label>
                  <label className="block">
                    <Label hint="optional">Comment for the student</Label>
                    <Textarea rows={2} maxLength={1000} value={v.feedback} onChange={(e) => set(a, { feedback: e.target.value })} />
                  </label>
                </div>
              </Card>
            );
          })}
          <ErrorNote>{saveError}</ErrorNote>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" size="lg" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button size="lg" onClick={() => void save()} loading={busy}>
              Save marks
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
