"use client";

/**
 * Learn-Then-Prove novice walkthrough: at most 3 screens built from the template's isomorphic
 * worked example — (1) a short concept, (2) a fully worked similar problem, (3) a 1-step completion
 * checked by SymPy — then straight into a fresh-seed solo attempt. No chat, video or scrolling notes.
 */

import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { MathLiveInput } from "./MathLiveInput";
import { MathText } from "./ReadinessCheckClient";

export interface WalkthroughData {
  conceptLines: string[];
  workedExample: { seed: number; prompt: string; promptLatex: string; steps: string[]; finalAnswerLatex: string };
  completionPrompt: string;
  completionPromptLatex: string;
  completionUnit: string | null;
  isomorphicSeed: number;
}

export interface NoviceWalkthroughProps {
  templateId: string;
  seed: number;
  /** Called when the walkthrough finishes, with the latest server-signed intervention token (if any). */
  onDone: (interventionToken?: string) => void;
  onSkip: () => void;
}

const C = {
  paper: "#fffefa",
  cream: "#f6f5ed",
  ink: "#102b2b",
  lime: "#d5f07b",
  moss: "#4f784f",
  coral: "#e06a4e",
  line: "#d8dfd5",
};

/** Bare LaTeX answers (e.g. "\\frac{1}{2}") get $...$ so KaTeX renders them; text with $...$ is left as is. */
function asMath(s: string): string {
  if (!s || s.includes("$")) return s;
  return /\\[a-zA-Z]+|[\^_{}]/.test(s) ? `$${s}$` : s;
}

const btn = (primary: boolean): React.CSSProperties => ({
  height: 42,
  padding: "0 18px",
  borderRadius: 12,
  border: primary ? "none" : `1px solid ${C.line}`,
  background: primary ? C.ink : C.paper,
  color: primary ? C.paper : C.ink,
  fontWeight: 700,
  cursor: "pointer",
});

export function NoviceWalkthrough({ templateId, seed, onDone, onSkip }: NoviceWalkthroughProps) {
  const [data, setData] = useState<WalkthroughData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<1 | 2 | 3>(1);
  const [answer, setAnswer] = useState("");
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  // Latest server-signed proof that the walkthrough was delivered; passed on to the fresh solo attempt.
  const [interventionToken, setInterventionToken] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    api<{ walkthrough?: WalkthroughData; interventionToken?: string }>(
      `/api/v4/templates/${encodeURIComponent(templateId)}/variant?seed=${seed}&walkthrough=1`,
    )
      .then((r) => {
        if (cancelled) return;
        setData(r.walkthrough ?? null);
        if (r.interventionToken) setInterventionToken(r.interventionToken);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [templateId, seed]);

  async function checkCompletion() {
    if (!answer.trim()) return;
    setChecking(true);
    setFeedback(null);
    try {
      const r = await api<{ isCorrect: boolean; interventionToken?: string }>(`/api/v4/templates/${encodeURIComponent(templateId)}/variant`, {
        method: "POST",
        body: { seed, submittedLatex: answer, gradeCompletion: true },
      });
      if (r.isCorrect) {
        if (r.interventionToken) setInterventionToken(r.interventionToken);
        setFeedback({ ok: true, text: "Correct. Now try a fresh problem on your own." });
      } else {
        setFeedback({ ok: false, text: "Not quite. Look back at the worked example's last step and try again." });
      }
    } catch (e) {
      setFeedback({ ok: false, text: (e as Error).message });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section
      aria-label="Learn the method"
      style={{ background: C.paper, border: `1px solid ${C.line}`, borderRadius: 16, padding: 20, color: C.ink, minWidth: 0, maxWidth: "100%", overflowWrap: "anywhere" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <strong>Learn the method · step {screen} of 3</strong>
        <button type="button" onClick={onSkip} style={{ ...btn(false), height: 32, fontWeight: 500 }}>
          Skip to the problem
        </button>
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }} aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} style={{ flex: 1, height: 6, borderRadius: 3, background: n <= screen ? C.moss : C.cream }} />
        ))}
      </div>

      {error && <p style={{ color: C.coral }}>{error}</p>}
      {!data && !error && <p>Loading…</p>}

      {data && screen === 1 && (
        <div>
          <h3 style={{ marginTop: 0 }}>The idea</h3>
          <ul style={{ paddingLeft: 20, lineHeight: 1.6 }}>
            {data.conceptLines.slice(0, 3).map((l, i) => (
              <li key={i}><MathText text={l} /></li>
            ))}
          </ul>
          <button type="button" style={btn(true)} onClick={() => setScreen(2)}>
            Show me a worked example
          </button>
        </div>
      )}

      {data && screen === 2 && (
        <div>
          <h3 style={{ marginTop: 0 }}>A similar problem, fully worked</h3>
          <p style={{ background: C.cream, padding: 12, borderRadius: 12 }}>
            <MathText text={data.workedExample.promptLatex || data.workedExample.prompt} />
          </p>
          <ol style={{ paddingLeft: 20, lineHeight: 1.7 }}>
            {data.workedExample.steps.map((s, i) => (
              <li key={i}><MathText text={s} /></li>
            ))}
          </ol>
          <p>
            <strong>Answer:</strong> <MathText text={asMath(data.workedExample.finalAnswerLatex)} />
          </p>
          <button type="button" style={btn(true)} onClick={() => setScreen(3)}>
            Try the last step yourself
          </button>
        </div>
      )}

      {data && screen === 3 && (
        <div>
          <h3 style={{ marginTop: 0 }}>Your turn: one step</h3>
          <p style={{ background: C.cream, padding: 12, borderRadius: 12 }}>
            <MathText text={data.completionPromptLatex || data.completionPrompt} />
          </p>
          <MathLiveInput value={answer} onChange={setAnswer} onSubmit={checkCompletion} unit={data.completionUnit ?? undefined} />
          <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" style={btn(false)} disabled={checking} onClick={checkCompletion}>
              Check
            </button>
            {feedback?.ok && (
              <button type="button" style={{ ...btn(true), background: C.moss }} onClick={() => onDone(interventionToken)}>
                Start a fresh problem solo
              </button>
            )}
          </div>
          {feedback && (
            <p role="status" style={{ color: feedback.ok ? C.moss : C.coral, fontWeight: 600 }}>
              {feedback.text}
            </p>
          )}
          {!feedback?.ok && (
            <button
              type="button"
              onClick={() => onDone(interventionToken)}
              style={{ background: "none", border: "none", color: C.moss, cursor: "pointer", padding: 0, marginTop: 8 }}
            >
              Continue to a fresh problem solo →
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export default NoviceWalkthrough;
