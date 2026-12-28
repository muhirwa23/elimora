"use client";

/**
 * Algojua v4 — <ProofRubric />
 *
 * For proof / diagram steps inside STEM courses, where SymPy equivalence grading does not apply.
 * The student self-grades against a 3-checkpoint rubric, adds a short reflection, and optionally
 * records a 30-second push-to-talk voice explain-back (browser speech recognition) whose transcript
 * stays editable before submit — or writes 2–3 typed sentences instead.
 *
 * Self-grading never auto-penalises: the result is reported to the caller for the lecturer digest.
 */

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

export const VOICE_EXPLAIN_MAX_SECONDS = 30;
export const MIN_TYPED_EXPLAIN_WORDS = 12;

export const PROOF_CHECKPOINTS = [
  {
    id: "setup",
    title: "Setup, diagram and given quantities",
    detail: "I wrote down what is given, drew or labelled the diagram, and stated what must be shown.",
  },
  {
    id: "derivation",
    title: "Logical derivation and theorem justification",
    detail: "Each step follows from the previous one, and I named the rule or theorem that justifies it.",
  },
  {
    id: "conclusion",
    title: "Conclusion, units and boundary check",
    detail: "I reached the required conclusion, checked units or signs, and considered edge or boundary cases.",
  },
] as const;

export type ProofCheckpointId = (typeof PROOF_CHECKPOINTS)[number]["id"];

export interface ProofRubricResult {
  checkpoints: Record<ProofCheckpointId, boolean>;
  checkedCount: number;
  reflection: string;
  explainBack: {
    mode: "voice" | "typed" | "none";
    transcript: string;
    /** Seconds of audio recorded (voice mode only). */
    durationSeconds: number;
  };
}

export interface ProofRubricProps {
  onSubmit?: (result: ProofRubricResult) => void;
  disabled?: boolean;
  /** BCP-47 language for speech recognition, e.g. "en-US", "fr-FR", "rw-RW". Defaults to the browser language. */
  lang?: string;
  title?: string;
  className?: string;
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort?(): void;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

function getRecognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function subscribeNoop() {
  return () => {};
}

function words(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

const C = {
  paper: "var(--color-paper, #fffefa)",
  cream: "var(--color-cream, #f6f5ed)",
  ink: "var(--color-ink, #102b2b)",
  moss: "var(--color-moss, #4f784f)",
  line: "var(--color-line, #d8dfd5)",
  lime: "var(--color-lime, #d5f07b)",
};

export function ProofRubric({ onSubmit, disabled = false, lang, title = "Check your proof", className }: ProofRubricProps) {
  const uid = useId().replace(/:/g, "");
  const [checked, setChecked] = useState<Record<ProofCheckpointId, boolean>>({
    setup: false,
    derivation: false,
    conclusion: false,
  });
  const [reflection, setReflection] = useState("");
  const [modeChoice, setModeChoice] = useState<"voice" | "typed" | null>(null);
  const [transcript, setTranscript] = useState("");
  const [typed, setTyped] = useState("");
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [recordedSeconds, setRecordedSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const recRef = useRef<RecognitionLike | null>(null);
  const startedAt = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalText = useRef("");

  // Browser capability read without hydration mismatch: server snapshot is "unsupported".
  const voiceSupported = useSyncExternalStore(
    subscribeNoop,
    () => Boolean(getRecognitionCtor()),
    () => false,
  );
  const mode: "voice" | "typed" = modeChoice ?? (voiceSupported ? "voice" : "typed");
  const setMode = setModeChoice;

  const clearTimers = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    timerRef.current = null;
    stopTimerRef.current = null;
  }, []);

  const stopRecording = useCallback(() => {
    clearTimers();
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
    setRecording(false);
    setRecordedSeconds(Math.min(VOICE_EXPLAIN_MAX_SECONDS, Math.round((Date.now() - startedAt.current) / 1000)));
  }, [clearTimers]);

  const startRecording = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor || disabled) return;
    setVoiceError(null);
    finalText.current = transcript.trim();
    const rec = new Ctor();
    rec.lang = lang || (typeof navigator !== "undefined" && navigator.language) || "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let interim = "";
      let finalChunk = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        const t = r[0]?.transcript ?? "";
        if (r.isFinal) finalChunk += t + " ";
        else interim += t;
      }
      if (finalChunk) finalText.current = (finalText.current + " " + finalChunk).replace(/\s+/g, " ").trim();
      setTranscript((finalText.current + " " + interim).replace(/\s+/g, " ").trim());
    };
    rec.onerror = (ev) => {
      const code = ev?.error ?? "error";
      if (code !== "no-speech" && code !== "aborted") {
        setVoiceError(
          code === "not-allowed" || code === "service-not-allowed"
            ? "Microphone access was blocked. You can type your explanation instead."
            : "Voice recognition stopped unexpectedly. You can edit the transcript or type instead.",
        );
      }
    };
    rec.onend = () => {
      clearTimers();
      setRecording(false);
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      setVoiceError("Could not start the microphone. You can type your explanation instead.");
      return;
    }
    startedAt.current = Date.now();
    setElapsed(0);
    setRecording(true);
    timerRef.current = setInterval(() => {
      setElapsed(Math.min(VOICE_EXPLAIN_MAX_SECONDS, Math.floor((Date.now() - startedAt.current) / 1000)));
    }, 250);
    // Hard stop at 30 seconds.
    stopTimerRef.current = setTimeout(() => stopRecording(), VOICE_EXPLAIN_MAX_SECONDS * 1000);
  }, [disabled, lang, transcript, clearTimers, stopRecording]);

  // Push-to-talk via keyboard: hold Space/Enter on the record button.
  useEffect(() => {
    return () => {
      clearTimers();
      try {
        recRef.current?.abort?.();
      } catch {
        /* ignore */
      }
    };
  }, [clearTimers]);

  const checkedCount = PROOF_CHECKPOINTS.filter((c) => checked[c.id]).length;
  const explainText = mode === "voice" ? transcript : typed;
  const typedTooShort = mode === "typed" && typed.trim().length > 0 && words(typed) < MIN_TYPED_EXPLAIN_WORDS;

  const submit = () => {
    if (disabled) return;
    if (recording) stopRecording();
    const text = explainText.trim();
    onSubmit?.({
      checkpoints: { ...checked },
      checkedCount,
      reflection: reflection.trim(),
      explainBack: {
        mode: text ? mode : "none",
        transcript: text,
        durationSeconds: mode === "voice" && text ? recordedSeconds : 0,
      },
    });
    setSubmitted(true);
  };

  const box = {
    border: `1.5px solid ${C.line}`,
    borderRadius: 14,
    background: C.paper,
    color: C.ink,
  } as const;

  return (
    <section className={className} aria-labelledby={`${uid}-title`} data-testid="proof-rubric" style={{ ...box, padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
      <header>
        <h3 id={`${uid}-title`} style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h3>
        <p style={{ margin: "4px 0 0", fontSize: 14, opacity: 0.8 }}>
          Tick each checkpoint you are confident about. This is for your own reflection and your lecturer&apos;s digest; it never lowers your grade automatically.
        </p>
      </header>

      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {PROOF_CHECKPOINTS.map((cp, i) => {
          const id = `${uid}-${cp.id}`;
          const on = checked[cp.id];
          return (
            <li key={cp.id}>
              <label
                htmlFor={id}
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "flex-start",
                  padding: "10px 12px",
                  borderRadius: 12,
                  cursor: disabled ? "not-allowed" : "pointer",
                  border: `1px solid ${on ? C.moss : C.line}`,
                  background: on ? C.lime : C.cream,
                }}
              >
                <input
                  id={id}
                  type="checkbox"
                  checked={on}
                  disabled={disabled}
                  onChange={(e) => {
                    setSubmitted(false);
                    setChecked((prev) => ({ ...prev, [cp.id]: e.target.checked }));
                  }}
                  style={{ width: 20, height: 20, marginTop: 2, accentColor: C.moss }}
                />
                <span>
                  <span style={{ display: "block", fontWeight: 600 }}>
                    {i + 1}. {cp.title}
                  </span>
                  <span style={{ display: "block", fontSize: 13.5, opacity: 0.8 }}>{cp.detail}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" style={{ margin: "-8px 0 0", fontSize: 13, color: C.moss, fontWeight: 600 }}>
        {checkedCount} of {PROOF_CHECKPOINTS.length} checkpoints ticked
      </p>

      <div>
        <label htmlFor={`${uid}-reflection`} style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
          Reflection note <span style={{ fontWeight: 400, opacity: 0.7 }}>(optional)</span>
        </label>
        <textarea
          id={`${uid}-reflection`}
          value={reflection}
          disabled={disabled}
          rows={2}
          placeholder="Which step was hardest, and what would you check next time?"
          onChange={(e) => {
            setSubmitted(false);
            setReflection(e.target.value);
          }}
          style={{ ...box, width: "100%", padding: "8px 10px", fontSize: 15, resize: "vertical", background: C.cream }}
        />
      </div>

      <fieldset style={{ ...box, background: C.cream, padding: 12, margin: 0 }}>
        <legend style={{ fontWeight: 600, padding: "0 6px" }}>
          Explain your reasoning <span style={{ fontWeight: 400, opacity: 0.7 }}>(optional, up to {VOICE_EXPLAIN_MAX_SECONDS}s)</span>
        </legend>

        <div role="radiogroup" aria-label="Explanation method" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          {(["voice", "typed"] as const).map((m) => {
            const unavailable = m === "voice" && !voiceSupported;
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled || unavailable || recording}
                onClick={() => setMode(m)}
                style={{
                  height: 34,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: `1px solid ${active ? C.moss : C.line}`,
                  background: active ? C.lime : C.paper,
                  color: C.ink,
                  fontWeight: 600,
                  cursor: disabled || unavailable ? "not-allowed" : "pointer",
                }}
              >
                {m === "voice" ? "🎙 30s voice explain-back" : "✍ Type 2–3 sentences"}
              </button>
            );
          })}
        </div>

        {!voiceSupported && (
          <p style={{ margin: "0 0 8px", fontSize: 13, opacity: 0.8 }}>
            Voice explain-back isn&apos;t supported in this browser, so type 2–3 sentences instead.
          </p>
        )}

        {mode === "voice" && voiceSupported && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={recording}
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (!recording) startRecording();
                }}
                onPointerUp={() => recording && stopRecording()}
                onPointerLeave={() => recording && stopRecording()}
                onPointerCancel={() => recording && stopRecording()}
                onKeyDown={(e) => {
                  if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                    e.preventDefault();
                    if (!recording) startRecording();
                  }
                }}
                onKeyUp={(e) => {
                  if ((e.key === " " || e.key === "Enter") && recording) {
                    e.preventDefault();
                    stopRecording();
                  }
                }}
                style={{
                  height: 40,
                  padding: "0 16px",
                  borderRadius: 12,
                  border: "none",
                  background: recording ? C.moss : C.ink,
                  color: C.paper,
                  fontWeight: 700,
                  cursor: disabled ? "not-allowed" : "pointer",
                  touchAction: "none",
                  userSelect: "none",
                }}
              >
                {recording ? "Release to stop" : "Hold to talk"}
              </button>
              <span aria-live="polite" style={{ fontSize: 14, fontVariantNumeric: "tabular-nums" }}>
                {recording ? `Recording… ${elapsed}s / ${VOICE_EXPLAIN_MAX_SECONDS}s` : recordedSeconds ? `Recorded ${recordedSeconds}s` : `Max ${VOICE_EXPLAIN_MAX_SECONDS}s`}
              </span>
            </div>
            {voiceError && (
              <p role="alert" style={{ margin: 0, fontSize: 13.5, color: "#9a3b22" }}>{voiceError}</p>
            )}
            <label htmlFor={`${uid}-transcript`} style={{ fontWeight: 600, fontSize: 14 }}>
              Transcript <span style={{ fontWeight: 400, opacity: 0.7 }}>(edit anything the recogniser got wrong before submitting)</span>
            </label>
            <textarea
              id={`${uid}-transcript`}
              value={transcript}
              disabled={disabled || recording}
              rows={3}
              placeholder="Your spoken explanation will appear here."
              onChange={(e) => {
                setSubmitted(false);
                setTranscript(e.target.value);
                finalText.current = e.target.value;
              }}
              style={{ ...box, width: "100%", padding: "8px 10px", fontSize: 15, resize: "vertical" }}
            />
          </div>
        )}

        {mode === "typed" && (
          <div>
            <label htmlFor={`${uid}-typed`} style={{ display: "block", fontWeight: 600, fontSize: 14, marginBottom: 6 }}>
              Explain in 2–3 sentences why your proof works
            </label>
            <textarea
              id={`${uid}-typed`}
              value={typed}
              disabled={disabled}
              rows={3}
              placeholder="First I… Then, because… Therefore…"
              onChange={(e) => {
                setSubmitted(false);
                setTyped(e.target.value);
              }}
              style={{ ...box, width: "100%", padding: "8px 10px", fontSize: 15, resize: "vertical" }}
            />
            <p style={{ margin: "4px 0 0", fontSize: 12.5, opacity: 0.75 }}>
              {words(typed)} words{typedTooShort ? ` · aim for at least ${MIN_TYPED_EXPLAIN_WORDS} words (2–3 sentences)` : ""}
            </p>
          </div>
        )}
      </fieldset>

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button
          type="button"
          disabled={disabled}
          onClick={submit}
          style={{
            height: 42,
            padding: "0 18px",
            borderRadius: 12,
            border: "none",
            background: C.ink,
            color: C.paper,
            fontWeight: 700,
            cursor: disabled ? "not-allowed" : "pointer",
          }}
        >
          Submit self-check
        </button>
        {submitted && (
          <span role="status" style={{ fontSize: 14, color: C.moss, fontWeight: 600 }}>Self-check saved.</span>
        )}
      </div>
    </section>
  );
}

export default ProofRubric;
