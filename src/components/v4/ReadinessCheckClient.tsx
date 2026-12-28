"use client";

/**
 * Algojua — Free 10-minute AI-off Readiness Check (client).
 * Track picker -> 10-minute timed cold run (no hints, no walkthroughs, no worked examples, no AI)
 * -> cold results -> optional hinted retry of missed questions -> link to the shareable Readiness Card.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import katex from "katex";
import { MathLiveInput } from "@/components/v4/MathLiveInput";

const COLORS = {
  cream: "#f6f5ed",
  paper: "#fffefa",
  ink: "#102b2b",
  lime: "#d5f07b",
  moss: "#4f784f",
  coral: "#e06a4e",
  line: "#d8dfd5",
  muted: "#687a74",
};

export const SELF_TESTED_LABEL = "Self-tested, not proctored";

const TRACKS: { track: string; name: string; blurb: string }[] = [
  { track: "nesa-s6", name: "NESA S6 Math/STEM", blurb: "Senior 6 mathematics and physics skills" },
  { track: "igcse-0580", name: "IGCSE 0580", blurb: "Secondary mathematics skills" },
  { track: "ib-aa-sl", name: "IB AA SL", blurb: "Analysis and approaches skills" },
  { track: "university-stem", name: "University STEM", blurb: "Calculus, statistics, economics and algorithms" },
  { track: "quant-finance", name: "Quantitative Finance Skills", blurb: "Time value of money, bonds, returns and cost of capital" },
  { track: "accounting-ratios", name: "Accounting & Financial Ratios", blurb: "Liquidity, turnover and ratio analysis" },
];

interface Question {
  index: number;
  prompt: string;
  promptLatex: string;
  unit: string | null;
  answerKind: "number" | "percent";
}

interface StartResponse {
  track: string;
  trackName: string;
  durationSeconds: number;
  questions: Question[];
  bundle: string;
}

interface RetryQuestion extends Question {
  hint: {
    conceptLines: string[];
    workedExample: { prompt: string; promptLatex: string; steps: string[]; finalAnswerLatex: string };
  };
}

interface ColdResponse {
  shareSlug: string;
  cardPath: string;
  track: string;
  trackName: string;
  coldScore: number;
  results: { index: number; answered: boolean; isCorrect: boolean }[];
  resultToken: string;
  retry: RetryQuestion[];
}

interface HintedResponse {
  shareSlug: string;
  coldScore: number;
  hintedScore: number;
  results: { index: number; isCorrect: boolean }[];
}

type Phase = "pick" | "cold" | "submitting" | "results" | "retry" | "retryDone";

/** Render text containing $...$ math with KaTeX; plain text otherwise. */
export function MathText({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => {
    const escape = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const parts = text.split(/(\$[^$]+\$)/g);
    return parts
      .map((p) => {
        if (p.length > 2 && p.startsWith("$") && p.endsWith("$")) {
          try {
            return katex.renderToString(p.slice(1, -1), { throwOnError: false, output: "html" });
          } catch {
            return escape(p);
          }
        }
        if (/\\[a-zA-Z]+/.test(p)) {
          try {
            return katex.renderToString(p, { throwOnError: false, output: "html" });
          } catch {
            return escape(p);
          }
        }
        return escape(p);
      })
      .join("");
  }, [text]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

function formatTime(total: number): string {
  const s = Math.max(0, Math.floor(total));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error || "Something went wrong. Please try again.";
  } catch {
    return "Something went wrong. Please try again.";
  }
}

const card: CSSProperties = {
  background: COLORS.paper,
  border: `1px solid ${COLORS.line}`,
  borderRadius: 16,
  padding: 24,
  boxShadow: "0 1px 2px rgb(16 43 43 / 0.06), 0 8px 24px rgb(16 43 43 / 0.06)",
};

const primaryBtn: CSSProperties = {
  background: COLORS.ink,
  color: COLORS.lime,
  border: "none",
  borderRadius: 12,
  padding: "12px 20px",
  fontWeight: 600,
  cursor: "pointer",
};

const secondaryBtn: CSSProperties = {
  background: COLORS.paper,
  color: COLORS.ink,
  border: `1px solid ${COLORS.line}`,
  borderRadius: 12,
  padding: "12px 20px",
  fontWeight: 600,
  cursor: "pointer",
};

export default function ReadinessCheckClient() {
  const [phase, setPhase] = useState<Phase>("pick");
  const [track, setTrack] = useState<string | null>(null);
  const [run, setRun] = useState<StartResponse | null>(null);
  const [answers, setAnswers] = useState<string[]>(["", "", "", "", ""]);
  const [current, setCurrent] = useState(0);
  const [remaining, setRemaining] = useState(600);
  const [cold, setCold] = useState<ColdResponse | null>(null);
  const [retryAnswers, setRetryAnswers] = useState<Record<number, string>>({});
  const [hinted, setHinted] = useState<HintedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const deadlineRef = useRef<number | null>(null);
  const submittedRef = useRef(false);
  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  const start = async (t: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v4/readiness?track=${encodeURIComponent(t)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res));
      const data = (await res.json()) as StartResponse;
      setTrack(t);
      setRun(data);
      setAnswers(data.questions.map(() => ""));
      setCurrent(0);
      setCold(null);
      setHinted(null);
      setRetryAnswers({});
      submittedRef.current = false;
      deadlineRef.current = Date.now() + data.durationSeconds * 1000;
      setRemaining(data.durationSeconds);
      setPhase("cold");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitCold = useCallback(async () => {
    if (!run || submittedRef.current) return;
    submittedRef.current = true;
    setPhase("submitting");
    setError(null);
    try {
      const res = await fetch("/api/v4/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: run.bundle, answers: answersRef.current }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const data = (await res.json()) as ColdResponse;
      setCold(data);
      setPhase("results");
    } catch (e) {
      setError((e as Error).message);
      submittedRef.current = false;
      setPhase("cold");
    }
  }, [run]);

  // Countdown: auto-submit when the 10 minutes are up.
  useEffect(() => {
    if (phase !== "cold") return;
    const tick = () => {
      if (!deadlineRef.current) return;
      const left = (deadlineRef.current - Date.now()) / 1000;
      setRemaining(left);
      if (left <= 0) void submitCold();
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [phase, submitCold]);

  const submitRetry = async () => {
    if (!cold) return;
    setBusy(true);
    setError(null);
    try {
      const answersBody: Record<string, string> = {};
      for (const q of cold.retry) answersBody[String(q.index)] = retryAnswers[q.index] ?? "";
      const res = await fetch(`/api/v4/readiness/${encodeURIComponent(cold.shareSlug)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resultToken: cold.resultToken, answers: answersBody, mode: "hinted" }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setHinted((await res.json()) as HintedResponse);
      setPhase("retryDone");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setPhase("pick");
    setRun(null);
    setCold(null);
    setHinted(null);
    setError(null);
  };

  return (
    <main style={{ minHeight: "100vh", background: COLORS.cream, color: COLORS.ink, padding: "32px 16px" }}>
      <div style={{ maxWidth: 760, margin: "0 auto", display: "grid", gap: 20 }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <Link href="/" style={{ color: COLORS.ink, fontWeight: 700, textDecoration: "none", fontSize: 20 }}>
            Algojua
          </Link>
          <span
            style={{
              background: COLORS.lime,
              color: COLORS.ink,
              borderRadius: 999,
              padding: "4px 12px",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {SELF_TESTED_LABEL}
          </span>
        </header>

        {error && (
          <div role="alert" style={{ ...card, borderColor: COLORS.coral, color: COLORS.coral, padding: 14 }}>
            {error}
          </div>
        )}

        {phase === "pick" && (
          <section style={card} aria-labelledby="readiness-title">
            <h1 id="readiness-title" style={{ fontSize: 30, margin: "0 0 8px" }}>
              Free 10-minute Readiness Check
            </h1>
            <p style={{ color: COLORS.muted, marginTop: 0 }}>
              Five questions, ten minutes, no hints and no AI. Every answer is checked exactly by our symbolic math
              engine. You get a shareable Readiness Card with your cold score.
            </p>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
              {TRACKS.map((t) => {
                const selected = track === t.track;
                return (
                  <button
                    key={t.track}
                    type="button"
                    onClick={() => setTrack(t.track)}
                    aria-pressed={selected}
                    style={{
                      textAlign: "left",
                      background: selected ? COLORS.lime : COLORS.paper,
                      border: `2px solid ${selected ? COLORS.ink : COLORS.line}`,
                      borderRadius: 14,
                      padding: 14,
                      cursor: "pointer",
                      color: COLORS.ink,
                    }}
                  >
                    <div style={{ fontWeight: 700 }}>{t.name}</div>
                    <div style={{ fontSize: 13, color: COLORS.muted, marginTop: 4 }}>{t.blurb}</div>
                  </button>
                );
              })}
            </div>
            <div style={{ marginTop: 20, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                style={{ ...primaryBtn, opacity: track && !busy ? 1 : 0.5 }}
                disabled={!track || busy}
                onClick={() => track && void start(track)}
              >
                {busy ? "Preparing…" : "Start the 10-minute check"}
              </button>
              <span style={{ fontSize: 13, color: COLORS.muted }}>No sign-in needed.</span>
            </div>
          </section>
        )}

        {(phase === "cold" || phase === "submitting") && run && (
          <section style={card} aria-labelledby="cold-title">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h1 id="cold-title" style={{ fontSize: 22, margin: 0 }}>
                  {run.trackName}
                </h1>
                <div style={{ fontSize: 13, color: COLORS.muted }}>
                  Cold run · Question {current + 1} of {run.questions.length} · No hints
                </div>
              </div>
              <div
                role="timer"
                aria-live="off"
                aria-label="Time remaining"
                style={{
                  fontVariantNumeric: "tabular-nums",
                  fontSize: 26,
                  fontWeight: 700,
                  color: remaining <= 60 ? COLORS.coral : COLORS.ink,
                  background: COLORS.cream,
                  borderRadius: 12,
                  padding: "6px 14px",
                }}
              >
                {formatTime(remaining)}
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, margin: "18px 0" }}>
              {run.questions.map((q, i) => (
                <button
                  key={q.index}
                  type="button"
                  onClick={() => setCurrent(i)}
                  aria-label={`Go to question ${i + 1}`}
                  aria-current={i === current ? "step" : undefined}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    border: `2px solid ${i === current ? COLORS.ink : COLORS.line}`,
                    background: answers[i]?.trim() ? COLORS.lime : COLORS.paper,
                    color: COLORS.ink,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {i + 1}
                </button>
              ))}
            </div>

            {run.questions[current] && (
              <div style={{ display: "grid", gap: 14 }}>
                <div style={{ fontSize: 18, lineHeight: 1.5 }}>
                  <MathText text={run.questions[current].promptLatex || run.questions[current].prompt} />
                </div>
                <MathLiveInput
                  value={answers[current] ?? ""}
                  onChange={(latex) =>
                    setAnswers((prev) => {
                      const next = [...prev];
                      next[current] = latex;
                      return next;
                    })
                  }
                  unit={run.questions[current].unit ?? undefined}
                  disabled={phase === "submitting"}
                  ariaLabel={`Answer to question ${current + 1}`}
                  placeholder="Your answer"
                />
                {run.questions[current].answerKind === "percent" && (
                  <div style={{ fontSize: 13, color: COLORS.muted }}>Give your answer as a percentage, e.g. 7.5 or 7.5%.</div>
                )}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: 22, flexWrap: "wrap" }}>
              <button
                type="button"
                style={secondaryBtn}
                disabled={current === 0 || phase === "submitting"}
                onClick={() => setCurrent((c) => Math.max(0, c - 1))}
              >
                Previous
              </button>
              {current < run.questions.length - 1 ? (
                <button type="button" style={secondaryBtn} onClick={() => setCurrent((c) => c + 1)} disabled={phase === "submitting"}>
                  Next
                </button>
              ) : null}
              <button type="button" style={primaryBtn} onClick={() => void submitCold()} disabled={phase === "submitting"}>
                {phase === "submitting" ? "Checking…" : "Submit cold run"}
              </button>
            </div>
          </section>
        )}

        {(phase === "results" || phase === "retry" || phase === "retryDone") && cold && (
          <section style={card} aria-labelledby="results-title">
            <h1 id="results-title" style={{ fontSize: 26, margin: "0 0 4px" }}>
              Your cold score: {cold.coldScore}/5
            </h1>
            <div style={{ color: COLORS.muted }}>
              {cold.trackName} · <strong style={{ color: COLORS.moss }}>{SELF_TESTED_LABEL}</strong>
            </div>
            {hinted && (
              <div style={{ marginTop: 8, fontSize: 18 }}>
                Hinted retry score: <strong>{hinted.hintedScore}/5</strong>
              </div>
            )}

            <ol style={{ paddingLeft: 20, marginTop: 16, display: "grid", gap: 6 }}>
              {cold.results.map((r) => {
                const after = hinted?.results.find((h) => h.index === r.index);
                return (
                  <li key={r.index}>
                    Question {r.index + 1}:{" "}
                    <span style={{ color: r.isCorrect ? COLORS.moss : COLORS.coral, fontWeight: 600 }}>
                      {r.isCorrect ? "Correct" : r.answered ? "Not correct" : "Not answered"}
                    </span>
                    {!r.isCorrect && after?.isCorrect && (
                      <span style={{ color: COLORS.moss }}> · correct on hinted retry</span>
                    )}
                  </li>
                );
              })}
            </ol>

            {phase === "results" && cold.retry.length > 0 && (
              <div style={{ marginTop: 18, background: COLORS.cream, borderRadius: 12, padding: 16 }}>
                <div style={{ fontWeight: 600 }}>Optional: retry the {cold.retry.length} missed question{cold.retry.length === 1 ? "" : "s"} with a worked-example hint</div>
                <p style={{ fontSize: 14, color: COLORS.muted, margin: "6px 0 12px" }}>
                  Your cold score stays as it is. The retry is recorded separately as your hinted score.
                </p>
                <button type="button" style={secondaryBtn} onClick={() => setPhase("retry")}>
                  Try hinted retry
                </button>
              </div>
            )}

            {phase === "retry" && (
              <div style={{ marginTop: 18, display: "grid", gap: 18 }}>
                {cold.retry.map((q) => (
                  <div key={q.index} style={{ border: `1px solid ${COLORS.line}`, borderRadius: 12, padding: 16 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>Question {q.index + 1}</div>
                    <div style={{ fontSize: 17 }}>
                      <MathText text={q.promptLatex || q.prompt} />
                    </div>
                    <details open style={{ marginTop: 12, background: COLORS.cream, borderRadius: 10, padding: 12 }}>
                      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Worked example of a similar problem</summary>
                      <ul style={{ margin: "8px 0", paddingLeft: 18 }}>
                        {q.hint.conceptLines.slice(0, 3).map((line, i) => (
                          <li key={i}>
                            <MathText text={line} />
                          </li>
                        ))}
                      </ul>
                      <div style={{ marginTop: 6 }}>
                        <MathText text={q.hint.workedExample.promptLatex || q.hint.workedExample.prompt} />
                      </div>
                      <ol style={{ paddingLeft: 18 }}>
                        {q.hint.workedExample.steps.map((s, i) => (
                          <li key={i} style={{ margin: "4px 0" }}>
                            <MathText text={s} />
                          </li>
                        ))}
                      </ol>
                    </details>
                    <div style={{ marginTop: 12 }}>
                      <MathLiveInput
                        value={retryAnswers[q.index] ?? ""}
                        onChange={(latex) => setRetryAnswers((prev) => ({ ...prev, [q.index]: latex }))}
                        unit={q.unit ?? undefined}
                        ariaLabel={`Retry answer to question ${q.index + 1}`}
                        placeholder="Your answer"
                      />
                    </div>
                  </div>
                ))}
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                  <button type="button" style={primaryBtn} onClick={() => void submitRetry()} disabled={busy}>
                    {busy ? "Checking…" : "Submit hinted retry"}
                  </button>
                  <button type="button" style={secondaryBtn} onClick={() => setPhase("results")} disabled={busy}>
                    Skip retry
                  </button>
                </div>
              </div>
            )}

            <div style={{ marginTop: 22, display: "flex", gap: 12, flexWrap: "wrap" }}>
              <Link href={cold.cardPath} style={{ ...primaryBtn, textDecoration: "none", display: "inline-block" }}>
                View &amp; share your Readiness Card
              </Link>
              <button type="button" style={secondaryBtn} onClick={reset}>
                Take another check
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
