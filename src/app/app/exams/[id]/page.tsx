"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ChevronRight, Clock, Eye, EyeOff, FileCheck2, ListChecks, Play, ScrollText, Timer, Trash2 } from "lucide-react";
import type { Question, QuestionType } from "@/lib/study/schemas";
import { api, useApi, useMe } from "@/lib/client/api";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Modal, Spinner } from "@/components/ui";
import { pct, TYPE_LABEL, type ShownQuestion } from "@/components/study/QuestionCard";
import { ExamHelpControl, HelpLevelBadge } from "@/components/exams/HelpLevel";
import { ExamIntegrityControl, type IntegrityMode } from "@/components/exams/Integrity";
import { INTEGRITY_NOTICE } from "@/components/exams/integrity-watch";
import { ClassAttempts, type ClassAttempt, type TopicResult } from "@/components/exams/ClassAttempts";
import { ExamReview, marksFor, type ReviewState } from "@/components/exams/ExamReview";
import type { HelpLevel } from "@/lib/integrity";

interface ExamData {
  exam: {
    id: string;
    spaceId: string;
    title: string;
    settings: { count?: number; types?: QuestionType[]; timeLimitMinutes?: number | null; difficulty?: string; mode?: "material" | "past_paper" };
    status: "queued" | "running" | "ready" | "failed";
    error: string | null;
    questions: (Question | ShownQuestion)[] | null;
    published: boolean;
    createdBy: string | null;
    createdAt: string;
    sourceDocumentIds: string[];
    referenceDocumentIds: string[];
    helpLevel: HelpLevel;
    courseHelpLevel: HelpLevel;
    helpLevelSet: boolean;
    integrity?: IntegrityMode;
    integritySet?: boolean;
    /** Timed mock exam: the tutor is off and feedback waits until the time is up. */
    mock?: boolean;
    /** Lecturers only: how far the question check has got. */
    review?: ReviewState;
    approvedAt?: string | null;
  };
  access: "manage" | "learn";
  attempts: { id: string; startedAt: string; submittedAt: string | null; score: number | null; maxScore: number | null; late?: boolean; pendingCount?: number }[];
  classAttempts?: ClassAttempt[];
  topicResults?: TopicResult[];
}

const preparing = (d?: ExamData) => d?.exam.status === "queued" || d?.exam.status === "running";

export default function ExamPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: me } = useMe();
  const { data, error, mutate } = useApi<ExamData>(`/api/exams/${id}`, { refreshInterval: (d) => (preparing(d) ? 3000 : 0) });
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showPreview, setShowPreview] = useState<boolean | null>(null);
  // The question list opens by itself while a class exam has questions to check, and then stays open until the
  // lecturer hides it: checking the last question (or "Mark all as checked") must not fold the list away under them.
  const needsCheck = !!data && data.access === "manage" && !data.exam.published && !!data.classAttempts && (data.exam.review?.unchecked ?? 0) > 0;
  if (needsCheck && showPreview === null) setShowPreview(true);

  if (error) {
    return (
      <div className="mx-auto max-w-2xl">
        <EmptyState title="We couldn't open this exam" action={<Button variant="outline" onClick={() => router.push("/app")}>Go home</Button>}>
          {error.message}
        </EmptyState>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Spinner />
      </div>
    );
  }

  const { exam, access, attempts } = data;
  const manage = access === "manage";
  const canDelete = manage || (!!me && exam.createdBy === me.user.id);
  const open = attempts.find((a) => !a.submittedAt);
  const done = attempts.filter((a) => a.submittedAt);
  const questions = exam.questions ?? [];
  const types = [...new Set(questions.map((q) => q.type))];
  const totalMarks = questions.reduce((n, q) => n + marksFor(q), 0);
  const minutes = exam.settings.timeLimitMinutes ?? null;
  const classExam = !!data.classAttempts;
  const review = exam.review;
  // A class exam can be shared once every question is checked (the server checks too).
  const unchecked = classExam && review ? review.unchecked : 0;
  // The question list opens by itself while there is checking to do (and stays open, see needsCheck above).
  const previewOpen = showPreview ?? (manage && !exam.published && unchecked > 0);
  const markSchemeOpen = manage || done.length > 0;

  async function start() {
    setStarting(true);
    setActionError("");
    try {
      const { attemptId } = await api<{ attemptId: string }>(`/api/exams/${id}/start`, { method: "POST" });
      router.push(`/app/attempts/${attemptId}`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't start the exam.");
      setStarting(false);
    }
  }

  async function togglePublish() {
    setBusy(true);
    setActionError("");
    try {
      await api(`/api/exams/${id}`, { method: "PATCH", body: { published: !exam.published } });
      await mutate();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't change who can see this exam.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`/api/exams/${id}`, { method: "DELETE" });
      router.push(`/app/spaces/${exam.spaceId}`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't delete the exam.");
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <Link href={`/app/spaces/${exam.spaceId}`} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg py-1 text-[13px] font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Back to the space
      </Link>

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {exam.settings.mode === "past_paper" ? <Badge tone="mint">Past paper</Badge> : <Badge>From class material</Badge>}
          {manage && exam.status === "ready" && (exam.published ? <Badge tone="lime">Shared with the class</Badge> : <Badge tone="amber">Only you can see it</Badge>)}
          {exam.mock && (
            <Badge tone="ink">
              <Timer className="size-3" aria-hidden /> Mock exam: timed, no tutor
            </Badge>
          )}
        </div>
        <h1 className="text-[26px] font-extrabold leading-tight sm:text-[30px]">{exam.title}</h1>
      </header>

      {preparing(data) && <Preparing status={exam.status} count={exam.settings.count} />}

      {exam.status === "failed" && (
        <Card className="p-5">
          <h2 className="text-[17px] font-bold">We couldn&apos;t make this exam</h2>
          <div className="mt-2">
            <ErrorNote>{exam.error || "Something went wrong while writing the questions."}</ErrorNote>
          </div>
          <p className="mt-3 text-sm text-muted">
            This can happen when the material has very little text (for example scanned pages) or the AI service is busy. Delete this exam and try again, or pick other material.
          </p>
        </Card>
      )}

      {exam.status === "ready" && (
        <Card className="overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-line border-b border-line bg-cream/60 text-center">
            <Stat icon={<ListChecks className="size-4" />} value={String(questions.length)} label={questions.length === 1 ? "question" : "questions"} />
            <Stat icon={<ScrollText className="size-4" />} value={String(Math.round(totalMarks))} label="marks" />
            <Stat icon={<Clock className="size-4" />} value={minutes ? `${minutes}` : "—"} label={minutes ? "minutes" : "no time limit"} />
          </div>
          <div className="flex flex-col gap-4 p-5">
            <div className="flex flex-wrap gap-1.5">
              {types.map((t) => (
                <Badge key={t}>{TYPE_LABEL[t]}</Badge>
              ))}
            </div>
            {manage ? (
              <ExamHelpControl examId={exam.id} level={exam.helpLevel} courseLevel={exam.courseHelpLevel} ownLevel={exam.helpLevelSet} onChanged={() => void mutate()} />
            ) : (
              <HelpLevelBadge level={exam.helpLevel} className="self-start" />
            )}
            {manage && classExam && exam.integrity && (
              <ExamIntegrityControl examId={exam.id} mode={exam.integrity} ownSetting={!!exam.integritySet} onChanged={() => void mutate()} />
            )}
            {!manage && exam.integrity && exam.integrity !== "off" && (
              <p className="rounded-xl bg-sage px-3 py-2 text-[13px] text-ink-3" data-testid="integrity-before-start">{INTEGRITY_NOTICE[exam.integrity]}</p>
            )}
            <p className="text-sm text-muted">
              {minutes
                ? `The timer starts when you begin and the exam is handed in by itself when time is up. Your answers are saved as you go.`
                : "Take your time. Your answers are saved as you go, so you can come back later."}
            </p>
            {exam.mock && (
              <p className="rounded-xl bg-sage px-3 py-2 text-[13px] text-ink-3">
                Mock exam: timed, no tutor. You see your total when you hand in. The answers and feedback open when your time is up, even if you finish early.
              </p>
            )}
            <ErrorNote>{actionError}</ErrorNote>
            <Button size="lg" variant="lime" className="w-full sm:w-auto sm:self-start" icon={<Play className="size-4" />} onClick={start} loading={starting}>
              {open ? "Continue the exam" : done.length ? "Take it again" : "Start exam"}
            </Button>
          </div>
        </Card>
      )}

      {done.length > 0 && (
        <section aria-labelledby="attempts-heading">
          <h2 id="attempts-heading" className="mb-2 text-[15px] font-bold">
            Your attempts
          </h2>
          <Card className="divide-y divide-line overflow-hidden">
            {done.map((a) => {
              const p = pct(a.score, a.maxScore);
              return (
                <Link key={a.id} href={`/app/attempts/${a.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-cream">
                  <span
                    className={cn(
                      "grid size-11 shrink-0 place-items-center rounded-xl font-display text-[14px] font-extrabold",
                      p === null ? "bg-sage text-muted" : p < 40 ? "bg-coral/15 text-coral" : p < 70 ? "bg-amber/25 text-[#8a5322]" : "bg-lime text-ink",
                    )}
                  >
                    {p === null ? "…" : `${p}%`}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold">{new Date(a.submittedAt!).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
                    <span className="block text-[12px] text-muted">
                      {a.score === null ? "Still marking" : `${round1(Number(a.score))} of ${round1(Number(a.maxScore))} marks`}
                      {a.late ? " · handed in when time ran out" : ""}
                      {a.pendingCount ? ` · ${a.pendingCount} waiting for your teacher` : ""}
                    </span>
                  </span>
                  <ChevronRight className="size-4 text-muted" />
                </Link>
              );
            })}
          </Card>
        </section>
      )}

      {manage && data.classAttempts && <ClassAttempts attempts={data.classAttempts} topics={data.topicResults} onChanged={() => void mutate()} />}

      {(manage || canDelete) && (
        <section aria-labelledby="manage-heading" className="flex flex-col gap-3">
          <h2 id="manage-heading" className="text-[15px] font-bold">
            {manage ? "For lecturers" : "Manage"}
          </h2>
          <div className="flex flex-wrap gap-2">
            {manage && exam.status === "ready" && (
              <Button
                variant={exam.published ? "outline" : "primary"}
                className="min-h-11"
                onClick={togglePublish}
                loading={busy}
                disabled={!exam.published && unchecked > 0}
                icon={exam.published ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              >
                {exam.published ? "Hide from students" : "Share with the class"}
              </Button>
            )}
            {manage && questions.length > 0 && (
              <Button variant="soft" className="min-h-11" onClick={() => setShowPreview(!previewOpen)} aria-expanded={previewOpen}>
                {previewOpen ? "Hide questions" : classExam ? "Check questions and answers" : "See questions and answers"}
              </Button>
            )}
            {exam.status === "ready" && markSchemeOpen && (
              <Link
                href={`/app/exams/${exam.id}/mark-scheme`}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink transition hover:border-ink/30 hover:bg-cream"
              >
                <FileCheck2 className="size-4" aria-hidden /> Mark scheme
              </Link>
            )}
            {canDelete && (
              <Button variant="ghost" className="min-h-11 text-coral hover:bg-coral/10" icon={<Trash2 className="size-4" />} onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
          </div>
          {manage && exam.status === "ready" && !exam.published && (
            <p className="text-[13px] text-muted">
              {unchecked > 0
                ? `Check every question first: ${questions.length - unchecked} of ${questions.length} checked. Students can see the exam once you share it.`
                : "Students can see the exam once you share it."}
            </p>
          )}
          {manage && exam.published && exam.approvedAt && (
            <p className="text-[12px] text-muted">Shared {new Date(exam.approvedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.</p>
          )}
          {previewOpen && manage && exam.status === "ready" && (
            <ExamReview
              examId={exam.id}
              questions={questions as Question[]}
              published={exam.published}
              classExam={classExam}
              review={review ?? { needed: false, unchecked: 0, total: questions.length, started: false }}
              onChanged={() => mutate()}
            />
          )}
        </section>
      )}

      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete this exam?">
        <p className="text-sm text-ink-3">The exam and everyone&apos;s attempts and scores on it will be removed. This can&apos;t be undone.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => setConfirmDelete(false)}>
            Keep it
          </Button>
          <Button variant="danger" className="min-h-11" onClick={remove} loading={busy}>
            Delete exam
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5 px-2 py-4">
      <span className="text-moss" aria-hidden>
        {icon}
      </span>
      <span className="font-display text-[22px] font-extrabold leading-none">{value}</span>
      <span className="text-[12px] text-muted">{label}</span>
    </div>
  );
}

// Only the two states the server really reports: waiting in the queue, and being written.
const STEPS = ["Waiting to start", "Reading your class material and writing the questions"];

function Preparing({ status, count }: { status: string; count?: number }) {
  const step = status === "queued" ? 0 : 1;
  return (
    <Card className="p-5" aria-live="polite">
      <div className="flex items-center gap-3">
        <Spinner />
        <div>
          <h2 className="text-[17px] font-bold">Preparing your exam</h2>
          <p className="text-sm text-muted">
            {count ? `Writing about ${count} questions. ` : ""}This usually takes a minute or two. You can leave this page; we&apos;ll keep going.
          </p>
        </div>
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-sage">
        <div className="h-full w-1/3 rounded-full bg-moss motion-safe:animate-[slide_1.6s_ease-in-out_infinite]" />
      </div>
      <ol className="mt-4 grid gap-2">
        {STEPS.map((s, i) => (
          <li key={s} className={cn("flex items-center gap-2 text-[14px]", i <= step ? "font-semibold text-ink" : "text-muted")}>
            <span className={cn("size-2 rounded-full", i < step ? "bg-moss" : i === step ? "bg-lime ring-2 ring-moss/40" : "bg-line")} aria-hidden />
            {s}
          </li>
        ))}
      </ol>
      <style>{`@keyframes slide { 0% { transform: translateX(-100%) } 100% { transform: translateX(300%) } }`}</style>
    </Card>
  );
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
