"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCcw, SearchCheck, Sparkles } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { clearDraft, isNetworkError, readDraft, saveDraft, sendJson, shortHash, useDraftAutosave } from "@/lib/client/offline";
import { RetryNote } from "@/components/offline/RetryNote";
import { WhenBackOnline } from "@/components/offline/WhenBackOnline";
import { Button, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";
import { countAnswered, QuestionCard, ScoreRing, type AnswerValue, type QuestionResultLite, type ShownQuestion } from "@/components/study/QuestionCard";
import { FixMistakeCard } from "@/components/adaptive/FixMistakeCard";

interface Item {
  ref: string;
  concept: string;
  why: "due" | "mistake" | "weak" | "more";
  question: ShownQuestion;
}
interface Graded {
  results: (QuestionResultLite & { concept: string })[];
  score: number;
  maxScore: number;
  weakConcepts: { concept: string; correct: number; total: number }[];
  review: { explanation?: string; answer?: unknown; modelAnswer?: string }[];
}

const WHY: Record<Item["why"], string> = {
  mistake: "You got this idea wrong last time",
  due: "Due for review",
  weak: "Still getting there",
  more: "More practice",
};

/** Only a link inside the app (a lesson or document) may follow a warm-up. */
function safeThen(v: string | null): string | null {
  if (!v || !v.startsWith("/app/") || v.startsWith("//") || /[\\\s]/.test(v)) return null;
  return v;
}

function listOf(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** Practice built from the class's own quiz questions, picked for what this student is due or weak on. */
export default function PracticePage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  // A "next step" can ask for particular ideas, how hard, how many, and where to go afterwards (after a warm-up).
  const modeParam = search.get("mode") ?? "";
  const conceptParam = search.get("concept") ?? "";
  const urlMode: "questions" | "fix-mistake" = modeParam === "fix-mistake" ? "fix-mistake" : "questions";
  const [modeOverride, setModeOverride] = useState<{ param: string; value: "questions" | "fix-mistake" } | null>(null);
  const mode = modeOverride && modeOverride.param === modeParam ? modeOverride.value : urlMode;
  const setMode = (value: "questions" | "fix-mistake") => setModeOverride({ param: modeParam, value });
  const concepts = search.get("concepts") ?? "";
  const target = search.get("target") ?? "";
  const levelParam = search.get("level") ?? "";
  const n = search.get("n") ?? "";
  const targetNum = Number(target);
  const pace =
    levelParam === "easy" || (Number.isFinite(targetNum) && targetNum >= 0.82)
      ? { label: "Building confidence", note: "Pitched gently so you can rebuild momentum." }
      : levelParam === "hard" || (Number.isFinite(targetNum) && targetNum > 0 && targetNum <= 0.65)
        ? { label: "Stretch", note: "Pitched harder to stretch what you already know." }
        : levelParam === "medium" || (Number.isFinite(targetNum) && targetNum > 0)
          ? { label: "At your level", note: "Pitched right where you're challenged without getting stuck." }
          : null;
  const thenHref = safeThen(search.get("then"));
  const thenLabel = (search.get("thenLabel") ?? "").slice(0, 80);
  const [round, setRound] = useState(0);
  const query = new URLSearchParams({ r: String(round), ...(concepts ? { concepts } : {}), ...(target ? { target } : {}), ...(n ? { n } : {}) });
  const { data, error, isLoading } = useApi<{ items: Item[] }>(
    mode === "fix-mistake" ? null : `/api/spaces/${id}/practice?${query}`,
  );
  // One id per round, so a resend after a dropped connection isn't counted twice.
  const sent = useRef<{ round: number; id: string } | null>(null);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [graded, setGraded] = useState<Graded | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [offlineProblem, setOfflineProblem] = useState(false);
  // Answers in progress are kept on this device (per set of questions), so a reload or lost connection keeps them.
  const draftKey = data?.items.length ? `practice:${id}:${shortHash(data.items.map((it) => it.ref).join("|"))}` : null;
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  if (draftKey && restoredFor !== draftKey) {
    setRestoredFor(draftKey);
    const kept = readDraft<Record<string, AnswerValue>>(draftKey);
    if (kept && !graded) setAnswers(kept);
  }
  useDraftAutosave(draftKey, answers, draftKey !== null && restoredFor === draftKey && !graded && Object.keys(answers).length > 0);

  const back = (
    <Link href={`/app/spaces/${id}`} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink">
      <ArrowLeft className="size-4" /> Back to the class
    </Link>
  );
  const modeTabs = (
    <div role="tablist" aria-label="Practice mode" className="inline-flex w-fit items-center rounded-xl border border-line bg-sage/30 p-1">
      <button
        type="button"
        role="tab"
        aria-selected={mode === "questions"}
        onClick={() => setMode("questions")}
        className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${mode === "questions" ? "bg-ink text-paper" : "text-ink-2 hover:text-ink"}`}
      >
        Practice questions
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "fix-mistake"}
        onClick={() => setMode("fix-mistake")}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${mode === "fix-mistake" ? "bg-ink text-paper" : "text-ink-2 hover:text-ink"}`}
      >
        <SearchCheck className="size-3.5" aria-hidden /> Fix the tutor&apos;s mistake
      </button>
    </div>
  );
  if (mode === "fix-mistake") {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        {back}
        <header className="flex flex-col gap-3">
          <h1 className="text-[26px] font-extrabold sm:text-[30px]">Fix the tutor&apos;s mistake</h1>
          {modeTabs}
        </header>
        <FixMistakeCard spaceId={id} concept={conceptParam || undefined} autoStart onSwitchToPractice={() => setMode("questions")} />
      </div>
    );
  }
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (isLoading || !data) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  const items = data.items;
  if (!items.length) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {back}
        {modeTabs}
        <EmptyState icon={<Sparkles className="size-5" />} title="No practice questions yet">
          Practice is built from this class&apos;s quizzes. Open a document and make a quiz first, or switch to Fix the tutor&apos;s mistake above.
        </EmptyState>
      </div>
    );
  }

  const submit = async () => {
    // One id per round, made when first sent, so a resend after a dropped connection isn't counted twice. Kept on
    // the device too, so a resend after a reload uses the same id.
    const idKey = draftKey ? `${draftKey}:id` : null;
    const keptId = idKey ? readDraft<string>(idKey) : null;
    if (!sent.current || sent.current.round !== round)
      sent.current = { round, id: keptId ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` };
    const clientId = sent.current.id;
    if (idKey) saveDraft(idKey, clientId);
    setBusy(true);
    setProblem(null);
    setOfflineProblem(false);
    try {
      const out = await sendJson<Graded>(
        `/api/spaces/${id}/practice`,
        { clientId, items: items.map((it, i) => ({ ref: it.ref, answer: answers[String(i)] ?? null })) },
        { retries: 2, timeoutMs: 90_000 },
      );
      if (draftKey) {
        clearDraft(draftKey);
        clearDraft(`${draftKey}:id`);
      }
      setGraded(out);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      if (isNetworkError(e)) {
        setOfflineProblem(true);
        setProblem("We couldn't reach Algojua to mark your answers. They're saved on this device. We'll try again when you're back online.");
      } else {
        setProblem(e instanceof Error ? e.message : "Marking failed. Try again.");
      }
    } finally {
      setBusy(false);
    }
  };
  const again = () => {
    setAnswers({});
    setGraded(null);
    setRound((r) => r + 1);
  };
  const answered = countAnswered(items.map((i) => i.question), answers);
  const ideas = [...new Set(items.map((i) => i.concept))];
  const focused = Boolean(concepts);
  const percent = graded && graded.maxScore ? Math.round((graded.score / graded.maxScore) * 100) : 0;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      {back}
      <header className="flex flex-col gap-3">
        {modeTabs}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[26px] font-extrabold sm:text-[30px]">{focused ? `Practice: ${listOf(ideas.slice(0, 3))}` : "Practise what's due"}</h1>
          {pace && (
            <span
              className="inline-flex items-center rounded-full border border-moss/25 bg-sage/60 px-2.5 py-0.5 text-[12px] font-semibold text-moss"
              data-testid="practice-difficulty"
            >
              {pace.label}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-muted">
          {pace
            ? `${items.length} ${items.length === 1 ? "question" : "questions"} from your class quizzes. ${pace.note}`
            : focused
              ? `${items.length} ${items.length === 1 ? "question" : "questions"} from your class quizzes, picked to suit where you are now.`
              : "Questions from your class quizzes, picked for the ideas you're due to review or got wrong last time."}
        </p>
      </header>
      {problem &&
        (offlineProblem ? (
          <RetryNote offline onRetry={() => void submit()} busy={busy} retryLabel="Try again">
            {problem}
            {/* Marking that failed for want of a connection goes again when it's back (same id, counted once). */}
            {!busy && <WhenBackOnline run={() => void submit()} />}
          </RetryNote>
        ) : (
          <ErrorNote>{problem}</ErrorNote>
        ))}
      {graded && (
        <Card className="flex flex-wrap items-center gap-5 p-5" data-testid="practice-result">
          <ScoreRing percent={percent} label="score" size={104} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <p className="text-[16px] font-bold">
              {graded.weakConcepts.length ? "Saved. These ideas come back sooner:" : "Saved. Nice work. These come back later, so they stick."}
            </p>
            {graded.weakConcepts.slice(0, 4).map((w) => (
              <p key={w.concept} className="text-[13.5px] text-muted">
                {w.concept}: {w.correct} of {w.total} right
              </p>
            ))}
            <div className="mt-1 flex flex-wrap gap-2">
              {thenHref ? (
                <Link href={thenHref} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-lime px-4 text-sm font-semibold text-ink hover:bg-lime-2" data-testid="practice-then">
                  {thenLabel ? `Continue to ${thenLabel}` : "Continue"} <ArrowRight className="size-4" />
                </Link>
              ) : (
                <Link href={`/app/spaces/${id}`} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-lime px-4 text-sm font-semibold text-ink hover:bg-lime-2" data-testid="practice-next">
                  See my next step <ArrowRight className="size-4" />
                </Link>
              )}
              <Button variant="outline" onClick={again} icon={<RotateCcw className="size-4" />}>
                Practise again
              </Button>
              <Link href="/app/memory" className="inline-flex h-10 items-center rounded-xl px-4 text-sm font-semibold hover:bg-sage">
                See what I remember
              </Link>
            </div>
          </div>
        </Card>
      )}
      <div className="flex flex-col gap-4">
        {items.map((it, i) => {
          const r = graded?.review[i];
          const shown: ShownQuestion = r
            ? { ...it.question, explanation: r.explanation, modelAnswer: r.modelAnswer, ...(Array.isArray(r.answer) ? { answers: r.answer as number[] } : r.answer !== undefined ? { answer: r.answer as never } : {}) }
            : it.question;
          return (
            <div key={it.ref} data-testid="practice-item" data-why={it.why}>
              <p className="mb-1.5 text-[12px] font-semibold text-moss">
                {it.concept} · {WHY[it.why]}
              </p>
              <QuestionCard
                question={shown}
                index={i}
                total={items.length}
                value={answers[String(i)]}
                onChange={graded ? undefined : (v) => setAnswers((a) => ({ ...a, [String(i)]: v }))}
                result={graded?.results[i] ?? null}
              />
            </div>
          );
        })}
      </div>
      {!graded && (
        <div className="sticky bottom-3 flex items-center justify-between gap-3 rounded-2xl border border-line bg-paper/95 p-3 shadow-sm backdrop-blur">
          <span className="text-[13px] text-muted">
            {answered} of {items.length} answered
          </span>
          <Button variant="primary" loading={busy} onClick={submit} disabled={!answered}>
            Check my answers
          </Button>
        </div>
      )}
    </div>
  );
}
