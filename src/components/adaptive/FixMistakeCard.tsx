"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowRight, Brain, CheckCircle2, Clock, RefreshCw, SearchCheck, Sparkles, XCircle } from "lucide-react";
import { api } from "@/lib/client/api";
import { Button, Card, cn, ErrorNote, Spinner } from "@/components/ui";

interface WorkedStep {
  index: number;
  title: string;
  work: string;
}

interface PublicMistakeExercise {
  id: string;
  conceptKey: string;
  conceptName: string;
  difficulty: "easy" | "medium" | "hard";
  problem: string;
  steps: WorkedStep[];
}

interface GradeResponse {
  grade: {
    passed: boolean;
    verdict: "pass" | "almost" | "try_again";
    stepCorrect: boolean;
    explanationScore: number;
    feedback: string;
    errorStepIndex: number;
    wrongStep: WorkedStep;
    contrastingCorrectStep: string;
    expectedReasoning: string;
    fsrsRatingName: string;
    eloScore: number;
  };
  memory: {
    conceptKey: string;
    conceptName: string;
    mastery: number | null;
    fsrs: {
      dueAt: string;
      nextReviewLabel: string;
      stabilityDays: number | null;
      refresh: { status: string; label: string; retrievability: number | null };
    } | null;
  };
}

const MIN_LEN = 12;

export function FixMistakeCard({
  spaceId,
  concept,
  autoStart = true,
  onSwitchToPractice,
}: {
  spaceId: string;
  concept?: string;
  autoStart?: boolean;
  onSwitchToPractice?: () => void;
}) {
  const [exercise, setExercise] = useState<PublicMistakeExercise | null>(null);
  const [loading, setLoading] = useState(autoStart);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const [explanation, setExplanation] = useState("");
  const [correctedWork, setCorrectedWork] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<GradeResponse | null>(null);
  const clientIdRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);

  const loadExercise = useCallback(async (ignoreConcept = false) => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setLoadError(null);
    setSubmitError(null);
    setResult(null);
    setSelectedStep(null);
    setExplanation("");
    setCorrectedWork("");
    clientIdRef.current = null;
    try {
      const targetConcept = ignoreConcept ? undefined : concept;
      const res = await api<{ exercise: PublicMistakeExercise }>(`/api/spaces/${spaceId}/mistake-fix`, {
        body: targetConcept ? { concept: targetConcept } : {},
      });
      if (reqId !== requestIdRef.current) return;
      setExercise(res.exercise);
    } catch (e) {
      if (reqId !== requestIdRef.current) return;
      setLoadError(e instanceof Error ? e.message : "Could not load a mistake-spotting exercise.");
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [spaceId, concept]);

  useEffect(() => {
    if (!autoStart) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void loadExercise();
    });
    return () => {
      cancelled = true;
    };
  }, [autoStart, loadExercise]);

  const trimmedExplanation = explanation.trim();
  const canSubmit = selectedStep !== null && trimmedExplanation.length >= MIN_LEN && !submitting;

  const submit = async () => {
    if (!exercise || selectedStep === null || trimmedExplanation.length < MIN_LEN) return;
    if (!clientIdRef.current) {
      clientIdRef.current =
        globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api<GradeResponse>(`/api/spaces/${spaceId}/mistake-fix/grade`, {
        body: {
          exerciseId: exercise.id,
          selectedStepIndex: selectedStep,
          explanation: trimmedExplanation,
          ...(correctedWork.trim() ? { correctedWork: correctedWork.trim() } : {}),
          clientId: clientIdRef.current,
        },
      });
      setResult(res);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "Grading failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <Card className="p-6">
        <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
          <Spinner />
          <p className="text-[14px] font-semibold text-ink">Building a worked example from your recent mistake...</p>
          <p className="text-[12.5px] text-muted">The tutor is planting one deliberate slip for you to catch and explain.</p>
        </div>
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-moss">
            <SearchCheck className="size-4" aria-hidden /> Fix the tutor&apos;s mistake
          </div>
          <ErrorNote>{loadError}</ErrorNote>
          <div className="flex flex-wrap gap-2">
            {onSwitchToPractice && (
              <Button variant="primary" onClick={onSwitchToPractice}>
                Try practice questions first
              </Button>
            )}
            <Button variant="outline" onClick={() => void loadExercise()} icon={<RefreshCw className="size-4" />}>
              Try again
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  if (!exercise) {
    return (
      <Card className="p-6">
        <div className="flex flex-col items-start gap-3">
          <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-moss">
            <SearchCheck className="size-4" aria-hidden /> Fix the tutor&apos;s mistake
          </div>
          <p className="text-[14px] text-ink-2">Spot a deliberate slip in a worked solution and explain why it breaks the method.</p>
          <Button variant="primary" onClick={() => void loadExercise()} icon={<Sparkles className="size-4" />}>
            Start mistake-spotting
          </Button>
        </div>
      </Card>
    );
  }

  const g = result?.grade;
  const mem = result?.memory;

  return (
    <Card className="p-5 sm:p-6" data-testid="fix-mistake-card">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-moss">
            <SearchCheck className="size-4" aria-hidden /> Fix the tutor&apos;s mistake
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-moss/20 bg-sage/50 px-2.5 py-0.5 text-[11.5px] font-semibold text-ink">
              {exercise.conceptName}
            </span>
            <span className="inline-flex items-center rounded-full border border-line bg-paper px-2.5 py-0.5 text-[11.5px] font-semibold capitalize text-ink-3">
              {exercise.difficulty}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-sage/25 p-4">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-3">Problem</p>
          <p className="mt-1 text-[15px] font-medium leading-relaxed text-ink">{exercise.problem}</p>
        </div>

        <div>
          <p className="mb-2.5 text-[13px] font-semibold text-ink-2">
            {g ? "Worked solution" : "Tap the step where the tutor made a mistake"}
          </p>
          <div className="flex flex-col gap-2.5">
            {exercise.steps.map((step) => {
              const isSelected = selectedStep === step.index;
              const isActualError = g ? step.index === g.errorStepIndex : false;
              const isWrongSelection = g ? isSelected && !isActualError : false;
              return (
                <button
                  key={step.index}
                  type="button"
                  disabled={Boolean(g)}
                  onClick={() => setSelectedStep(step.index)}
                  data-testid={`mistake-step-${step.index}`}
                  aria-pressed={isSelected}
                  className={cn(
                    "w-full rounded-xl border p-3.5 text-left transition-colors",
                    !g && "hover:border-moss/50 hover:bg-sage/30 cursor-pointer",
                    !g && isSelected && "border-moss bg-sage/50 ring-2 ring-moss/20",
                    !g && !isSelected && "border-line bg-paper",
                    g && isActualError && "border-amber-500/60 bg-amber-50/70",
                    g && isWrongSelection && "border-red-400/60 bg-red-50/60",
                    g && !isActualError && !isWrongSelection && "border-line bg-paper opacity-75",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-[11.5px] font-bold",
                          isSelected && !g ? "bg-ink text-paper" : "bg-sage text-ink-2",
                        )}
                      >
                        Step {step.index + 1}
                      </span>
                      <span className="text-[14px] font-bold text-ink">{step.title}</span>
                    </div>
                    {g && isActualError && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                        <AlertCircle className="size-3.5" aria-hidden /> Mistake here
                      </span>
                    )}
                    {g && isWrongSelection && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-900">
                        <XCircle className="size-3.5" aria-hidden /> Your pick
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">{step.work}</p>
                </button>
              );
            })}
          </div>
        </div>

        {!g && selectedStep !== null && (
          <div className="flex flex-col gap-3 rounded-xl border border-moss/25 bg-sage/30 p-4" data-testid="mistake-explanation-box">
            <div>
              <label htmlFor="mistake-why" className="block text-[13.5px] font-bold text-ink">
                Why is Step {selectedStep + 1} wrong?
                <span className="ml-1 text-[12px] font-normal text-moss">(required)</span>
              </label>
              <textarea
                id="mistake-why"
                rows={2}
                maxLength={1000}
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                placeholder="Explain in one sentence what rule or sign the tutor broke..."
                className="mt-1.5 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-[14px] text-ink placeholder:text-muted focus:border-moss focus:outline-none focus:ring-2 focus:ring-moss/20"
              />
              <p className="mt-1 text-[12px] text-ink-3">
                {trimmedExplanation.length < MIN_LEN
                  ? `Write at least ${MIN_LEN - trimmedExplanation.length} more character${MIN_LEN - trimmedExplanation.length === 1 ? "" : "s"} so your explanation counts.`
                  : "Ready to grade — explaining why locks in the correct method."}
              </p>
            </div>

            <div>
              <label htmlFor="mistake-fix" className="block text-[13px] font-semibold text-ink-2">
                How would you fix it?
                <span className="ml-1 text-[12px] font-normal text-muted">(optional)</span>
              </label>
              <input
                id="mistake-fix"
                type="text"
                maxLength={600}
                value={correctedWork}
                onChange={(e) => setCorrectedWork(e.target.value)}
                placeholder="Write the corrected step (optional)..."
                className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 text-[14px] text-ink placeholder:text-muted focus:border-moss focus:outline-none focus:ring-2 focus:ring-moss/20"
              />
            </div>

            {submitError && <ErrorNote>{submitError}</ErrorNote>}

            <div className="flex items-center justify-end">
              <Button
                variant="primary"
                loading={submitting}
                disabled={!canSubmit}
                onClick={() => void submit()}
                data-testid="mistake-submit"
              >
                Check my catch <ArrowRight className="ml-1 size-4" aria-hidden />
              </Button>
            </div>
          </div>
        )}

        {g && (
          <div className="flex flex-col gap-4" data-testid="mistake-result">
            <div
              className={cn(
                "rounded-xl border p-4",
                g.verdict === "pass" && "border-emerald-500/35 bg-emerald-50/70",
                g.verdict === "almost" && "border-amber-500/40 bg-amber-50/70",
                g.verdict === "try_again" && "border-red-400/40 bg-red-50/60",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[15px] font-bold text-ink">
                  {g.verdict === "pass" ? (
                    <CheckCircle2 className="size-5 text-emerald-700" aria-hidden />
                  ) : g.verdict === "almost" ? (
                    <AlertCircle className="size-5 text-amber-700" aria-hidden />
                  ) : (
                    <XCircle className="size-5 text-red-700" aria-hidden />
                  )}
                  {g.verdict === "pass" ? "Spot on — mistake caught!" : g.verdict === "almost" ? "Almost there" : "Not quite — study the contrast below"}
                </div>
                <span className="text-[12px] font-semibold text-ink-3">
                  Explanation score: {Math.round(g.explanationScore * 100)}%
                </span>
              </div>
              <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{g.feedback}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-red-300/70 bg-red-50/40 p-3.5">
                <p className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-red-800">
                  Wrong step (Step {g.errorStepIndex + 1})
                </p>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink">{g.wrongStep.work}</p>
              </div>
              <div className="rounded-xl border border-emerald-400/60 bg-emerald-50/45 p-3.5">
                <p className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-emerald-800">
                  Corrected step
                </p>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink">{g.contrastingCorrectStep}</p>
              </div>
            </div>

            <div className="rounded-xl border border-line bg-sage/20 p-3.5">
              <p className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-ink-3">Why it was wrong</p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{g.expectedReasoning}</p>
            </div>

            {mem && (
              <div className="flex flex-wrap items-center gap-2">
                {mem.mastery !== null && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-moss/25 bg-sage/50 px-3 py-1 text-[12.5px] font-semibold text-ink">
                    <Brain className="size-3.5 text-moss" aria-hidden /> Mastery: {mem.mastery}%
                  </span>
                )}
                {mem.fsrs && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-moss/25 bg-paper px-3 py-1 text-[12.5px] font-semibold text-ink-2">
                    <Clock className="size-3.5 text-moss" aria-hidden /> Next memory refresh: {mem.fsrs.nextReviewLabel}
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="primary" onClick={() => void loadExercise(true)} icon={<RefreshCw className="size-4" />}>
                Try another mistake
              </Button>
              {onSwitchToPractice && (
                <Button variant="outline" onClick={onSwitchToPractice}>
                  Switch to practice questions
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
