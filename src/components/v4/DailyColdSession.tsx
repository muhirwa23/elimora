"use client";

/**
 * Algojua v5.1 Sprint 4: 10-minute Daily Cold Session.
 * A bounded 3–5 problem cold flow (3-problem warm-up on a comeback after inactivity). Every answer is
 * submitted with flow = 'daily_cold' to /api/v4/grade. Ends on "Done for today" — no endless next problem.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client/api";
import { MathLiveInput } from "./MathLiveInput";
import { MathText } from "./ReadinessCheckClient";

interface DailyItem {
  index: number;
  templateId: string;
  seed: number;
  prompt: string;
  answerKind: string;
  unit: string | null;
  source: "due_recheck" | "calibrated_practice";
  dailyColdToken?: string;
}

interface Session {
  isComeback: boolean;
  message: string;
  items: DailyItem[];
  itemCount: number;
  completionMessage: string;
  label: string;
}

interface ItemResult {
  isCorrect: boolean;
}

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : "Something went wrong.";
}

export function DailyColdSession() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<ItemResult | null>(null);
  const [results, setResults] = useState<boolean[]>([]);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ enabled: boolean; session?: Session }>("/api/v4/daily-cold")
      .then((r) => {
        if (cancelled) return;
        setEnabled(r.enabled);
        setSession(r.session ?? null);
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

  const item = session?.items[index] ?? null;

  const submit = useCallback(async () => {
    if (!item || result || busy) return;
    if (!answer.trim()) {
      setError("Enter an answer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api<ItemResult>("/api/v4/grade", {
        method: "POST",
        body: { templateId: item.templateId, seed: item.seed, submittedLatex: answer, flow: "daily_cold", dailyColdToken: item.dailyColdToken },
      });
      setResult({ isCorrect: !!r.isCorrect });
      setResults((prev) => [...prev, !!r.isCorrect]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [item, result, busy, answer]);

  const next = useCallback(() => {
    if (!session) return;
    if (index + 1 >= session.items.length) {
      setDone(true);
      return;
    }
    setIndex((i) => i + 1);
    setAnswer("");
    setResult(null);
  }, [session, index]);

  if (enabled === null) return <p className="text-muted">Loading your daily cold session…</p>;

  if (!enabled || !session) {
    return (
      <div className="w-full max-w-full overflow-x-hidden rounded-2xl border border-line bg-paper p-5 text-ink">
        <h1 className="text-xl font-semibold">Daily Cold</h1>
        <p className="mt-2 text-ink-3">{error ?? "Daily cold sessions aren't available right now."}</p>
        <Link href="/app" className="mt-4 inline-flex rounded-xl border border-line px-4 py-2 text-[14px] font-semibold text-ink hover:bg-cream">
          Back to home
        </Link>
      </div>
    );
  }

  const solved = results.filter(Boolean).length;

  if (done || session.items.length === 0) {
    return (
      <div className="mx-auto w-full max-w-2xl overflow-x-hidden rounded-2xl border border-line bg-paper p-5 text-ink sm:p-8">
        <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-moss">Daily Cold</p>
        <h1 className="mt-2 text-2xl font-semibold">Done for today</h1>
        {session.items.length > 0 ? (
          <p className="mt-2 text-[15px] text-ink-3">
            You solved {solved} of {results.length} cold {results.length === 1 ? "problem" : "problems"}. That&apos;s the session — come back when your next re-check is due.
          </p>
        ) : (
          <p className="mt-2 text-[15px] text-ink-3">There are no cold problems ready for you right now.</p>
        )}
        <p className="mt-2 text-[12px] text-muted">{session.label || "Self-tested, not proctored"}</p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Link href="/app" className="inline-flex h-10 items-center justify-center rounded-xl bg-ink px-4 text-sm font-semibold text-paper hover:bg-ink-3">
            Back to home
          </Link>
          <Link href="/app/progress" className="inline-flex h-10 items-center justify-center rounded-xl border border-line px-4 text-sm font-semibold text-ink hover:bg-cream">
            See my progress
          </Link>
        </div>
      </div>
    );
  }

  const isLast = index + 1 >= session.items.length;

  return (
    <div className="mx-auto w-full max-w-2xl overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold text-ink">Daily Cold</h1>
        <span className="rounded-full border border-line bg-cream px-2.5 py-0.5 text-[12px] font-semibold text-ink-3">
          {session.label || "Self-tested, not proctored"}
        </span>
      </div>
      <p className="mt-1 text-[14px] text-ink-3">{session.message}</p>

      <div className="mt-4 flex items-center gap-2" aria-label={`Problem ${index + 1} of ${session.items.length}`}>
        {session.items.map((it, i) => (
          <span
            key={it.index}
            className={`h-1.5 flex-1 rounded-full ${i < index || (i === index && result) ? "bg-moss" : i === index ? "bg-ink" : "bg-line"}`}
          />
        ))}
      </div>
      <p className="mt-2 text-[12px] text-muted">
        Problem {index + 1} of {session.items.length}
        {item?.source === "due_recheck" ? " · due re-check" : ""}
      </p>

      {item && (
        <section className="mt-3 rounded-2xl border border-line bg-paper p-4 sm:p-6" aria-label="Cold problem">
          <div className="overflow-x-auto text-[16px] leading-relaxed text-ink">
            <MathText text={item.prompt} />
          </div>
          <div className="mt-5">
            <p className="text-[15px] font-semibold text-ink">Your answer</p>
            <div className="mt-2">
              <MathLiveInput
                value={answer}
                onChange={setAnswer}
                onSubmit={() => void submit()}
                disabled={!!result || busy}
                unit={item.unit ?? undefined}
                ariaLabel="Your answer"
              />
            </div>
            {!result && (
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

          {result && (
            <div className="mt-5 space-y-3" aria-live="polite">
              <p
                className={`rounded-xl border px-3 py-2 text-[14px] text-ink ${
                  result.isCorrect ? "border-moss/50 bg-moss/10" : "border-coral/50 bg-coral/10"
                }`}
              >
                {result.isCorrect ? "Correct, solved cold." : "Not quite. This one is noted for your next re-check."}
              </p>
              <button
                type="button"
                onClick={next}
                className="w-full rounded-xl bg-moss px-4 py-2.5 text-[14px] font-semibold text-paper sm:w-auto"
              >
                {isLast ? "Finish session" : "Next problem"}
              </button>
            </div>
          )}
        </section>
      )}

      {error && (
        <p className="mt-4 rounded-xl border border-coral/40 bg-coral/10 px-3 py-2 text-[14px] text-ink" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
