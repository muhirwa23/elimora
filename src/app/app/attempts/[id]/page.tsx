"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Clock, Flag, LayoutGrid, RotateCcw, X } from "lucide-react";
import useSWR from "swr";
import { api, ApiError } from "@/lib/client/api";
import {
  clearPendingAnswers,
  confirmPendingAnswers,
  deviceId,
  isNetworkError,
  isOnline,
  keepPendingAnswers,
  lastSaveSeq,
  mergeAnswers,
  nextSaveSeq,
  readLocal,
  readPendingAnswers,
  removeLocal,
  sendJson,
  useOnline,
  writeLocal,
  type ServerSave,
} from "@/lib/client/offline";
import { HelpLevelBadge, HelpLevelBanner, isHelp, type HelpLevel } from "@/components/exams/HelpLevel";
import { canFullscreen, INTEGRITY_NOTICE, useIntegrityWatch, type IntegrityMode } from "@/components/exams/integrity-watch";
import { marksFor, TopicTag } from "@/components/exams/ExamReview";
import { MarkSchemeTable, type MarkSchemeData } from "@/components/exams/MarkScheme";
import { AUTO_HAND_IN_RETRY_MESSAGE, clockOffset, createHandInBackoff, isFreshFetch } from "@/components/exams/attempt-timing";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Modal, Segmented, Spinner } from "@/components/ui";
import {
  conceptBreakdown,
  countAnswered,
  formatClock,
  formatDuration,
  isAnswered,
  pct,
  QuestionCard,
  ScoreRing,
  unansweredNumbers,
  type AnswerValue,
  type QuestionResultLite,
  type ShownQuestion,
} from "@/components/study/QuestionCard";

interface Graded {
  results: (QuestionResultLite & { concept: string; pending?: boolean })[];
  score: number;
  maxScore: number;
  weakConcepts: { concept: string; correct: number; total: number }[];
  /** Handed in after the time ran out: only answers saved before the end were marked. */
  late?: boolean;
  /** Written answers waiting for the teacher to mark (no AI marking without a guardian's consent). */
  pendingCount?: number;
  helpLevel?: HelpLevel;
  /** Mock exam whose time isn't up yet: only the total is shown until feedbackAt. */
  feedbackHidden?: boolean;
  feedbackAt?: string | null;
}

interface Attempt {
  id: string;
  examId: string;
  spaceId: string;
  title: string;
  startedAt: string;
  submittedAt: string | null;
  deadline: string | null;
  answers: Record<string, AnswerValue>;
  results: Graded | null;
  score: number | null;
  maxScore: number | null;
  questions: ShownQuestion[];
  settings: { timeLimitMinutes: number | null };
  /** Server's clock when the page loaded, so the timer follows the server and not a wrong phone clock. */
  serverNow?: string;
  /** The time (and the 30 seconds after it) is over and the test isn't handed in yet. */
  timeUp?: boolean;
  helpLevel?: HelpLevel;
  /** What the exam notes while it is taken (leaving the page, copying, pasting); "off" notes nothing. */
  integrity?: IntegrityMode;
  /** The last autosave the server kept (which browser, its save number, when). */
  lastSave?: ServerSave;
}

/** The attempt as fetched, with the moment the response arrived (for the clock and to tell a cached copy from a fresh one). */
interface AttemptResponse {
  attempt: Attempt;
  receivedAt: number;
}

async function fetchAttempt(path: string): Promise<AttemptResponse> {
  const out = await api<{ attempt: Attempt }>(path);
  return { ...out, receivedAt: Date.now() };
}

export default function AttemptPage() {
  const { id } = useParams<{ id: string }>();
  // When the page opened. A test in progress is drawn only from a response fetched after this: a cached copy would
  // start the clock late and could autosave old answers over ones saved since.
  const [mountedAt] = useState(() => Date.now());
  const { data, error, mutate } = useSWR<AttemptResponse>(`/api/attempts/${id}`, fetchAttempt, {
    revalidateOnFocus: false,
    revalidateOnMount: true,
    dedupingInterval: 0,
    // While a submitted attempt is still being marked, check back.
    // A mock exam's feedback opens when its time is up: look again now and then.
    refreshInterval: (d) => (d?.attempt.submittedAt && !d.attempt.results ? 3000 : d?.attempt.results?.feedbackHidden ? 30000 : 0),
  });

  if (error) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <EmptyState title="We couldn't open this attempt" action={<Link href="/app" className="font-semibold text-moss underline">Go home</Link>}>
          {error.message}
        </EmptyState>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="grid min-h-[60vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  const a = data.attempt;
  if (!a.submittedAt) {
    if (!isFreshFetch(data.receivedAt, mountedAt)) {
      return (
        <div className="grid min-h-[60vh] place-items-center">
          <Spinner />
        </div>
      );
    }
    return <TakeExam key={a.id} attempt={a} receivedAt={data.receivedAt} onSubmitted={() => mutate()} />;
  }
  return <Results attempt={a} />;
}

/* ------------------------------------------------------------------ */
/* Taking the exam                                                     */
/* ------------------------------------------------------------------ */

type SaveState = "saved" | "saving" | "unsaved" | "error";

/** Questions marked "come back to this", kept on this device (per signed-in person). */
function flagKey(id: string) {
  return `attempt:${id}:flags`;
}

/** The body of an autosave: numbered when this browser can keep a save number, so an older save never wins. */
function saveBody(answers: Record<string, AnswerValue>, device: string | null, seq: number) {
  return device ? { answers, device, seq } : { answers };
}

function TakeExam({ attempt, receivedAt, onSubmitted }: { attempt: Attempt; receivedAt: number; onSubmitted: () => void }) {
  const questions = attempt.questions;
  const total = questions.length;
  const [idx, setIdx] = useState(() => {
    const first = questions.findIndex((q, i) => !isAnswered(q.type, attempt.answers?.[String(i)]));
    return first < 0 ? 0 : first;
  });
  // Follow the server's clock: a phone whose clock is wrong would otherwise end the test early or late. Measured from
  // when the response arrived, not when this drew.
  const [offset] = useState(() => clockOffset(attempt.serverNow, receivedAt));
  // This browser's id for saves, and the number of its last save of this attempt (here or on the server).
  const [device] = useState(() => deviceId());
  const seqRef = useRef(Math.max(lastSaveSeq(attempt.id), device && attempt.lastSave?.device === device ? (attempt.lastSave.seq ?? 0) : 0));
  // Answers chosen on this device that the server hasn't confirmed yet (a dropped connection, a closed tab) go on
  // top, unless the server has a newer save (from another device, or one that went through unconfirmed).
  const [kept] = useState(() => readPendingAnswers<AnswerValue>(attempt.id, { save: attempt.lastSave ?? null, device, clockOffset: offset }));
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() => mergeAnswers(attempt.answers, kept));
  const online = useOnline();
  const [flags, setFlags] = useState<number[]>(() => {
    const parsed = readLocal<unknown>(flagKey(attempt.id));
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : [];
  });
  const [save, setSave] = useState<SaveState>(() => (Object.keys(kept).length ? "unsaved" : "saved"));
  const [confirm, setConfirm] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  // The hand-in didn't reach the server (no connection): it goes again by itself once it can.
  const [handInWaiting, setHandInWaiting] = useState(false);
  const deadline = attempt.deadline ? new Date(attempt.deadline).getTime() - offset : null;
  const [now, setNow] = useState(() => Date.now());
  const [timeUp, setTimeUp] = useState(Boolean(attempt.timeUp));

  const answersRef = useRef(answers);
  const dirty = useRef(Object.keys(kept).length > 0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submittingRef = useRef(false);
  // One save at a time: two in flight could land in the wrong order (each one replaces all the answers).
  const inFlight = useRef<Promise<boolean> | null>(null);
  // Automatic hand-in after the time ends: failed tries wait 5, 10, 20, then 30 seconds before the next one.
  const [handInBackoff] = useState(() => createHandInBackoff());
  // The integrity watch: what this exam notes while it is open (the question on screen goes with a paste).
  const integrity: IntegrityMode = attempt.integrity ?? "off";
  const questionRef = useRef(idx + 1);
  useEffect(() => {
    questionRef.current = idx + 1;
  }, [idx]);
  const watch = useIntegrityWatch({ attemptId: attempt.id, mode: integrity, startedAt: attempt.startedAt, questionRef });
  const watchRef = useRef(watch);
  useEffect(() => {
    watchRef.current = watch;
  });

  async function flush(): Promise<void> {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    // A save is on its way: it goes again once it's back if answers changed meanwhile.
    if (inFlight.current) {
      await inFlight.current;
      return;
    }
    if (!dirty.current || submittingRef.current) return;
    if (!isOnline()) {
      // Kept on this device; the "online" listener saves them when the connection is back.
      setSave("error");
      return;
    }
    const run = saveOnce();
    inFlight.current = run;
    let ok = false;
    try {
      ok = await run;
    } finally {
      inFlight.current = null;
    }
    if (ok && dirty.current && !submittingRef.current) await flush();
  }

  /** Sends the answers as they are now. True when the server kept them (or already had newer ones). */
  async function saveOnce(): Promise<boolean> {
    dirty.current = false;
    setSave("saving");
    const sent = answersRef.current;
    const seq = nextSaveSeq(attempt.id, seqRef.current);
    seqRef.current = seq;
    try {
      const r = await sendJson<{ ok: boolean; submitted?: boolean; stale?: boolean }>(`/api/attempts/${attempt.id}`, saveBody(sent, device, seq), {
        method: "PATCH",
        retries: 1,
      });
      confirmPendingAnswers(attempt.id, sent);
      if (r.submitted) {
        submittingRef.current = true;
        location.reload();
        return false;
      }
      setSave(dirty.current ? "unsaved" : "saved");
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "time_up") {
        // The server stopped taking answers: hand in what it has.
        setTimeUp(true);
        setSave("saved");
        void submitRef.current(true);
        return false;
      }
      dirty.current = true;
      setSave("error");
      timer.current = setTimeout(() => void flush(), 5000);
      return false;
    }
  }

  function setAnswer(i: number, v: AnswerValue) {
    const next = { ...answersRef.current, [String(i)]: v };
    answersRef.current = next;
    setAnswers(next);
    dirty.current = true;
    setSave("unsaved");
    keepPendingAnswers(attempt.id, { [String(i)]: v }, { after: seqRef.current });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 2000);
  }

  function go(i: number) {
    void flush();
    setIdx(Math.max(0, Math.min(total - 1, i)));
    setNavOpen(false);
  }

  const submit = useCallback(
    async (auto = false) => {
      if (submittingRef.current) return;
      if (auto && !handInBackoff.ready()) return;
      submittingRef.current = true;
      if (timer.current) clearTimeout(timer.current);
      setSubmitting(true);
      setSubmitError("");
      setConfirm(false);
      try {
        if (!isOnline()) throw new TypeError("offline");
        // The last noted events go first; the hand-in doesn't wait long for them.
        await Promise.race([watchRef.current.flush(), new Promise((r) => setTimeout(r, 3000))]);
        await sendJson(`/api/attempts/${attempt.id}/submit`, { answers: answersRef.current }, { retries: 2, timeoutMs: 90_000 });
        removeLocal(flagKey(attempt.id));
        clearPendingAnswers(attempt.id);
        setHandInWaiting(false);
        watchRef.current.leaveFullscreen();
        onSubmitted();
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        if (/already submitted/i.test(msg)) {
          clearPendingAnswers(attempt.id);
          onSubmitted();
          return;
        }
        submittingRef.current = false;
        setSubmitting(false);
        if (isNetworkError(e)) {
          // No connection: keep the answers on this device and hand in by itself when the connection is back.
          handInBackoff.failed();
          setHandInWaiting(true);
          return;
        }
        if (auto) {
          handInBackoff.failed();
          setSubmitError(AUTO_HAND_IN_RETRY_MESSAGE);
        } else {
          setSubmitError(msg || "We couldn't hand in your exam. Check your connection and try again.");
        }
      }
    },
    [attempt.id, onSubmitted, handInBackoff],
  );

  // Clock tick; hands the exam in by itself when the time runs out.
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  }, [submit]);
  useEffect(() => {
    if (!deadline) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= deadline && !submittingRef.current) {
        setTimeUp(true);
        void submitRef.current(true);
      }
    };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [deadline]);

  // A hand-in that couldn't reach the server goes again: at once when the connection is back, and every so often.
  useEffect(() => {
    if (!handInWaiting) return;
    const tryNow = () => {
      if (isOnline() && !submittingRef.current) void submitRef.current(false);
    };
    const h = setInterval(() => {
      if (isOnline() && handInBackoff.ready() && !submittingRef.current) void submitRef.current(true);
    }, 1000);
    window.addEventListener("online", tryNow);
    return () => {
      clearInterval(h);
      window.removeEventListener("online", tryNow);
    };
  }, [handInWaiting, handInBackoff]);

  // Answers kept on this device while offline are saved as soon as the connection is back.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => {
    const onOnline = () => {
      if (dirty.current) void flushRef.current();
    };
    window.addEventListener("online", onOnline);
    // Answers kept from an earlier visit go to the server now.
    if (dirty.current) void flushRef.current();
    return () => window.removeEventListener("online", onOnline);
  }, []);

  // Opened after the time ran out (closed the app, came back later): hand in what was saved, straight away.
  useEffect(() => {
    if (attempt.timeUp && !submittingRef.current) void submitRef.current(true);
  }, [attempt.timeUp]);

  // Save on leaving the tab or page.
  useEffect(() => {
    const persist = () => {
      if (!dirty.current || submittingRef.current) return;
      dirty.current = false;
      const seq = nextSaveSeq(attempt.id, seqRef.current);
      seqRef.current = seq;
      void fetch(`/api/attempts/${attempt.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(saveBody(answersRef.current, device, seq)),
        keepalive: true,
        credentials: "same-origin",
      }).catch(() => {
        dirty.current = true;
      });
    };
    const onVis = () => document.visibilityState === "hidden" && persist();
    const onBeforeUnload = () => persist();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("beforeunload", onBeforeUnload);
      persist();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [attempt.id, device]);

  useEffect(() => {
    if (flags.length) writeLocal(flagKey(attempt.id), flags);
    else removeLocal(flagKey(attempt.id));
  }, [flags, attempt.id]);

  const remaining = deadline ? deadline - now : null;
  const answeredCount = countAnswered(questions, answers);
  const missing = unansweredNumbers(questions, answers);
  const q = questions[idx];
  const flagged = flags.includes(idx);
  const toggleFlag = () => setFlags((f) => (f.includes(idx) ? f.filter((x) => x !== idx) : [...f, idx].sort((x, y) => x - y)));
  const warn = remaining !== null && remaining <= 5 * 60000;
  const urgent = remaining !== null && remaining <= 60000;

  if (!q) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <EmptyState title="This exam has no questions">Ask your lecturer to check it.</EmptyState>
      </div>
    );
  }

  const navigator = (
    <div>
      <div className="mb-2 flex items-center justify-between text-[12px] font-semibold text-muted">
        <span>
          {answeredCount} of {total} answered
        </span>
        {flags.length > 0 && <span>{flags.length} flagged</span>}
      </div>
      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8 lg:grid-cols-5">
        {questions.map((qq, i) => {
          const done = isAnswered(qq.type, answers[String(i)]);
          const fl = flags.includes(i);
          return (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-current={i === idx ? "step" : undefined}
              aria-label={`Question ${i + 1}${done ? ", answered" : ", not answered"}${fl ? ", flagged" : ""}`}
              className={cn(
                "relative grid h-10 place-items-center rounded-lg border text-[13px] font-bold tabular-nums transition",
                done ? "border-ink bg-ink text-lime" : "border-line bg-paper text-ink-3 hover:border-ink/30",
                i === idx && "ring-2 ring-moss ring-offset-2 ring-offset-paper",
              )}
            >
              {i + 1}
              {fl && <span className="absolute -right-1 -top-1 size-3 rounded-full border-2 border-paper bg-amber" aria-hidden />}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1">
          <span className="size-2.5 rounded-sm bg-ink" /> Answered
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2.5 rounded-sm border border-line bg-paper" /> Not yet
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2.5 rounded-full bg-amber" /> Flagged
        </span>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-cream">
      {/* Top bar */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-paper px-3 sm:px-5">
        <Link
          href={`/app/exams/${attempt.examId}`}
          onClick={() => void flush()}
          className="rounded-lg p-2 text-muted hover:bg-sage hover:text-ink"
          aria-label="Leave the exam for now (your answers are saved)"
        >
          <X className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold sm:text-[15px]">{attempt.title}</div>
          <div className="text-[11px] text-muted" aria-live="polite">
            {!online && save !== "saved"
              ? "Offline. Answers saved on this device"
              : save === "saving"
                ? "Saving…"
                : save === "error"
                  ? "Not saved yet. Retrying…"
                  : save === "unsaved"
                    ? "Changes not saved yet"
                    : "All answers saved"}
          </div>
        </div>
        {remaining !== null && (
          <div
            role="timer"
            aria-label={`Time left ${formatClock(remaining)}`}
            className={cn(
              "flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-display text-[15px] font-extrabold tabular-nums",
              urgent ? "bg-coral text-paper" : warn ? "bg-amber/30 text-[#7a4a1d]" : "bg-sage text-ink",
            )}
          >
            <Clock className="size-4" aria-hidden />
            {formatClock(remaining)}
          </div>
        )}
        <span className="sr-only" aria-live="assertive">
          {urgent ? "One minute left." : warn ? "Five minutes left." : ""}
        </span>
        <Button variant="soft" size="sm" className="lg:hidden" onClick={() => setNavOpen((v) => !v)} aria-expanded={navOpen} icon={<LayoutGrid className="size-4" />}>
          {answeredCount}/{total}
        </Button>
        <Button size="sm" className="hidden sm:inline-flex" onClick={() => setConfirm(true)} disabled={submitting}>
          Hand in
        </Button>
      </header>

      {isHelp(attempt.helpLevel) && <HelpLevelBanner level={attempt.helpLevel} />}
      {integrity !== "off" && (
        <div className="shrink-0 border-b border-line bg-paper px-4 py-1.5 text-center text-[12px] text-muted" data-testid="integrity-notice">
          {INTEGRITY_NOTICE[integrity]}
          {integrity === "strict" && !canFullscreen() ? " Full screen isn't available on this device." : ""}
        </div>
      )}
      {watch.note && (
        <div role="status" className="pointer-events-none fixed inset-x-0 top-16 z-50 mx-auto w-fit rounded-full bg-ink px-4 py-2 text-[13px] font-semibold text-paper shadow-lg" data-testid="integrity-note">
          {watch.note}
        </div>
      )}
      {watch.needFullscreen && !submitting && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/70 p-4" role="dialog" aria-modal="true" aria-labelledby="fullscreen-title" data-testid="fullscreen-ask">
          <div className="max-w-sm rounded-[var(--radius-card)] bg-paper p-6 text-center shadow-xl">
            <h2 id="fullscreen-title" className="text-[18px] font-bold">This exam runs in full screen</h2>
            <p className="mt-2 text-[14px] text-muted">Your lecturer set this exam to full screen. Leaving it is noted. Your answers are saved.</p>
            <Button className="mt-4 w-full" size="lg" onClick={() => void watch.enterFullscreen()}>Go full screen</Button>
          </div>
        </div>
      )}
      {timeUp && !handInWaiting && (
        <div role="alert" className="shrink-0 border-b border-coral/30 bg-coral/10 px-4 py-2 text-center text-[13px] font-semibold text-coral">
          Time is up. We&apos;re handing in the answers you saved before the end.
        </div>
      )}
      {handInWaiting && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 border-b border-moss/30 bg-sage px-4 py-2 text-center text-[13px] text-ink-2" data-testid="hand-in-waiting">
          <span>
            <strong className="font-semibold">Not handed in yet: {online ? "we can't reach Algojua" : "you're offline"}.</strong> Your answers are saved on this device. We&apos;ll
            hand in by itself when the connection is back. Keep this page open.
            {timeUp ? " The answers that reached us before the time ended are the ones that count." : ""}
          </span>
          <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => void submit(false)} loading={submitting} disabled={!online}>
            Try now
          </Button>
        </div>
      )}

      {navOpen && (
        <div className="shrink-0 border-b border-line bg-paper px-4 py-3 shadow-[var(--shadow-soft)] lg:hidden">
          {navigator}
          <Button className="mt-3 w-full sm:hidden" onClick={() => setConfirm(true)} disabled={submitting}>
            Hand in exam
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <main className="scroll-thin min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-2xl flex-col gap-4 px-3 py-5 sm:px-5 sm:py-8">
            <QuestionCard
              key={idx}
              question={q}
              index={idx}
              total={total}
              value={answers[String(idx)]}
              onChange={(v) => setAnswer(idx, v)}
              disabled={submitting}
              headerExtra={
                <button
                  type="button"
                  onClick={toggleFlag}
                  aria-pressed={flagged}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold transition",
                    flagged ? "bg-amber/30 text-[#7a4a1d]" : "text-muted hover:bg-sage hover:text-ink",
                  )}
                >
                  <Flag className="size-3.5" aria-hidden />
                  {flagged ? "Flagged" : "Flag for review"}
                </button>
              }
            />
            <ErrorNote>{submitError}</ErrorNote>
          </div>
        </main>
        <aside className="scroll-thin hidden w-72 shrink-0 overflow-y-auto border-l border-line bg-paper p-5 lg:block">
          <h2 className="mb-3 text-[14px] font-bold">Questions</h2>
          {navigator}
          <Button className="mt-5 w-full" onClick={() => setConfirm(true)} disabled={submitting}>
            Hand in exam
          </Button>
        </aside>
      </div>

      {/* Bottom bar */}
      <footer className="flex shrink-0 items-center gap-2 border-t border-line bg-paper px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-5">
        <Button variant="outline" size="lg" onClick={() => go(idx - 1)} disabled={idx === 0} icon={<ArrowLeft className="size-4" />} aria-label="Previous question">
          <span className="hidden sm:inline">Previous</span>
        </Button>
        <div className="flex-1 text-center text-[13px] font-semibold text-muted">
          {idx + 1} / {total}
        </div>
        {idx < total - 1 ? (
          <Button size="lg" onClick={() => go(idx + 1)}>
            Next <ArrowRight className="size-4" />
          </Button>
        ) : (
          <Button size="lg" variant="lime" onClick={() => setConfirm(true)} disabled={submitting}>
            Hand in
          </Button>
        )}
      </footer>

      <Modal open={confirm} onClose={() => setConfirm(false)} title="Hand in your exam?">
        <div className="grid gap-3 text-sm">
          <p>
            You&apos;ve answered <strong>{answeredCount}</strong> of {total} questions.
          </p>
          {missing.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-amber/20 px-3 py-2.5 text-[#7a4a1d]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div>
                {missing.length === 1 ? "1 question has" : `${missing.length} questions have`} no answer:{" "}
                <span className="font-semibold">{missing.length > 12 ? `${missing.slice(0, 12).join(", ")}…` : missing.join(", ")}</span>. Unanswered questions get no marks.
              </div>
            </div>
          )}
          {flags.length > 0 && (
            <p className="text-muted">
              You flagged {flags.length === 1 ? "question" : "questions"} {flags.map((f) => f + 1).join(", ")} to look at again.
            </p>
          )}
          <p className="text-muted">Once you hand it in you can&apos;t change your answers.</p>
          <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep working
            </Button>
            <Button onClick={() => void submit(false)} loading={submitting}>
              Hand in now
            </Button>
          </div>
        </div>
      </Modal>

      {submitting && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-paper/85 backdrop-blur-sm" role="status" aria-live="polite">
          <div className="flex flex-col items-center gap-3 text-center">
            <Spinner className="size-7" />
            <div className="font-display text-[18px] font-bold">{timeUp ? "Time is up. Handing in…" : "Marking your answers…"}</div>
            <p className="max-w-xs text-sm text-muted">Written answers take a little longer. Please keep this page open.</p>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

function Results({ attempt }: { attempt: Attempt }) {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | "wrong">("all");
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  const g = attempt.results;
  // Handed in: nothing is waiting on this device any more.
  useEffect(() => clearPendingAnswers(attempt.id), [attempt.id]);

  if (!g) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-4 py-16 text-center">
        <Spinner className="size-7" />
        <h1 className="text-[20px] font-bold">We&apos;re still marking this exam</h1>
        <p className="text-sm text-muted">Written answers can take a minute. This page updates by itself.</p>
        <Link href={`/app/exams/${attempt.examId}`} className="mt-2 text-sm font-semibold text-moss underline">
          Back to the exam
        </Link>
      </div>
    );
  }

  const percent = pct(g.score, g.maxScore) ?? 0;
  const taken = new Date(attempt.submittedAt!).getTime() - new Date(attempt.startedAt).getTime();
  const right = g.results.filter((r) => r.correct).length;
  const pending = g.pendingCount ?? g.results.filter((r) => r.pending).length;
  const concepts = conceptBreakdown(g.results);
  const weak = new Set(g.weakConcepts.map((w) => w.concept));

  async function again() {
    setRetrying(true);
    setError("");
    try {
      const { attemptId } = await api<{ attemptId: string }>(`/api/exams/${attempt.examId}/start`, { method: "POST" });
      router.push(`/app/attempts/${attemptId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start a new attempt.");
      setRetrying(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-9">
      <Link href={`/app/exams/${attempt.examId}`} className="inline-flex items-center gap-1.5 self-start rounded-lg py-1 text-[13px] font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Back to the exam
      </Link>

      <Card className="flex flex-col items-center gap-5 p-6 sm:flex-row sm:items-center sm:gap-8">
        <ScoreRing percent={percent} label={`${round1(g.score)} of ${round1(g.maxScore)} marks`} size={148} />
        <div className="flex-1 text-center sm:text-left">
          <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">Your result</p>
          <h1 className="mt-1 text-[24px] font-extrabold leading-tight">{attempt.title}</h1>
          <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
            {!g.feedbackHidden && (
              <Badge tone="sage">
                <Check className="size-3" /> {right} of {g.results.length} fully right
              </Badge>
            )}
            <Badge tone="sage">
              <Clock className="size-3" /> {formatDuration(taken)}
            </Badge>
            <Badge tone="sage">{new Date(attempt.submittedAt!).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</Badge>
            {g.late && (
              <Badge tone="coral">
                <Clock className="size-3" /> Handed in when time ran out
              </Badge>
            )}
            {isHelp(g.helpLevel) && <HelpLevelBadge level={g.helpLevel} />}
          </div>
          {g.feedbackHidden && (
            <p className="mt-3 rounded-xl bg-sage px-3 py-2 text-[13px] text-ink-3">
              Mock exam: the answers and feedback open when your time is up
              {g.feedbackAt ? `, at ${new Date(g.feedbackAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : ""}. This page updates by itself.
            </p>
          )}
          {g.late && <p className="mt-3 text-[13px] text-muted">Time ran out before you handed in, so only the answers saved before the end were marked.</p>}
          {pending > 0 && (
            <p className="mt-3 rounded-xl bg-amber/20 px-3 py-2 text-[13px] text-[#7a4a1d]">
              {pending === 1 ? "1 written answer is" : `${pending} written answers are`} waiting for your teacher to mark. They count as 0 for now, so your score can go up.
            </p>
          )}
          {/* A mock can be taken again only once this attempt's answers have opened. */}
          {!g.feedbackHidden && (
            <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
              <Button variant="outline" icon={<RotateCcw className="size-4" />} onClick={again} loading={retrying}>
                Try again
              </Button>
            </div>
          )}
          <div className="mt-2">
            <ErrorNote>{error}</ErrorNote>
          </div>
        </div>
      </Card>

      {concepts.length > 0 && (
        <section aria-labelledby="concepts-heading">
          <h2 id="concepts-heading" className="text-[16px] font-bold">
            By topic
          </h2>
          <p className="mb-3 text-[13px] text-muted">{weak.size ? "Topics marked “Practise” need the most work." : "Strong across every topic."}</p>
          <Card className="grid gap-3 p-4">
            {concepts.map((c) => (
              <div key={c.concept} className="grid gap-1">
                <div className="flex items-center gap-2 text-[14px]">
                  <span className="min-w-0 flex-1 truncate font-semibold" title={c.concept}>
                    {c.concept}
                  </span>
                  {weak.has(c.concept) && <Badge tone={c.ratio < 0.4 ? "coral" : "amber"}>Practise</Badge>}
                  <span className="w-20 text-right text-[13px] tabular-nums text-muted">
                    {round1(c.score)}/{round1(c.max)} · {Math.round(c.ratio * 100)}%
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-sage">
                  <div
                    className={cn("h-full rounded-full", c.ratio < 0.4 ? "bg-coral" : c.ratio < 0.7 ? "bg-amber" : "bg-moss")}
                    style={{ width: `${Math.max(3, Math.round(c.ratio * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </Card>
        </section>
      )}

      {!g.feedbackHidden && (
      <section aria-labelledby="review-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="review-heading" className="text-[16px] font-bold">
            Question by question
          </h2>
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "wrong", label: "To fix" },
            ]}
          />
        </div>
        {attempt.questions.map((q, i) =>
          filter === "wrong" && (g.results[i]?.correct || g.results[i]?.pending) ? null : (
            <QuestionCard
              key={i}
              question={q}
              index={i}
              total={attempt.questions.length}
              value={attempt.answers?.[String(i)]}
              result={g.results[i] ?? null}
              headerExtra={<QuestionTags topic={(q as { topic?: string }).topic} marks={g.results[i] || q.type === "free" ? undefined : marksFor(q)} />}
            />
          ),
        )}
        {filter === "wrong" && g.results.every((r) => r.correct || r.pending) && <p className="text-sm text-muted">Nothing to fix. Every answer was right.</p>}
      </section>
      )}

      {!g.feedbackHidden && <MarkSchemeSection examId={attempt.examId} />}
    </div>
  );
}

/** The topic tag and, when there is no mark shown yet, the marks a question is worth. */
function QuestionTags({ topic, marks }: { topic?: string; marks?: number }) {
  if (!topic && !marks) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <TopicTag topic={topic} />
      {marks ? <span>{marks === 1 ? "1 mark" : `${marks} marks`}</span> : null}
    </span>
  );
}

/** The exam's mark scheme under the result, opened on request (the server only gives it after hand-in). */
function MarkSchemeSection({ examId }: { examId: string }) {
  const [open, setOpen] = useState(false);
  const { data, error } = useSWR<MarkSchemeData>(open ? `/api/exams/${examId}/mark-scheme` : null, (p: string) => api<MarkSchemeData>(p));
  return (
    <section aria-labelledby="scheme-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="scheme-heading" className="text-[16px] font-bold">
          Mark scheme
        </h2>
        <Button variant="soft" className="min-h-11" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Hide the mark scheme" : "Show the mark scheme"}
        </Button>
      </div>
      {open &&
        (error ? (
          <ErrorNote>{error.message}</ErrorNote>
        ) : !data ? (
          <div className="grid min-h-24 place-items-center">
            <Spinner />
          </div>
        ) : (
          <MarkSchemeTable data={data} />
        ))}
    </section>
  );
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
