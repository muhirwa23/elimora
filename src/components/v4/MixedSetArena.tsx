"use client";

/**
 * Algojua v5.1 Sprint 3: unlabeled mixed-set method gate.
 * Cluster picker with unlock progress, then unlabeled problems where the learner first decides which
 * method fits (unless the method step has faded), then answers cold. Recognition and SymPy execution
 * feedback are shown separately. No streaks, badges, certificates or points.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client/api";
import { MathLiveInput } from "./MathLiveInput";
import { MathText } from "./ReadinessCheckClient";

interface ClusterStatus {
  cluster: string;
  label: string;
  unlocked: boolean;
  qualifiedFamiliesCount: number;
  requiredFamiliesCount: number;
  totalFamiliesCount: number;
}

interface MethodOption {
  id: string;
  label: string;
}

interface EscapeHatch {
  triggered: boolean;
  reason?: "low_cold_success" | "consecutive_not_sure";
  redirectTemplateId?: string;
}

interface MixedItem {
  itemToken: string;
  cluster: string;
  prompt: string;
  answerFormat: "number" | "percent" | "pair" | "expression";
  methodOptions: MethodOption[];
  fadeMethodPrompt: boolean;
  escapeHatch: EscapeHatch;
}

interface MixedGrade {
  recognitionCorrect: boolean | null;
  executionCorrect: boolean;
  acceptedMethods: MethodOption[];
  alternativeMethodAccepted: boolean;
  feedback: { recognition: string; execution: string };
  escapeHatch: EscapeHatch;
  fadeMethodPrompt: boolean;
}

const FORMAT_HINT: Record<MixedItem["answerFormat"], string> = {
  number: "Enter a number (exact or rounded as the problem asks).",
  percent: "Enter a percentage.",
  pair: "Enter your answer in the form the problem asks for, e.g. (a, b).",
  expression: "Enter your answer as an expression.",
};

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : "Something went wrong.";
}

function EscapeNotice({ escape }: { escape: EscapeHatch }) {
  if (!escape.triggered) return null;
  const href = escape.redirectTemplateId
    ? `/app/practice?templateId=${encodeURIComponent(escape.redirectTemplateId)}`
    : "/app/practice";
  return (
    <div className="mt-4 rounded-2xl border border-line bg-cream p-4 text-[14px] text-ink" role="status">
      <p className="font-semibold">Want to slow down and rebuild one method at a time?</p>
      <p className="mt-1 text-ink-3">
        {escape.reason === "consecutive_not_sure"
          ? "Choosing “Not sure” twice in a row is useful information. A short single-topic session with the walkthrough can make the differences clearer."
          : "Mixed problems are hard. Going back to single-topic practice with the walkthrough is a normal next step."}
      </p>
      <Link
        href={href}
        className="mt-3 inline-flex rounded-xl bg-moss px-4 py-2 text-[14px] font-semibold text-paper hover:opacity-90"
      >
        Practise one topic with the walkthrough
      </Link>
    </div>
  );
}

export function MixedSetArena() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [clusters, setClusters] = useState<ClusterStatus[]>([]);
  const [cluster, setCluster] = useState<string | null>(null);
  const [item, setItem] = useState<MixedItem | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [answer, setAnswer] = useState("");
  const [grade, setGrade] = useState<MixedGrade | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ enabled: boolean; clusters: ClusterStatus[] }>("/api/v4/mixed-set")
      .then((r) => {
        if (cancelled) return;
        setEnabled(r.enabled);
        setClusters(r.clusters ?? []);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(errorMessage(e));
        setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadItem = useCallback(async (slug: string) => {
    setBusy(true);
    setError(null);
    setGrade(null);
    setMethod(null);
    setWhy("");
    setAnswer("");
    try {
      const r = await api<{ item: MixedItem }>(`/api/v4/mixed-set?cluster=${encodeURIComponent(slug)}`);
      setItem(r.item);
      setCluster(slug);
    } catch (e) {
      setItem(null);
      if (e instanceof ApiError && e.status === 403) {
            setCluster(slug);
      }
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const submit = useCallback(async () => {
    if (!item || grade) return;
    if (!item.fadeMethodPrompt && !method) {
      setError("Choose which method fits this problem first.");
      return;
    }
    if (!answer.trim()) {
      setError("Enter an answer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api<MixedGrade>("/api/v4/grade", {
        method: "POST",
        body: {
          flow: "mixed_gate",
          itemToken: item.itemToken,
          submittedLatex: answer,
          ...(method ? { methodTag: method } : {}),
          ...(why.trim() ? { whyExplanation: why.trim().slice(0, 280) } : {}),
        },
      });
      setGrade(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [item, grade, method, answer, why]);

  if (enabled === null) {
    return <p className="text-muted">Loading mixed sets…</p>;
  }
  if (!enabled) {
    return (
      <div className="rounded-2xl border border-line bg-paper p-5 text-ink">
        <h1 className="text-xl font-semibold">Mixed Set</h1>
        <p className="mt-2 text-ink-3">Mixed sets aren&apos;t available right now.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl overflow-x-hidden">
      <h1 className="text-2xl font-semibold text-ink">Mixed Set</h1>
      <p className="mt-1 text-[14px] text-ink-3">
        Problems from one group of easily confused methods, without labels. Decide which method fits, then solve it cold.
      </p>

      <section className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2" aria-label="Mixed-set groups">
        {clusters.map((c) => {
          const active = cluster === c.cluster;
          return (
            <button
              key={c.cluster}
              type="button"
              disabled={!c.unlocked || busy}
              onClick={() => void loadItem(c.cluster)}
              aria-pressed={active}
              className={`w-full rounded-2xl border p-4 text-left transition ${
                active ? "border-moss bg-cream" : "border-line bg-paper"
              } ${c.unlocked ? "hover:border-moss" : "cursor-not-allowed opacity-70"}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-ink">{c.label}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[12px] font-semibold ${c.unlocked ? "bg-moss text-paper" : "bg-cream text-ink-3"}`}>
                  {c.unlocked ? "Open" : "Not open yet"}
                </span>
              </div>
              <p className="mt-1 text-[13px] text-ink-3">
                {Math.min(c.qualifiedFamiliesCount, c.requiredFamiliesCount)}/{c.requiredFamiliesCount} cold-solo families unlocked
              </p>
              {c.totalFamiliesCount < c.requiredFamiliesCount && (
                <p className="mt-1 text-[12px] text-muted">This group doesn&apos;t have enough distinct methods for a mixed set yet.</p>
              )}
            </button>
          );
        })}
      </section>

      {error && (
        <p className="mt-4 rounded-xl border border-coral/40 bg-coral/10 px-3 py-2 text-[14px] text-ink" role="alert">
          {error}
        </p>
      )}

      {item && (
        <section className="mt-6 rounded-2xl border border-line bg-paper p-4 sm:p-6" aria-label="Mixed-set problem">
          <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-moss">{item.cluster}</p>
          <div className="mt-3 overflow-x-auto text-[16px] leading-relaxed text-ink">
            <MathText text={item.prompt} />
          </div>

          {!item.fadeMethodPrompt && (
            <fieldset className="mt-5" disabled={!!grade || busy}>
              <legend className="text-[15px] font-semibold text-ink">Step 1 · Which method fits this problem?</legend>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {item.methodOptions.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => setMethod(o.id)}
                    aria-pressed={method === o.id}
                    className={`w-full rounded-xl border px-3 py-2.5 text-left text-[14px] transition ${
                      method === o.id ? "border-ink bg-ink text-paper" : "border-line bg-cream text-ink hover:border-moss"
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <label className="mt-3 block text-[13px] text-ink-3">
                Why? (optional, ungraded)
                <input
                  type="text"
                  value={why}
                  maxLength={280}
                  onChange={(e) => setWhy(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2 text-[14px] text-ink"
                  placeholder="One line, in your own words"
                />
              </label>
            </fieldset>
          )}

          <div className="mt-5">
            <p className="text-[15px] font-semibold text-ink">{item.fadeMethodPrompt ? "Your answer" : "Step 2 · Your answer"}</p>
            <p className="mt-1 text-[13px] text-ink-3">{FORMAT_HINT[item.answerFormat]}</p>
            <div className="mt-2">
              <MathLiveInput value={answer} onChange={setAnswer} onSubmit={() => void submit()} disabled={!!grade || busy} ariaLabel="Your answer" />
            </div>
            {!grade && (
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy}
                className="mt-3 w-full rounded-xl bg-ink px-4 py-2.5 text-[14px] font-semibold text-paper disabled:opacity-60 sm:w-auto"
              >
                Submit
              </button>
            )}
          </div>

          {grade && (
            <div className="mt-5 space-y-2" aria-live="polite">
              <p
                className={`rounded-xl border px-3 py-2 text-[14px] ${
                  grade.recognitionCorrect === false ? "border-coral/50 bg-coral/10" : "border-line bg-cream"
                } text-ink`}
              >
                {grade.feedback.recognition}
              </p>
              <p
                className={`rounded-xl border px-3 py-2 text-[14px] ${
                  grade.executionCorrect ? "border-moss/50 bg-moss/10" : "border-coral/50 bg-coral/10"
                } text-ink`}
              >
                {grade.feedback.execution}
              </p>
              {grade.recognitionCorrect === false && grade.executionCorrect && (
                <p className="text-[13px] text-ink-3">Your answer is right even though the method choice didn&apos;t match.</p>
              )}
              {grade.recognitionCorrect && (
                <p className="text-[13px] text-ink-3">
                  Accepted methods: {grade.acceptedMethods.map((m) => m.label).join(", ")}
                </p>
              )}
              <EscapeNotice escape={grade.escapeHatch} />
              <button
                type="button"
                onClick={() => cluster && void loadItem(cluster)}
                disabled={busy}
                className="mt-2 w-full rounded-xl bg-moss px-4 py-2.5 text-[14px] font-semibold text-paper disabled:opacity-60 sm:w-auto"
              >
                Next problem
              </button>
            </div>
          )}

          {!grade && <EscapeNotice escape={item.escapeHatch} />}
        </section>
      )}
    </div>
  );
}
