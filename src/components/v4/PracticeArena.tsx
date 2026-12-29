"use client";

/**
 * Algojua v4 Practice Arena: track/topic selector over the verified SymPy templates, MathLive answers,
 * optional Learn-Then-Prove walkthrough, the 3-part anti-gaming gate and 2-step coaching loop,
 * and random 1-in-4 spot checks.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import { MathLiveInput } from "./MathLiveInput";
import { ProofRubric } from "./ProofRubric";
import { NoviceWalkthrough } from "./NoviceWalkthrough";
import { SpotCheckModal } from "./SpotCheckModal";
import { MathText } from "./ReadinessCheckClient";

interface Template {
  id: string;
  syllabusCode: string;
  subject: string;
  topic: string;
  title: string;
  tier: string;
  methodTags: string[];
  isProof: boolean;
  trackTags: string[];
  unverifiedTrackTags: string[];
}

interface Variant {
  templateId: string;
  seed: number;
  topic: string;
  title: string;
  prompt: string;
  promptLatex: string;
  unit: string | null;
  methodTags: string[];
  isomorphicSeed: number;
  /** Optional signed token issued by the variant endpoint; echoed back on hint/attempt requests. */
  variantToken?: string;
}

interface ErrorLocalization {
  status: "all_equivalent" | "error_localized" | "parse_error" | "invalid_input";
  first_error_index: number | null;
  previous_step: string | null;
  broken_step: string | null;
  all_steps_equivalent: boolean;
  error_category?: string;
  extraneous_roots_introduced?: boolean;
  reason?: string;
  originalEq?: string;
  studentSteps?: string[];
}

interface TuneupOffer {
  targetTemplateId: string;
  targetTitle: string;
  prereqTemplateId: string;
  prereqTitle: string;
  copy: string;
  tuneupToken: string;
  workedExample: { seed: number; prompt: string; promptLatex: string; steps: string[]; finalAnswerLatex: string };
  freshSoloVariant: Variant;
  freshSoloVariantToken: string;
}

interface AttemptResult {
  submissionId: string;
  isCorrect: boolean;
  reason?: string;
  attemptNumber: number;
  masteryState: string;
  spotCheck: { id: string; reason: string } | null;
  soloOutcome: { solvedFreshSolo: boolean } | null;
  freshSeed: number;
  isFirstAttemptOnTopic: boolean;
  /** v5.1 Sprint 2: optional 1-hop prerequisite tune-up offer after 2 recent failures on this template. */
  tuneupOffer?: TuneupOffer;
  /** v5.1 Sprint 2: the learner already passed a tune-up for this template; offer its walkthrough instead. */
  tuneupFallback?: "walkthrough";
}

const TRACKS: { slug: string; label: string }[] = [
  { slug: "", label: "All tracks" },
  { slug: "nesa-s6", label: "NESA S6" },
  { slug: "igcse-0580", label: "IGCSE 0580" },
  { slug: "ib-aa-sl", label: "IB AA SL" },
  { slug: "university-stem", label: "University STEM" },
  { slug: "quant-finance", label: "Quantitative finance" },
  { slug: "accounting-ratios", label: "Accounting ratios" },
];

const C = { paper: "#fffefa", cream: "#f6f5ed", ink: "#102b2b", lime: "#d5f07b", moss: "#4f784f", coral: "#e06a4e", line: "#d8dfd5" };
const MIN_THINK = 45;

const card: React.CSSProperties = { background: C.paper, border: `1px solid ${C.line}`, borderRadius: 16, padding: 18, color: C.ink };
const button = (kind: "primary" | "ghost" | "lime" = "primary"): React.CSSProperties => ({
  height: 40,
  padding: "0 16px",
  borderRadius: 12,
  border: kind === "ghost" ? `1px solid ${C.line}` : "none",
  background: kind === "primary" ? C.ink : kind === "lime" ? C.lime : C.paper,
  color: kind === "primary" ? C.paper : C.ink,
  fontWeight: 700,
  cursor: "pointer",
});

/** Stack the topic list above the problem on narrow screens; keep the 2-column layout from 768px up. */
const PRACTICE_ARENA_CSS = `
.practice-arena .step-check { max-width: 100%; min-width: 0; }
.practice-arena .post-miss-actions button, .practice-arena .tuneup-offer button { max-width: 100%; white-space: normal; height: auto; min-height: 40px; padding-top: 8px; padding-bottom: 8px; }
.practice-arena .tuneup-offer, .practice-arena .post-miss-actions { max-width: 100%; min-width: 0; overflow-wrap: anywhere; }
@media (max-width: 767px) {
  .practice-arena .post-miss-actions button, .practice-arena .tuneup-offer button { flex: 1 1 100%; }
}
.practice-arena .step-check ol { padding-left: 22px; margin: 8px 0 0; }
.practice-arena .step-check li { padding: 6px 8px; border-radius: 8px; margin-bottom: 4px; overflow-wrap: anywhere; }
.practice-arena .step-check textarea { display: block; width: 100%; max-width: 100%; box-sizing: border-box; }
.practice-arena-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; max-width: 100%; }
.practice-arena-item { min-width: 0; max-width: 100%; }
.practice-arena .practice-arena-math, .practice-arena section { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.practice-arena .katex-display { overflow-x: auto; overflow-y: hidden; max-width: 100%; }
.practice-arena math-field { max-width: 100%; }
@media (min-width: 768px) {
  .practice-arena-grid { grid-template-columns: minmax(220px, 300px) minmax(0, 1fr); }
}
`;

/** Bare LaTeX answers (e.g. "\\frac{1}{2}") get $...$ so KaTeX renders them; text with $...$ is left as is. */
function asMath(s: string): string {
  if (!s || s.includes("$")) return s;
  return /\\[a-zA-Z]+|[\^_{}]/.test(s) ? `$${s}$` : s;
}

const STATE_LABEL: Record<string, string> = {
  not_started: "Not started",
  practiced_with_help: "Practiced with help",
  verified_solo: "Verified solo (proctored)",
};

export function PracticeArena({ initialTemplate, initialTrack }: { initialTemplate?: string; initialTrack?: string }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [track, setTrack] = useState(initialTrack ?? "");
  const [selected, setSelected] = useState<string | null>(initialTemplate ?? null);
  const [variant, setVariant] = useState<Variant | null>(null);
  const [answer, setAnswer] = useState("");
  const [wrongCount, setWrongCount] = useState(0);
  const [methodTag, setMethodTag] = useState("");
  const [why, setWhy] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [worked, setWorked] = useState<{ prompt: string; promptLatex?: string; steps: string[]; finalAnswerLatex: string } | null>(null);
  const [intervention, setIntervention] = useState<"none" | "hint" | "worked_example" | "walkthrough">("none");
  const [walkthroughViewed, setWalkthroughViewed] = useState(false);
  /** Server-signed proof that help (hint, worked example or walkthrough) was delivered; sent with the attempt. */
  const [interventionToken, setInterventionToken] = useState<string | null>(null);
  const [showWalkthrough, setShowWalkthrough] = useState(false);
  const [firstOnTopic, setFirstOnTopic] = useState(true);
  const [message, setMessage] = useState<{ tone: "ok" | "bad" | "info"; text: string } | null>(null);
  const [mastery, setMastery] = useState<string | null>(null);
  const [spot, setSpot] = useState<{ id: string; reason: string } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [solved, setSolved] = useState(false);
  const startedAt = useRef<number>(Date.now());
  /** v5.1 Sprint 1: optional "Check your steps" drawer shown after a wrong final answer. */
  const [stepsOpen, setStepsOpen] = useState(false);
  const [stepLines, setStepLines] = useState<[string, string]>(["", ""]);
  const [stepResult, setStepResult] = useState<{ localization: ErrorLocalization; nudge: string | null } | null>(null);
  const [stepBusy, setStepBusy] = useState(false);
  /** v5.1 Sprint 2: optional prerequisite tune-up. */
  const [tuneupOffer, setTuneupOffer] = useState<TuneupOffer | null>(null);
  const [tuneupFallback, setTuneupFallback] = useState(false);
  const [tuneup, setTuneup] = useState<{
    offer: TuneupOffer;
    step: "example" | "solo" | "returning";
    answer: string;
    note: string | null;
    returnToken: string | null;
  } | null>(null);
  /** Token linking the return attempt on B to the tune-up solo on A. */
  const [returnTuneupToken, setReturnTuneupToken] = useState<string | null>(null);

  useEffect(() => {
    api<{ templates: Template[] }>(`/api/v4/templates${track ? `?track=${encodeURIComponent(track)}` : ""}`)
      .then((r) => setTemplates(r.templates.filter((t) => t.tier !== "personal_upload")))
      .catch((e: Error) => setMessage({ tone: "bad", text: e.message }));
  }, [track]);

  const loadVariant = useCallback(async (templateId: string, seed?: number) => {
    const r = await api<{ variant: Variant }>(
      `/api/v4/templates/${encodeURIComponent(templateId)}/variant${seed !== undefined ? `?seed=${seed}` : ""}`,
    );
    setVariant(r.variant);
    setAnswer("");
    setWrongCount(0);
    setHint(null);
    setWorked(null);
    setMessage(null);
    setSolved(false);
    setMethodTag("");
    setWhy("");
    setStepsOpen(false);
    setStepLines(["", ""]);
    setStepResult(null);
    setTuneupOffer(null);
    setTuneupFallback(false);
    startedAt.current = Date.now();
    setElapsed(0);
  }, []);

  useEffect(() => {
    if (!selected) return;
    // Loading the first problem for the chosen topic is a sync with the server, not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadVariant(selected, 1 + Math.floor(Math.random() * 100000)).catch((e: Error) => setMessage({ tone: "bad", text: e.message }));
  }, [selected, loadVariant]);

  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const current = useMemo(() => templates.find((t) => t.id === selected) ?? null, [templates, selected]);

  async function submit() {
    if (!variant || !answer.trim() || busy) return;
    setBusy(true);
    try {
      const durationMs = Date.now() - startedAt.current;
      const r = await api<AttemptResult>("/api/v4/attempts", {
        method: "POST",
        body: {
          templateId: variant.templateId,
          seed: variant.seed,
          submittedLatex: answer,
          methodTag: methodTag || undefined,
          thinkSeconds: Math.floor(durationMs / 1000),
          durationMs,
          trackTag: track || undefined,
          walkthroughViewed,
          intervention,
          variantToken: variant.variantToken,
          interventionToken: interventionToken ?? undefined,
          tuneupToken: returnTuneupToken ?? undefined,
        },
      });
      setMastery(r.masteryState);
      if (returnTuneupToken) setReturnTuneupToken(null);
      if (r.tuneupOffer) setTuneupOffer(r.tuneupOffer);
      if (r.tuneupFallback === "walkthrough") setTuneupFallback(true);
      // The walkthrough only "helps" the first fresh solo problem that follows it. Once that problem has
      // been submitted, later independent problems on this topic are logged without the walkthrough.
      if (walkthroughViewed) {
        setWalkthroughViewed(false);
        if (intervention === "walkthrough") {
          setIntervention("none");
          setInterventionToken(null);
        }
      }
      // A worked example moves the learner to a fresh problem with intervention reset to "none" on the
      // client; its token must still reach that one fresh solo attempt, and is cleared once it is submitted.
      if (intervention === "none" && interventionToken) setInterventionToken(null);
      if (r.isFirstAttemptOnTopic) setFirstOnTopic(true);
      if (r.isCorrect) {
        setSolved(true);
        setMessage({
          tone: "ok",
          text: r.soloOutcome
            ? "Correct — and you solved a fresh problem after the help. That's the goal."
            : "Correct.",
        });
        if (r.spotCheck) setSpot(r.spotCheck);
      } else {
        const n = wrongCount + 1;
        setWrongCount(n);
        setMessage({
          tone: "bad",
          text: "Not quite yet — that's part of learning. Pick the help that suits you: a quick nudge, a check of your steps, or a walkthrough of a similar example.",
        });
      }
    } catch (e) {
      setMessage({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function askHelp(stuck: boolean) {
    if (!variant) return;
    setBusy(true);
    try {
      const r = await api<{
        action: string;
        hint?: string;
        workedExample?: { prompt: string; steps: string[]; finalAnswerLatex: string };
        freshSeed?: number;
        interventionToken?: string;
      }>("/api/v4/coaching/hint", {
        method: "POST",
        body: {
          templateId: variant.templateId,
          seed: variant.seed,
          stuck,
          methodTag: methodTag || undefined,
          whyExplanation: why || undefined,
          thinkSeconds: elapsed,
          variantToken: variant.variantToken,
        },
      });
      if (r.interventionToken) setInterventionToken(r.interventionToken);
      if (r.action === "give_socratic_hint" && r.hint) {
        setHint(r.hint);
        setIntervention("hint");
      } else if (r.workedExample) {
        setWorked(r.workedExample);
        setIntervention("worked_example");
      }
    } catch (e) {
      setMessage({ tone: "info", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  /** v5.1 polish: 1-click supportive Socratic nudge right after a miss. */
  async function getQuickNudge() {
    if (!variant || busy) return;
    setBusy(true);
    try {
      const r = await api<{ action: string; hint?: string; interventionToken?: string }>("/api/v4/coaching/hint", {
        method: "POST",
        body: { templateId: variant.templateId, seed: variant.seed, quickNudge: true, variantToken: variant.variantToken },
      });
      if (r.hint) {
        setHint(r.hint);
        if (r.interventionToken) setInterventionToken(r.interventionToken);
        if (intervention === "none") setIntervention("hint");
      }
    } catch (e) {
      setMessage({ tone: "info", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  /** v5.1 polish: short faded worked example of a similar problem, available right after a miss. */
  async function walkThroughSimilar() {
    if (!variant || busy) return;
    setBusy(true);
    try {
      const r = await api<{
        workedExample?: { prompt: string; promptLatex?: string; steps: string[]; finalAnswerLatex: string };
        interventionToken?: string;
      }>("/api/v4/coaching/hint", {
        method: "POST",
        body: { templateId: variant.templateId, seed: variant.seed, requestWorkedExample: true, variantToken: variant.variantToken },
      });
      if (r.workedExample) {
        setWorked(r.workedExample);
        setIntervention("worked_example");
        if (r.interventionToken) setInterventionToken(r.interventionToken);
      }
    } catch (e) {
      setMessage({ tone: "info", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function pinpointMistake() {
    if (!variant || stepBusy) return;
    const lines = stepLines.map((l) => l.trim()).filter(Boolean).slice(0, 2);
    if (lines.length === 0) {
      setMessage({ tone: "info", text: "Write at least one intermediate line you worked out." });
      return;
    }
    setStepBusy(true);
    try {
      const r = await api<{ action: string; hint?: string; errorLocalization?: ErrorLocalization; interventionToken?: string }>(
        "/api/v4/coaching/hint",
        {
          method: "POST",
          body: {
            templateId: variant.templateId,
            seed: variant.seed,
            intermediateSteps: lines,
            variantToken: variant.variantToken,
          },
        },
      );
      if (r.errorLocalization) {
        setStepResult({ localization: r.errorLocalization, nudge: r.hint ?? null });
        if (r.interventionToken) setInterventionToken(r.interventionToken);
        setIntervention("hint");
      } else {
        setMessage({ tone: "info", text: "Step checking is not available right now." });
      }
    } catch (e) {
      setMessage({ tone: "info", text: (e as Error).message });
    } finally {
      setStepBusy(false);
    }
  }

  function freshSolo() {
    if (!variant || !selected) return;
    const keep = intervention;
    // A walkthrough carries over only to the fresh solo problem right after it, and only until that
    // problem has been submitted. Moving on to the next fresh problem always starts unhelped.
    const carryWalkthrough = keep === "walkthrough" && walkthroughViewed && !solved;
    if (!carryWalkthrough) setWalkthroughViewed(false);
    loadVariant(selected, variant.seed === variant.isomorphicSeed ? variant.seed + 1 : freshFrom(variant)).then(() => {
      setIntervention(carryWalkthrough ? "walkthrough" : "none");
      // Keep a worked-example token for the fresh solo problem that follows it; clear it otherwise.
      const carryWorkedExample = keep === "worked_example" && !solved;
      if (!carryWalkthrough && !carryWorkedExample) setInterventionToken(null);
    });
  }

  async function skipTuneup() {
    const offer = tuneupOffer;
    setTuneupOffer(null);
    if (!offer) return;
    try {
      await api("/api/v4/tuneup", { method: "POST", body: { action: "skip", templateId: offer.targetTemplateId } });
    } catch {
      /* dismissing is local; the server cooldown is best-effort */
    }
  }

  async function submitTuneupSolo() {
    if (!tuneup || tuneup.step !== "solo" || !tuneup.answer.trim() || busy) return;
    setBusy(true);
    try {
      const solo = tuneup.offer.freshSoloVariant;
      const g = await api<{ isCorrect: boolean; tuneupPassed?: boolean }>("/api/v4/grade", {
        method: "POST",
        body: {
          templateId: tuneup.offer.prereqTemplateId,
          seed: solo.seed,
          submittedLatex: tuneup.answer,
          flow: "micro_repair",
          tuneupToken: tuneup.offer.tuneupToken,
        },
      });
      // Max 1 hop: a missed solo on the prerequisite never chains to another tune-up; go back to a fresh B.
      const ret = await api<{ seed: number; variant: Variant; interventionToken: string; variantToken: string }>("/api/v4/tuneup", {
        method: "POST",
        body: { action: "complete_return", tuneupToken: tuneup.offer.tuneupToken },
      });
      const target = tuneup.offer.targetTemplateId;
      const passed = g.tuneupPassed ?? g.isCorrect;
      setTuneup(null);
      setSelected(target);
      await loadVariant(target, ret.seed);
      setReturnTuneupToken(ret.interventionToken ?? tuneup.offer.tuneupToken);
      setMessage({
        tone: "info",
        text: passed
          ? `Nice work on the tune-up. Now try a fresh ${tuneup.offer.targetTitle}.`
          : `Now try a fresh ${tuneup.offer.targetTitle}.`,
      });
    } catch (e) {
      setTuneup((t) => (t ? { ...t, note: (e as Error).message } : t));
    } finally {
      setBusy(false);
    }
  }

  function freshFrom(v: Variant) {
    let next = (v.seed * 1103515245 + 12345) % 2147483647;
    if (next === v.seed || next === v.isomorphicSeed) next = (next + 7919) % 2147483647;
    return next;
  }

  return (
    <div className="practice-arena" style={{ background: C.cream, color: C.ink, minHeight: "100%", padding: 4, maxWidth: "100%", overflowX: "clip" }}>
      <style>{PRACTICE_ARENA_CSS}</style>
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 26 }}>Practice Arena</h1>
        <p style={{ margin: "4px 0 0", opacity: 0.75 }}>
          Solve on paper, enter your answer, and prove it on a fresh problem. Self-tested, not proctored.
        </p>
      </header>

      <div className="practice-arena-grid">
        <aside className="practice-arena-item" style={card}>
          <label style={{ fontWeight: 600, fontSize: 14 }}>
            Track
            <select
              value={track}
              onChange={(e) => setTrack(e.target.value)}
              style={{ display: "block", width: "100%", marginTop: 6, height: 38, borderRadius: 10, border: `1px solid ${C.line}`, background: C.paper }}
            >
              {TRACKS.map((t) => (
                <option key={t.slug} value={t.slug}>{t.label}</option>
              ))}
            </select>
          </label>
          <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0", maxHeight: 520, overflowY: "auto" }}>
            {templates.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => {
                    setIntervention("none");
                    setInterventionToken(null);
                    setWalkthroughViewed(false);
                    setShowWalkthrough(false);
                    setFirstOnTopic(true);
                    setTuneup(null);
                    setReturnTuneupToken(null);
                    setSelected(t.id);
                  }}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 10px",
                    marginBottom: 4,
                    borderRadius: 10,
                    border: "none",
                    background: selected === t.id ? C.lime : "transparent",
                    color: C.ink,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{t.title}</div>
                  <div style={{ fontSize: 12, opacity: 0.7 }}>{t.topic}</div>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <main className="practice-arena-item" style={{ display: "grid", gap: 14, gridTemplateColumns: "minmax(0, 1fr)" }}>
          {!selected && <div style={card}>Choose a topic to start practising.</div>}

          {selected && showWalkthrough && variant && (
            <NoviceWalkthrough
              templateId={selected}
              seed={variant.seed}
              onSkip={() => setShowWalkthrough(false)}
              onDone={(token) => {
                setShowWalkthrough(false);
                setWalkthroughViewed(true);
                setInterventionToken(token ?? null);
                const next = freshFrom(variant);
                loadVariant(selected, next).then(() => setIntervention("walkthrough"));
              }}
            />
          )}

          {selected && tuneup && (
            <section className="practice-arena-math tuneup-flow" style={{ ...card, minWidth: 0, maxWidth: "100%", border: `2px solid ${C.moss}` }}>
              <div style={{ fontSize: 13, color: C.moss, fontWeight: 700 }}>2-min tune-up · {tuneup.offer.prereqTitle}</div>
              {tuneup.step === "example" && (
                <>
                  <h2 style={{ margin: "4px 0 8px", fontSize: 20 }}>Worked example</h2>
                  <p><MathText text={tuneup.offer.workedExample.promptLatex || tuneup.offer.workedExample.prompt} /></p>
                  <ol style={{ paddingLeft: 20 }}>
                    {tuneup.offer.workedExample.steps.map((st, i) => <li key={i}><MathText text={st} /></li>)}
                  </ol>
                  <p><strong>Answer:</strong> <MathText text={asMath(tuneup.offer.workedExample.finalAnswerLatex)} /></p>
                  <button type="button" style={button("lime")} onClick={() => setTuneup({ ...tuneup, step: "solo", answer: "", note: null })}>
                    Got it — try 1 quick solo
                  </button>
                </>
              )}
              {tuneup.step === "solo" && (
                <>
                  <h2 style={{ margin: "4px 0 8px", fontSize: 20 }}>1 quick solo on {tuneup.offer.prereqTitle}</h2>
                  <p style={{ background: C.cream, padding: 14, borderRadius: 12, fontSize: 17 }}>
                    {tuneup.offer.freshSoloVariant.prompt}
                  </p>
                  <MathLiveInput
                    value={tuneup.answer}
                    onChange={(v) => setTuneup((t) => (t ? { ...t, answer: v } : t))}
                    onSubmit={submitTuneupSolo}
                    unit={tuneup.offer.freshSoloVariant.unit ?? undefined}
                  />
                  <button
                    type="button"
                    style={{ ...button("primary"), marginTop: 12 }}
                    disabled={busy || !tuneup.answer.trim()}
                    onClick={submitTuneupSolo}
                  >
                    Check and return
                  </button>
                  {tuneup.note && <p role="status" style={{ color: C.coral, fontWeight: 600 }}>{tuneup.note}</p>}
                </>
              )}
            </section>
          )}

          {selected && !showWalkthrough && !tuneup && variant && (
            <section className="practice-arena-math" style={{ ...card, minWidth: 0, maxWidth: "100%" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 13, opacity: 0.7 }}>{variant.topic}</div>
                  <h2 style={{ margin: "2px 0 0", fontSize: 20 }}>{variant.title}</h2>
                </div>
                <div style={{ fontSize: 13, opacity: 0.75 }}>
                  Thinking: {elapsed}s{mastery ? ` · ${STATE_LABEL[mastery] ?? mastery}` : ""}
                </div>
              </div>

              {firstOnTopic && !walkthroughViewed && wrongCount === 0 && !solved && intervention === "none" && (
                <button
                  type="button"
                  onClick={() => setShowWalkthrough(true)}
                  style={{ ...button("lime"), marginTop: 12 }}
                >
                  I&apos;m new to this / show me the method
                </button>
              )}
              {walkthroughViewed && (
                <p style={{ fontSize: 13, color: C.moss, marginBottom: 0 }}>Walkthrough done — this is your fresh solo problem.</p>
              )}

              <p style={{ background: C.cream, padding: 14, borderRadius: 12, fontSize: 17, marginTop: 14 }}>{variant.prompt}</p>

              <MathLiveInput
                value={answer}
                onChange={setAnswer}
                onSubmit={submit}
                unit={variant.unit ?? undefined}
                disabled={solved || !!worked}
              />

              {current?.isProof && (
                <div style={{ marginTop: 12 }}>
                  <ProofRubric />
                </div>
              )}

              <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                {!solved && !worked && (
                  <button type="button" style={button("primary")} disabled={busy || !answer.trim()} onClick={submit}>
                    Check answer
                  </button>
                )}
                {!solved && !worked && elapsed >= MIN_THINK && (
                  <button type="button" style={button("ghost")} disabled={busy} onClick={() => askHelp(true)}>
                    I&apos;m stuck
                  </button>
                )}
                {(solved || worked) && (
                  <button type="button" style={button("lime")} onClick={freshSolo}>
                    {worked ? "Now solve a fresh problem solo" : "Next fresh problem"}
                  </button>
                )}
              </div>

              {message && (
                <p role="status" style={{ fontWeight: 600, color: message.tone === "ok" ? C.moss : message.tone === "bad" ? C.coral : C.ink }}>
                  {message.text}
                </p>
              )}

              {tuneupOffer && !solved && (
                <div
                  className="tuneup-offer"
                  role="region"
                  aria-label="Optional prerequisite tune-up"
                  style={{ background: C.paper, border: `1px solid ${C.moss}`, borderLeft: `6px solid ${C.lime}`, borderRadius: 12, padding: 14, marginTop: 12, color: C.ink }}
                >
                  <p style={{ margin: 0, fontWeight: 600 }}>{tuneupOffer.copy}</p>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
                    <button
                      type="button"
                      style={button("lime")}
                      onClick={() => {
                        setTuneup({ offer: tuneupOffer, step: "example", answer: "", note: null, returnToken: null });
                        setTuneupOffer(null);
                      }}
                    >
                      Start 2-min tune-up
                    </button>
                    <button type="button" style={button("ghost")} onClick={skipTuneup}>
                      Skip
                    </button>
                  </div>
                </div>
              )}

              {tuneupFallback && !solved && (
                <div
                  className="tuneup-fallback"
                  style={{ background: C.paper, border: `1px solid ${C.moss}`, borderRadius: 12, padding: 14, marginTop: 12 }}
                >
                  <p style={{ margin: 0 }}>Want to revisit the method? The walkthrough for {variant.title} is here when you want it.</p>
                  <button
                    type="button"
                    style={{ ...button("ghost"), marginTop: 10 }}
                    onClick={() => {
                      setTuneupFallback(false);
                      setShowWalkthrough(true);
                    }}
                  >
                    See the walkthrough
                  </button>
                </div>
              )}

              {!solved && wrongCount >= 1 && !worked && (
                <div
                  className="post-miss-actions"
                  role="group"
                  aria-label="Help after a miss"
                  style={{ borderTop: `1px solid ${C.line}`, marginTop: 12, paddingTop: 12 }}
                >
                  <p style={{ margin: "0 0 8px", fontWeight: 600, fontSize: 14 }}>Choose the help that suits you</p>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    {!hint && (
                      <button type="button" style={button("lime")} disabled={busy} onClick={getQuickNudge}>
                        Get a quick nudge
                      </button>
                    )}
                    {!stepsOpen && (
                      <button type="button" style={button("ghost")} onClick={() => setStepsOpen(true)}>
                        Check your steps (1–2 lines)
                      </button>
                    )}
                    <button type="button" style={button("ghost")} disabled={busy} onClick={walkThroughSimilar}>
                      Walk through a similar example
                    </button>
                  </div>
                </div>
              )}

              {!solved && wrongCount === 1 && !hint && (
                <details style={{ borderTop: `1px solid ${C.line}`, marginTop: 12, paddingTop: 12 }}>
                  <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14 }}>Prefer a hint tailored to your reasoning? (optional)</summary>
                  <label style={{ display: "block", fontWeight: 600, fontSize: 14, marginTop: 10 }}>
                    Which method did you use?
                    <select
                      value={methodTag}
                      onChange={(e) => setMethodTag(e.target.value)}
                      style={{ display: "block", marginTop: 6, height: 38, borderRadius: 10, border: `1px solid ${C.line}`, background: C.paper, minWidth: 0, maxWidth: "100%", width: "100%" }}
                    >
                      <option value="">Choose a method…</option>
                      {variant.methodTags.map((m) => (
                        <option key={m} value={m}>{m.replace(/_/g, " ")}</option>
                      ))}
                      <option value="other">Other / not sure</option>
                    </select>
                  </label>
                  <label style={{ display: "block", fontWeight: 600, fontSize: 14, marginTop: 10 }}>
                    Why did that step work? (at least 10 words)
                    <textarea
                      rows={3}
                      value={why}
                      onChange={(e) => setWhy(e.target.value)}
                      style={{ display: "block", width: "100%", marginTop: 6, borderRadius: 10, border: `1px solid ${C.line}`, padding: 8 }}
                    />
                  </label>
                  <button type="button" style={{ ...button("ghost"), marginTop: 10 }} disabled={busy} onClick={() => askHelp(false)}>
                    Get one hint
                  </button>
                </details>
              )}

              {!solved && wrongCount >= 1 && !worked && (
                <div className="step-check" style={{ borderTop: `1px solid ${C.line}`, marginTop: 12, paddingTop: 12 }}>
                  {stepsOpen && (
                    <div style={{ background: C.paper, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>Check your steps (1–2 lines)</div>
                      <p style={{ fontSize: 13, opacity: 0.75, margin: "4px 0 8px" }}>
                        Type the intermediate lines you wrote, in order. We find the first line that stops matching the problem.
                      </p>
                      {[0, 1].map((i) => (
                        <label key={i} style={{ display: "block", fontSize: 13, fontWeight: 600, marginTop: 6 }}>
                          Step {i + 1}{i === 1 ? " (optional)" : ""}
                          <textarea
                            rows={1}
                            maxLength={200}
                            value={stepLines[i]}
                            onChange={(e) => {
                              const v = e.target.value;
                              setStepLines((prev) => (i === 0 ? [v, prev[1]] : [prev[0], v]));
                            }}
                            placeholder={i === 0 ? "e.g. 2x = 12" : "e.g. x = 6"}
                            style={{ marginTop: 4, borderRadius: 10, border: `1px solid ${C.line}`, padding: 8, fontFamily: "inherit" }}
                          />
                        </label>
                      ))}
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                        <button
                          type="button"
                          style={button("primary")}
                          disabled={stepBusy || !stepLines.some((l) => l.trim())}
                          onClick={pinpointMistake}
                        >
                          Pinpoint my mistake
                        </button>
                        <button type="button" style={button("ghost")} onClick={() => setStepsOpen(false)}>
                          Hide
                        </button>
                      </div>

                      {stepResult && (
                        <div style={{ marginTop: 12 }}>
                          <ol>
                            {stepResult.localization.originalEq && (
                              <li style={{ background: C.cream }}>
                                <span style={{ fontSize: 12, opacity: 0.7 }}>Start: </span>
                                <MathText text={asMath(stepResult.localization.originalEq)} />
                              </li>
                            )}
                            {(stepResult.localization.studentSteps ?? []).map((line, i) => {
                              const broken =
                                (stepResult.localization.status === "error_localized" || stepResult.localization.status === "parse_error") &&
                                stepResult.localization.first_error_index === i;
                              return (
                                <li
                                  key={i}
                                  aria-label={broken ? `Step ${i + 1}, first mistake` : `Step ${i + 1}`}
                                  style={{
                                    background: broken ? "rgba(224, 106, 78, 0.14)" : C.cream,
                                    border: broken ? `2px solid ${C.coral}` : "2px solid transparent",
                                    color: C.ink,
                                  }}
                                >
                                  <MathText text={asMath(line)} />
                                  {broken && (
                                    <strong style={{ color: C.coral, marginLeft: 8, fontSize: 12 }}>← first step that breaks</strong>
                                  )}
                                </li>
                              );
                            })}
                          </ol>
                          <p style={{ fontSize: 13, margin: "6px 0 0", color: stepResult.localization.all_steps_equivalent ? C.moss : C.coral }}>
                            {stepResult.localization.all_steps_equivalent
                              ? stepResult.localization.extraneous_roots_introduced
                                ? "Your steps are valid, but check any candidate solutions back in the original equation."
                                : "Your intermediate steps match the original problem."
                              : stepResult.localization.error_category === "sign_error"
                                ? "Check the signs when moving or combining terms in this step."
                                : stepResult.localization.error_category === "arithmetic_error"
                                  ? "Check the arithmetic between this line and the previous line."
                                  : stepResult.localization.error_category === "parse_error"
                                    ? "This line could not be read as maths. Rewrite it clearly."
                                    : "This step is not algebraically equivalent to the previous line."}
                          </p>
                          {stepResult.nudge && (
                            <div style={{ background: C.lime, borderRadius: 12, padding: 12, marginTop: 8 }}>
                              <strong>Nudge: </strong>{stepResult.nudge}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {hint && (
                <div style={{ background: C.lime, borderRadius: 12, padding: 12, marginTop: 12 }}>
                  <strong>Hint: </strong>{hint}
                </div>
              )}

              {worked && (
                <div style={{ border: `1px solid ${C.moss}`, borderRadius: 12, padding: 12, marginTop: 12 }}>
                  <strong>Worked example (different numbers)</strong>
                  <p><MathText text={worked.promptLatex || worked.prompt} /></p>
                  <ol style={{ paddingLeft: 20 }}>{worked.steps.map((s, i) => <li key={i}><MathText text={s} /></li>)}</ol>
                  <p><strong>Answer:</strong> <MathText text={asMath(worked.finalAnswerLatex)} /></p>
                  <p style={{ fontSize: 13 }}>Study it, then solve a fresh problem on your own.</p>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {spot && <SpotCheckModal spotCheckId={spot.id} reason={spot.reason} onClose={() => setSpot(null)} />}
    </div>
  );
}

export default PracticeArena;
