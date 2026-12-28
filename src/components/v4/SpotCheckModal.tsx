"use client";

/**
 * Random 1-in-4 spot check: a 45–60 s push-to-talk voice note with a student-editable transcript,
 * or 2–3 typed sentences. Never changes the learner's grade.
 */

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/api";

export interface SpotCheckModalProps {
  spotCheckId: string;
  reason?: string;
  onClose: () => void;
}

const C = { paper: "#fffefa", cream: "#f6f5ed", ink: "#102b2b", lime: "#d5f07b", moss: "#4f784f", coral: "#e06a4e", line: "#d8dfd5" };
const MAX_SECONDS = 60;

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function SpotCheckModal({ spotCheckId, reason, onClose }: SpotCheckModalProps) {
  const [mode, setMode] = useState<"voice" | "typed">("typed");
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [raw, setRaw] = useState("");
  const [edited, setEdited] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const recRef = useRef<RecognitionLike | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const voiceSupported = recognitionCtor() !== null;

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    recRef.current?.stop();
  }, []);

  function stopRecording() {
    recRef.current?.stop();
    recRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setRecording(false);
  }

  function startRecording() {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError("Voice notes aren't supported in this browser. Please type your explanation.");
      return;
    }
    setError(null);
    const rec = new Ctor();
    rec.lang = typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let text = "";
      for (let i = 0; i < ev.results.length; i++) text += ev.results[i][0]?.transcript ?? "";
      setRaw(text.trim());
      setEdited(text.trim());
    };
    rec.onerror = () => setError("Couldn't hear that. You can edit the transcript or type instead.");
    rec.onend = () => setRecording(false);
    recRef.current = rec;
    setSeconds(0);
    setRecording(true);
    rec.start();
    timerRef.current = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= MAX_SECONDS) stopRecording();
        return s + 1;
      });
    }, 1000);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/v4/spot-checks", {
        method: "POST",
        body:
          mode === "voice"
            ? { spotCheckId, responseMode: "voice", rawTranscript: raw, editedTranscript: edited, durationSeconds: seconds }
            : { spotCheckId, responseMode: "typed", typedExplanation: typed },
      });
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const box: React.CSSProperties = { border: `1px solid ${C.line}`, borderRadius: 12, background: C.paper, color: C.ink };
  const tab = (active: boolean): React.CSSProperties => ({
    padding: "6px 12px",
    borderRadius: 10,
    border: `1px solid ${active ? C.ink : C.line}`,
    background: active ? C.lime : C.paper,
    color: C.ink,
    cursor: "pointer",
    fontWeight: 600,
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick spot check"
      style={{ position: "fixed", inset: 0, background: "rgba(16,43,43,0.45)", display: "grid", placeItems: "center", zIndex: 50, padding: 16 }}
    >
      <div style={{ ...box, width: "100%", maxWidth: 520, padding: 22, background: C.cream }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 20 }}>Quick spot check</h2>
        <p style={{ margin: "0 0 14px", fontSize: 14 }}>
          Explain in your own words how you got your answer{reason === "fast_solve" ? " (that was quick!)" : ""}. This never changes your grade.
        </p>

        {done ? (
          <div>
            <p role="status" style={{ color: C.moss, fontWeight: 600 }}>Thanks — your explanation was saved.</p>
            <button type="button" onClick={onClose} style={{ ...tab(true) }}>Continue</button>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <button type="button" style={tab(mode === "typed")} onClick={() => setMode("typed")}>Type 2–3 sentences</button>
              <button type="button" style={tab(mode === "voice")} onClick={() => setMode("voice")} disabled={!voiceSupported}>
                Voice note (45–60 s)
              </button>
            </div>

            {mode === "typed" && (
              <textarea
                aria-label="Your explanation"
                rows={4}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="First I… Then, because… So…"
                style={{ ...box, width: "100%", padding: 10, fontSize: 15 }}
              />
            )}

            {mode === "voice" && (
              <div>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <button
                    type="button"
                    onMouseDown={startRecording}
                    onMouseUp={stopRecording}
                    onTouchStart={startRecording}
                    onTouchEnd={stopRecording}
                    onKeyDown={(e) => { if (e.key === " " && !recording) startRecording(); }}
                    onKeyUp={(e) => { if (e.key === " ") stopRecording(); }}
                    style={{ ...tab(recording), background: recording ? C.coral : C.lime, color: recording ? C.paper : C.ink }}
                  >
                    {recording ? "Release to stop" : "Hold to talk"}
                  </button>
                  <span aria-live="polite">{seconds}s / {MAX_SECONDS}s</span>
                </div>
                {(raw || edited) && (
                  <label style={{ display: "block", marginTop: 10, fontSize: 14 }}>
                    Transcript (edit anything that was misheard)
                    <textarea
                      rows={3}
                      value={edited}
                      onChange={(e) => setEdited(e.target.value)}
                      style={{ ...box, width: "100%", padding: 10, marginTop: 4 }}
                    />
                  </label>
                )}
              </div>
            )}

            {error && <p role="alert" style={{ color: C.coral }}>{error}</p>}
            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <button type="button" disabled={busy || recording} onClick={submit} style={{ ...tab(true), background: C.ink, color: C.paper }}>
                Submit explanation
              </button>
              <button type="button" onClick={onClose} style={tab(false)}>Skip for now</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default SpotCheckModal;
