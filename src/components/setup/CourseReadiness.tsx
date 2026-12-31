"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Check, ClipboardList, Copy, FileText, Plus, RefreshCw, Sparkles } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import type { CourseReadiness as Readiness, MaterialReadiness, SetState } from "@/lib/setup";
import { Badge, Button, Card, cn, ErrorNote, Spinner } from "@/components/ui";
import { formatDuration, ofMaterials } from "./format";

const KINDS = [
  ["whiteboard", "Lesson"],
  ["quiz", "Quiz"],
  ["flashcards", "Flashcards"],
] as const;

interface Props {
  spaceId: string;
  /** Opens the exam builder (the course page has it). Without it, "Make an exam" links to the course page. */
  onMakeExam?: () => void;
  /** Opens "Add material". Without it, the step links to the course page. */
  onAddMaterial?: () => void;
  className?: string;
}

/** Polling stops after this long, even if something still says it is being made; "Check again" restarts it. */
export const POLL_CAP_MS = 15 * 60_000;
const POLL_EVERY_MS = 5000;

/**
 * The course set-up checklist for lecturers: four plain steps, each with one button that does the next thing.
 * Polls every 5 seconds while material is being read or its sets are being made, and stops when all is done,
 * when the only sets left are stuck (the server says so after 10 minutes), or after POLL_CAP_MS in any case.
 */
export function CourseReadiness({ spaceId, onMakeExam, onAddMaterial, className }: Props) {
  const path = `/api/spaces/${spaceId}/readiness`;
  const [capped, setCapped] = useState(false);
  const { data, error, isLoading, mutate } = useApi<Readiness>(path, {
    refreshInterval: (latest) => (latest?.busy && !capped ? POLL_EVERY_MS : 0),
  });
  const busy = data?.busy ?? false;
  useEffect(() => {
    if (!busy || capped) return;
    const t = setTimeout(() => setCapped(true), POLL_CAP_MS);
    return () => clearTimeout(t);
  }, [busy, capped]);
  const refresh = () => {
    setCapped(false);
    void mutate();
  };

  if (error && !data) {
    return (
      <Card className={cn("p-4 sm:p-5", className)}>
        <h2 className="text-[17px] font-extrabold">Course set-up</h2>
        <div className="mt-3">
          <ErrorNote>{error.message || "Couldn't load the set-up checklist."}</ErrorNote>
        </div>
        <Button variant="outline" className="mt-3 h-11" onClick={refresh} icon={<RefreshCw className="size-4" />}>
          Try again
        </Button>
      </Card>
    );
  }
  if (isLoading || !data) {
    return (
      <Card className={cn("flex min-h-32 items-center justify-center p-5", className)} aria-busy="true">
        <Spinner />
        <span className="sr-only">Loading the set-up checklist</span>
      </Card>
    );
  }

  const materials = data.materials.items;
  const notesDone = materials.some((m) => m.status === "ready");
  const setsDone = data.prepared.total > 0 && data.prepared.ready === data.prepared.total;
  const examDone = data.exam.shared > 0;
  const joinDone = data.students.joined > 0;
  const done = [notesDone, setsDone, examDone, joinDone].filter(Boolean).length;
  const courseHref = `/app/spaces/${spaceId}`;

  return (
    <Card className={cn("p-4 sm:p-5", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[17px] font-extrabold">Get your course ready</h2>
        <span className="text-[13px] font-semibold text-muted" aria-live="polite">
          {done === 4 ? "All done" : `${done} of 4 done`}
          {data.busy && !capped && (
            <span className="ml-2 inline-flex items-center gap-1 text-moss">
              <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" /> Working…
            </span>
          )}
        </span>
      </div>
      {data.busy && capped && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-cream px-3 py-2 text-[13px] text-ink-2">
          <span className="flex-1">This is taking a while, so we stopped checking.</span>
          <Button variant="outline" className="h-11" onClick={refresh} icon={<RefreshCw className="size-4" />}>
            Check again
          </Button>
        </div>
      )}

      <ol className="mt-4 space-y-3">
        <Step n={1} done={notesDone} title="Add your notes" detail={notesDetail(data)}>
          {!notesDone &&
            data.materials.reading === 0 &&
            (onAddMaterial ? (
              <Button className="h-11" onClick={onAddMaterial} icon={<Plus className="size-4" />}>
                Add material
              </Button>
            ) : (
              <LinkButton href={courseHref} icon={<Plus className="size-4" />}>
                Add material
              </LinkButton>
            ))}
          {data.materials.failed > 0 && (
            <ul className="mt-1 space-y-1 text-[12px] text-coral">
              {materials
                .filter((m) => m.status === "failed")
                .map((m) => (
                  <li key={m.id}>
                    <span className="font-semibold">{m.title}:</span> {m.error || "couldn't be read."}
                  </li>
                ))}
            </ul>
          )}
        </Step>

        <Step
          n={2}
          done={setsDone}
          title={`Lesson, quiz and flashcards ready${data.prepared.total ? ` (${ofMaterials(data.prepared.ready, data.prepared.total)})` : ""}`}
          detail={timingDetail(data)}
        >
          {materials.length > 0 && !setsDone && (
            <ul className="mt-1 divide-y divide-line overflow-hidden rounded-xl border border-line bg-paper">
              {materials.map((m) => (
                <MaterialRow key={m.id} spaceId={spaceId} material={m} onChange={refresh} />
              ))}
            </ul>
          )}
        </Step>

        <Step
          n={3}
          done={examDone}
          title="Make and check an exam"
          detail={examDone ? `${data.exam.shared} shared with students` : data.exam.made ? `${data.exam.made} made, not shared yet. Open it, check it and share it.` : "Build a timed exam from your material."}
        >
          {!examDone &&
            (onMakeExam ? (
              <Button className="h-11" variant="outline" onClick={onMakeExam} disabled={!notesDone} icon={<ClipboardList className="size-4" />}>
                Make an exam
              </Button>
            ) : (
              <LinkButton href={`${courseHref}?newExam=1#exams`} icon={<ClipboardList className="size-4" />}>
                Make an exam
              </LinkButton>
            ))}
        </Step>

        <Step
          n={4}
          done={joinDone}
          title="Share the join code with students"
          detail={
            joinDone
              ? `${data.students.joined} ${data.students.joined === 1 ? "student has" : "students have"} joined`
              : data.students.joinCode
                ? `No students yet. Your code is ${data.students.joinCode}.`
                : "No join code yet. Make one in the course's join code card."
          }
        >
          {data.students.joinCode && <CopyCode code={data.students.joinCode} />}
        </Step>
      </ol>
    </Card>
  );
}

function notesDetail(d: Readiness): string {
  const m = d.materials;
  if (!m.count) return "Upload notes, slides or a reading.";
  const parts = [`${m.count} ${m.count === 1 ? "file" : "files"}`];
  if (m.reading) parts.push(`${m.reading} still reading`);
  if (m.failed) parts.push(`${m.failed} couldn't be read`);
  return parts.join(" · ");
}

function timingDetail(d: Readiness): string | undefined {
  const t = d.timing;
  const parts: string[] = [];
  if (t.latestMs !== null) parts.push(`Latest upload ready in ${formatDuration(t.latestMs)}`);
  else if (t.latestWaiting) parts.push("Getting your latest upload ready");
  if (t.medianMs !== null && t.timed > 1) parts.push(`usually ${formatDuration(t.medianMs)} in this course`);
  if (!parts.length) return d.prepared.total ? "Students learn from these, and the tutor picks lessons from them." : undefined;
  return `${parts.join(", ")} (goal: ${formatDuration(t.targetMs)}).`;
}

function Step({ n, done, title, detail, children }: { n: number; done: boolean; title: string; detail?: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold",
          done ? "bg-moss text-paper" : "border border-line bg-cream text-ink-3",
        )}
        aria-hidden
      >
        {done ? <Check className="size-4" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <div className={cn("text-[15px] font-bold", done && "text-ink-3")}>
            <span className="sr-only">{done ? "Done: " : "To do: "}</span>
            {title}
          </div>
          {detail && <p className="text-[13px] text-muted">{detail}</p>}
        </div>
        {children}
      </div>
    </li>
  );
}

const STATE_TEXT: Record<SetState, string> = { ready: "ready", making: "being made", stuck: "stuck", none: "not made", failed: "failed" };

function SetChip({ label, state, approved }: { label: string; state: SetState; approved: boolean }) {
  const tone = state === "ready" ? "mint" : state === "making" ? "amber" : state === "failed" || state === "stuck" ? "coral" : "sage";
  return (
    <Badge tone={tone} className="text-[12px]">
      {state === "ready" && <Check className="size-3" />}
      {state === "making" && <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />}
      <span>
        {label} <span className="sr-only">{STATE_TEXT[state]}</span>
        {state === "ready" && !approved ? " · not checked" : ""}
        {state === "failed" ? " · failed" : ""}
        {state === "stuck" ? " · stuck" : ""}
      </span>
    </Badge>
  );
}

function MaterialRow({ spaceId, material: m, onChange }: { spaceId: string; material: MaterialReadiness; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const missing = KINDS.some(([k]) => m.sets[k].state === "none" || m.sets[k].state === "failed" || m.sets[k].state === "stuck");
  const reading = m.status === "queued" || m.status === "processing";
  const failedError = KINDS.map(([k]) => m.sets[k].error).find(Boolean);

  async function prepare() {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/spaces/${spaceId}/readiness/prepare`, { body: { documentId: m.id } });
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <Link href={`/app/docs/${m.id}`} className="flex min-h-11 items-center gap-1.5 text-[14px] font-semibold hover:underline sm:min-h-6">
          <FileText className="size-4 shrink-0 text-moss" />
          <span className="truncate">{m.title}</span>
          {m.visibility === "draft" && <Badge tone="amber">Draft</Badge>}
        </Link>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {m.status === "failed" ? (
            <Badge tone="coral">Couldn&apos;t read</Badge>
          ) : reading ? (
            <Badge tone="amber">
              <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" /> Reading{m.preparedOnUpload ? ", then getting it ready" : ""}
            </Badge>
          ) : (
            KINDS.map(([k, label]) => <SetChip key={k} label={label} state={m.sets[k].state} approved={m.sets[k].approved} />)
          )}
        </div>
        {failedError && <p className="mt-1 text-[12px] text-coral">{failedError}</p>}
        {err && <p className="mt-1 text-[12px] text-coral">{err}</p>}
      </div>
      {m.status === "ready" && missing && (
        <Button className="h-11 shrink-0" variant="lime" loading={busy} onClick={() => void prepare()} icon={<Sparkles className="size-4" />}>
          Prepare now
        </Button>
      )}
    </li>
  );
}

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setFailed(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="select-all rounded-xl border border-line bg-cream px-3 py-2 font-display text-[16px] font-extrabold tracking-[0.18em]">{code}</span>
      <Button className="h-11" variant="soft" onClick={() => void copy()} icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}>
        {copied ? "Copied" : "Copy join code"}
      </Button>
      {failed && <span className="text-[12px] text-muted">Couldn&apos;t copy. Select the code and copy it.</span>}
    </div>
  );
}

function LinkButton({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-paper px-4 text-sm font-semibold hover:border-ink/30 hover:bg-cream">
      {icon}
      {children}
    </Link>
  );
}
