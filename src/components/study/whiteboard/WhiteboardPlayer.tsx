"use client";
import {
  Captions,
  CaptionsOff,
  Check,
  Hand,
  Info,
  Maximize2,
  Minimize2,
  MessageCircleQuestion,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  SendHorizontal,
  SkipForward,
  SlidersHorizontal,
  UserRound,
  UserRoundX,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import type { z } from "zod";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { estimateSpeechMs, speechSupported, splitForSpeech, stopAll, unlockSpeech } from "@/lib/client/speech";
import { onVoiceStatus, prepareVoiceAhead, speakWithVoice, testVoice, unlockVoice, voiceStatus, type VoiceStatus } from "@/lib/client/voice";
import { whiteboardStepSchema, type CheckQuestion, type whiteboardSchema } from "@/lib/study/schemas";
import { Button, cn, ErrorNote, Pages } from "@/components/ui";
import { Avatar } from "../Avatar";
import type { StudyViewProps } from "../types";
import { BOARD_CSS, BoardItem, SectionTitle, type MarkSpec, type Timing } from "./Elements";
import { LessonEngine, resolveMarkTarget, visibleCheckKeys, splitWords, startsSection, whyNotText, wordAt, type Beat, type LessonState, type Narrator, type WhiteboardContent } from "./lesson";

type Content = z.infer<typeof whiteboardSchema>;

const SPEEDS = [0.75, 1, 1.25, 1.5] as const;

// The tutor's voice: the server's voice (Gemini) when set up, otherwise the device's own voice.
const narrator: Narrator = {
  speak: (text, o) => speakWithVoice(text, { rate: o.rate, muted: o.muted, full: o.full, from: o.from, onBoundary: o.onBoundary, onStart: o.onStart, onEnd: o.onEnd }),
  estimate: (text, rate) => estimateSpeechMs(text, rate),
};

export function WhiteboardView(props: StudyViewProps<Content>) {
  // A new engine whenever the lesson itself changes (e.g. after a lecturer edits it).
  return <Player key={`${props.set.id}:${props.set.updatedAt}`} {...props} />;
}

/* ------------------------------------------------------------------ */
/* small hooks                                                         */
/* ------------------------------------------------------------------ */

const noopSubscribe = () => () => {};

function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : false),
    () => false,
  );
}

function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(min-width: 1024px)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(min-width: 1024px)").matches,
    () => false,
  );
}

// Any browser that plays audio can hear the server voice; the device voice is the fallback.
const canHear = () => speechSupported() || typeof Audio !== "undefined";
function useCanSpeak() {
  return useSyncExternalStore(noopSubscribe, canHear, () => true);
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => setWidth(Math.round(e[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function getRecognition(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function useCanListen() {
  return useSyncExternalStore(noopSubscribe, () => !!getRecognition(), () => false);
}

/* ------------------------------------------------------------------ */
/* Player                                                              */
/* ------------------------------------------------------------------ */

function Player({ set, content, onJump, onOpenTool }: StudyViewProps<Content>) {
  const [engine] = useState(
    () =>
      new LessonEngine(content as WhiteboardContent, {
        narrator,
        ask: async (input, signal) => {
          const res = await fetch(`/api/study-sets/${set.id}/ask`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
            credentials: "same-origin",
            signal,
          });
          const data = (await res.json().catch(() => ({}))) as { steps?: unknown[]; error?: string };
          if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
          const steps = (data.steps ?? []).flatMap((s) => {
            const p = whiteboardStepSchema.safeParse(s);
            return p.success ? [p.data] : [];
          });
          return { steps };
        },
        onLabResult: ({ step, outcome }) => {
          void fetch(`/api/study-sets/${set.id}/lab`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ step, ...outcome }),
            credentials: "same-origin",
            keepalive: true,
          }).then((r) => r.text()).catch(() => undefined);
        },
        onCheckAnswer: ({ step, choice }) => {
          void fetch(`/api/study-sets/${set.id}/check`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ step, choice }),
            credentials: "same-origin",
            keepalive: true,
          }).then((r) => r.text()).catch(() => undefined);
        },
      }),
  );
  const st = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
  const reduced = useReducedMotion();
  const canSpeak = useCanSpeak();
  const [captions, setCaptions] = useState(true);
  const [showAvatar, setShowAvatar] = useState(true);
  const [askOpen, setAskOpen] = useState(false);
  const [panel, setPanel] = useState<null | "outline" | "more">(null);
  const [focus, setFocus] = useState(false);
  const native = useRef(false);
  const askInput = useRef<HTMLInputElement>(null);
  const wide = useWide();
  const rootRef = useRef<HTMLDivElement>(null);

  // Full-screen lesson: the browser's full screen where allowed, otherwise a layer over the whole window (iPhone).
  const enterFocus = useCallback(() => {
    setFocus(true);
    const el = rootRef.current;
    if (el && document.fullscreenEnabled && !document.fullscreenElement) {
      el.requestFullscreen({ navigationUI: "hide" }).then(
        () => (native.current = true),
        () => (native.current = false),
      );
    }
  }, []);
  const exitFocus = useCallback(() => {
    setFocus(false);
    if (native.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    native.current = false;
  }, []);
  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement && native.current) {
        native.current = false;
        setFocus(false);
      }
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  useEffect(() => {
    if (!focus) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [focus]);

  useEffect(() => engine.setReducedMotion(reduced), [engine, reduced]);
  // Get the voice ready for the next steps while this one plays, a few at a time (one request for several steps),
  // so the tutor doesn't pause between steps. Before the lesson starts that is the first step alone, so the tutor
  // speaks as soon as Start is pressed; the steps after it follow straight away.
  const upcoming = !st.sound
    ? ""
    : st.status === "intro"
      ? (st.beats[0]?.say ?? "")
      : st.beats
          .slice(Math.max(0, st.idx) + (st.idx === 0 ? 0 : 1), st.idx + 7)
          .map((b) => b.say)
          .filter(Boolean)
          .join("\u0000");
  useEffect(() => {
    if (upcoming) prepareVoiceAhead(upcoming.split("\u0000"));
  }, [upcoming]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") engine.pause();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      engine.dispose();
      stopAll();
    };
  }, [engine]);

  const offline = !!(content as Content & { offline?: boolean }).offline || !!set.content?.offline;
  const titles = engine.sectionTitles;
  // A "next step" links to one part (or a specific lab beat) with ?set=<this lesson>&section=<part>[&step=s<part>-<idx>].
  const search = useSearchParams();
  const forThisSet = search?.get("set") === set.id;
  const asked = forThisSet ? Number(search?.get("section")) : 0;
  const askedStep = forThisSet ? search?.get("step") ?? "" : "";
  const matchedStep = /^s\d+-\d+$/.test(askedStep) ? askedStep : undefined;
  const parsedStep = matchedStep
    ? (() => {
        const [secIdx, stepIdx] = matchedStep.slice(1).split("-").map(Number);
        const target = content.sections[secIdx]?.steps?.[stepIdx];
        return target ? { key: matchedStep, section: secIdx, isLab: Boolean(target.lab) } : undefined;
      })()
    : undefined;
  const fromStep = parsedStep?.key;
  const fromSection = parsedStep ? parsedStep.section : Number.isInteger(asked) && asked >= 0 && asked < content.sections.length ? asked : 0;
  const beat: Beat | undefined = st.beats[st.idx];
  const playing = st.status === "playing";
  const started = st.status !== "intro";

  const start = (section = 0, stepKey?: string) => {
    unlockSpeech();
    unlockVoice();
    enterFocus();
    engine.start(section, stepKey);
    rootRef.current?.focus({ preventScroll: true });
  };
  // "Raise your hand": the tutor stops talking straight away and the question box opens.
  const raiseHand = () => {
    engine.pause();
    stopAll();
    setAskOpen(true);
    requestAnimationFrame(() => askInput.current?.focus());
  };
  const sideAsk = focus && wide;
  const toggle = () => {
    unlockSpeech();
    unlockVoice();
    engine.toggle();
  };

  type KeyLike = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "preventDefault"> & { target: EventTarget | null };
  const onKeyDown = (e: KeyLike | ReactKeyboardEvent<HTMLDivElement>) => {
    const t = (e.target instanceof HTMLElement ? e.target : document.body) as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable='true']")) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (st.status === "waiting" && st.waiting?.kind === "check" && /^[1-4]$/.test(e.key)) {
      e.preventDefault();
      engine.answerCheck(Number(e.key) - 1);
    } else if (st.status === "waiting" && st.waiting?.kind === "confirm" && e.key === "Enter" && !t.closest("button, a")) {
      e.preventDefault();
      engine.continueLesson();
    } else if (e.key === " " || e.code === "Space") {
      if (t.closest("button, a")) return; // the focused button handles Space itself
      e.preventDefault();
      if (st.status === "intro") start(fromSection, fromStep);
      else if (st.status !== "waiting") toggle();
    } else if (e.key === "Escape" && focus && !native.current && !panel) {
      exitFocus();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      engine.next();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      engine.prev();
    } else if (e.key === "Escape" && panel) {
      setPanel(null);
    }
  };

  // Shortcuts keep working when focus falls back to the page (a pressed button disappears, a menu closes):
  // always in full screen, and otherwise when the student last tapped inside the lesson.
  const keyHandler = useRef(onKeyDown);
  useEffect(() => {
    keyHandler.current = onKeyDown;
  });
  useEffect(() => {
    if (!started) return;
    let lastInside = true;
    const onPointer = (e: PointerEvent) => {
      lastInside = !!rootRef.current?.contains(e.target as Node);
    };
    const onDocKey = (e: KeyboardEvent) => {
      const root = rootRef.current;
      const t = e.target as Node | null;
      if (!root || (t && root.contains(t))) return; // the lesson's own handler has it
      const onPage = !t || t === document.body || t === document.documentElement;
      if (!onPage || !(focus || lastInside)) return;
      keyHandler.current(e);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onDocKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onDocKey);
    };
  }, [started, focus]);

  const avatarMood = st.status === "asking" ? "thinking" : st.status === "done" || st.status === "intro" || st.status === "waiting" ? "happy" : "neutral";

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(
        "outline-none",
        focus
          ? "fixed inset-0 z-[80] grid grid-rows-[minmax(0,1fr)_auto] gap-2 bg-cream p-2 sm:p-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-1 lg:gap-3"
          : "flex h-full min-h-0 flex-col gap-2",
      )}
      aria-label={`Whiteboard lesson: ${content.title}`}
      role="region"
    >
      <style href="elimora-board" precedence="default">
        {BOARD_CSS}
      </style>

      <div
        className={cn(
          "wb-board relative overflow-hidden rounded-2xl border border-line shadow-[var(--shadow-soft)]",
          focus ? "min-h-0" : "min-h-[min(62svh,440px)] flex-1",
          st.status === "paused" && "wb-paused",
        )}
      >
        {started && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 p-2.5">
            <span className="pointer-events-auto max-w-[75%] truncate rounded-full border border-line bg-paper/90 px-3 py-1 text-[12px] font-semibold text-ink-3 backdrop-blur-sm">
              Part {(beat?.section ?? 0) + 1} of {titles.length} · {titles[beat?.section ?? 0]}
            </span>
            <span className="pointer-events-auto flex items-center gap-1.5">
              {offline && (
                <span className="rounded-full bg-amber/25 px-2.5 py-1 text-[11px] font-semibold text-[#8a5322]" title="This lesson was made without an AI model">
                  Simple lesson
                </span>
              )}
              <button
                type="button"
                onClick={focus ? exitFocus : enterFocus}
                aria-label={focus ? "Leave full screen" : "Full screen"}
                title={focus ? "Leave full screen (Esc)" : "Full screen"}
                className="grid size-8 place-items-center rounded-full border border-line bg-paper/90 text-ink-3 backdrop-blur-sm transition hover:bg-sage hover:text-ink"
              >
                {focus ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </button>
            </span>
          </div>
        )}

        {started && <Board st={st} titles={titles} engine={engine} onOpenTool={onOpenTool} onAskAgain={raiseHand} />}

        {started && showAvatar && !sideAsk && (
          <div className="pointer-events-none absolute bottom-2.5 right-2.5 z-10 drop-shadow-[0_6px_14px_rgb(16_43_43/0.14)]">
            <span className="hidden sm:inline">
              <Avatar speaking={st.speaking} size={92} mood={avatarMood} />
            </span>
            <span className="sm:hidden">
              <Avatar speaking={st.speaking} size={64} mood={avatarMood} />
            </span>
          </div>
        )}

        {!started && <Intro content={content} offline={offline} canSpeak={canSpeak} sound={st.sound} onSound={(v) => engine.setSound(v)} from={fromSection} fromStep={fromStep} fromLab={parsedStep?.isLab} onStart={start} />}
      </div>

      <div className={cn("flex min-h-0 flex-col gap-2", sideAsk && "overflow-y-auto scroll-thin")}>
      {sideAsk && started && <TutorCard st={st} mood={avatarMood} showAvatar={showAvatar} onRaiseHand={raiseHand} />}
      {started && <VoiceNotice sound={st.sound} captions={captions} onCaptions={() => setCaptions(true)} />}
      {started && captions && <CaptionBar st={st} beat={beat} onJump={onJump} />}
      {started && !captions && !!beat?.pages.length && (
        <div className="flex items-center gap-1 px-1 text-[12px] text-muted">
          From your material <Pages pages={beat.pages} onJump={onJump} />
        </div>
      )}

      {(askOpen || (sideAsk && started)) && (
        <AskBar engine={engine} status={st.status} inputRef={askInput} autoFocus={!sideAsk} onClose={sideAsk ? undefined : () => setAskOpen(false)} />
      )}

      {started && (
        <Controls
          st={st}
          titles={titles}
          engine={engine}
          captions={captions}
          setCaptions={setCaptions}
          showAvatar={showAvatar}
          setShowAvatar={setShowAvatar}
          askOpen={askOpen}
          setAskOpen={setAskOpen}
          panel={panel}
          setPanel={setPanel}
          onToggle={toggle}
          playing={playing}
          canSpeak={canSpeak}
          onRaiseHand={raiseHand}
          sideAsk={sideAsk}
        />
      )}
      {sideAsk && started && (
        <div className="rounded-2xl border border-line bg-paper p-2">
          <p className="px-2.5 pb-1 pt-1.5 text-[12px] font-bold uppercase tracking-wide text-moss">Today&apos;s lesson</p>
          <OutlineList st={st} titles={titles} engine={engine} />
        </div>
      )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The tutor, beside the board in the full-screen lesson               */
/* ------------------------------------------------------------------ */

function TutorCard({ st, mood, showAvatar, onRaiseHand }: { st: LessonState; mood: "thinking" | "happy" | "neutral"; showAvatar: boolean; onRaiseHand: () => void }) {
  const label =
    st.status === "asking" ? "Thinking about your question…" :
    st.status === "waiting" ? (st.waiting?.kind === "check" ? "Your turn: answer on the board" : "Waiting for you") :
    st.status === "paused" ? "Paused. I'm listening." :
    st.status === "done" ? "Lesson finished" :
    st.speaking ? "Explaining" : "Writing on the board";
  return (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <div className="flex items-center gap-3">
        {showAvatar && <Avatar speaking={st.speaking} size={84} mood={mood} />}
        <div className="min-w-0">
          <p className="text-[12px] font-bold uppercase tracking-wide text-moss">Your tutor</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[14px] font-semibold text-ink" aria-live="polite">
            <span className={cn("size-2 shrink-0 rounded-full", st.status === "playing" ? "bg-moss motion-safe:animate-pulse" : st.status === "waiting" ? "bg-sun" : st.status === "asking" ? "bg-sky motion-safe:animate-pulse" : "bg-line")} />
            {label}
          </p>
        </div>
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-ink-3">Got a question? Raise your hand at any moment. I&apos;ll stop, answer it on the board, and then carry on.</p>
      <Button variant="soft" size="sm" className="mt-3 w-full" icon={<Hand className="size-4" />} onClick={onRaiseHand} disabled={st.status === "asking"} aria-label="Raise your hand to ask a question">
        Raise your hand
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Questions the tutor asks, and "does that make sense?"               */
/* ------------------------------------------------------------------ */

const LETTERS = ["A", "B", "C", "D"];

// The labs load only when a lesson has one, so other lessons stay light.
const LabCard = dynamic(() => import("../labs/LabCard"), {
  loading: () => <div className="mt-4 h-40 rounded-2xl border-2 border-dashed border-moss/30 bg-sage/30 motion-safe:animate-pulse" />,
});

/** A lab on the board: live while the tutor waits on it (also when it comes back after a student's question). */
function LabSlot({ beat, st, engine }: { beat: Beat; st: LessonState; engine: LessonEngine }) {
  const w = st.status === "waiting" && st.waiting?.kind === "lab" ? st.waiting.key : null;
  const live = !!w && (w === beat.key || st.beats.some((b) => b.key === w && b.labOf === beat.key));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [live]);
  return (
    <div ref={ref} data-wb-key={`${beat.key}/lab`}>
      <LabCard lab={beat.lab!} live={live} outcome={st.labs[beat.key]} onFinish={(o) => engine.finishLab(o)} />
    </div>
  );
}

function CheckCard({ beat, st, engine }: { beat: Beat; st: LessonState; engine: LessonEngine }) {
  const check = beat.check!;
  const picked = st.answers[beat.key];
  const waitingKey = st.status === "waiting" && st.waiting?.kind === "check" ? st.waiting.key : null;
  // Also live when the tutor asks this card's question again after a student's question.
  const waitingHere = !!waitingKey && (waitingKey === beat.key || st.beats.some((b) => b.key === waitingKey && b.checkOf === beat.key));
  const answered = picked !== undefined;
  return (
    <div className="wb-check mt-4 max-w-[36rem] animate-rise rounded-2xl border-2 border-dashed border-moss/40 bg-paper/95 p-4" role="group" aria-label="Quick question from your tutor">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-moss">
        <Hand className="size-3.5" /> Quick question
      </p>
      <p className="mt-1 font-hand text-[1.55rem] leading-snug text-ink sm:text-[1.7rem]">{check.prompt}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {check.options.map((o, i) => {
          const right = answered && i === check.answer;
          const wrong = answered && i === picked && picked !== check.answer;
          return (
            <button
              key={i}
              type="button"
              disabled={!waitingHere}
              onClick={() => engine.answerCheck(i)}
              aria-pressed={picked === i}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-[14.5px] font-semibold transition",
                right ? "border-moss bg-lime/50 text-ink" : wrong ? "border-coral/60 bg-coral/10 text-ink" : "border-line bg-cream/60 text-ink",
                waitingHere && "hover:border-moss hover:bg-sage active:scale-[0.99]",
                !waitingHere && !answered && "opacity-60",
              )}
            >
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold", right ? "bg-moss text-paper" : wrong ? "bg-coral text-paper" : "bg-sage text-moss")}>
                {right ? <Check className="size-3.5" /> : wrong ? <X className="size-3.5" /> : LETTERS[i]}
              </span>
              {o}
            </button>
          );
        })}
      </div>
      {waitingHere && <p className="mt-2 text-[12px] text-muted">Pick an answer (or press 1 to {check.options.length}). Raise your hand if you&apos;re not sure.</p>}
      {answered && <CheckExplanation check={check} picked={picked} />}
    </div>
  );
}

/** After an answer the card says why, so the reason stays on the board after the tutor has said it. */
function CheckExplanation({ check, picked }: { check: CheckQuestion; picked: number }) {
  const right = picked === check.answer;
  const whyNot = whyNotText(check, picked);
  if (right && !check.explain) return null;
  return (
    <div
      role="status"
      data-wb-check-feedback
      className={cn("mt-3 rounded-xl px-3.5 py-2.5 text-[14px] leading-relaxed", right ? "bg-lime/40 text-ink" : "bg-coral/10 text-ink")}
    >
      {right ? (
        <p><b>That&apos;s right.</b> {check.explain}</p>
      ) : (
        <>
          <p>
            <b>Not quite.</b> {whyNot ? <>&ldquo;{check.options[picked]}&rdquo; isn&apos;t it: {whyNot}</> : null}
          </p>
          <p className="mt-1">
            The answer is <b>{check.options[check.answer]}</b>.{check.explain ? <> {check.explain}</> : null}
          </p>
        </>
      )}
    </div>
  );
}

function ConfirmChips({ engine, onAskAgain }: { engine: LessonEngine; onAskAgain: () => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-3 animate-rise" role="group" aria-label="Did the answer help?">
      <div className="flex flex-wrap gap-2">
        <Button variant="lime" size="sm" icon={<Check className="size-4" />} onClick={() => engine.continueLesson()}>
          Yes, carry on
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setError(null);
            engine.explainSimpler().catch(() => setError("Sorry, I couldn't explain it again just now. You can carry on or ask again."));
          }}
        >
          Explain it more simply
        </Button>
        <Button variant="ghost" size="sm" icon={<Hand className="size-4" />} onClick={onAskAgain}>
          Ask something else
        </Button>
      </div>
      {error && <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Intro                                                               */
/* ------------------------------------------------------------------ */

function Intro({
  content,
  offline,
  canSpeak,
  sound,
  onSound,
  onStart,
  from = 0,
  fromStep,
  fromLab = false,
}: {
  content: Content;
  offline: boolean;
  canSpeak: boolean;
  sound: boolean;
  onSound: (v: boolean) => void;
  onStart: (section?: number, stepKey?: string) => void;
  from?: number;
  fromStep?: string;
  fromLab?: boolean;
}) {
  const words = content.sections.reduce((a, s) => a + s.steps.reduce((b, x) => b + (x.say ? x.say.split(/\s+/).length : 0), 0), 0);
  const minutes = Math.max(1, Math.round(words / 140 + content.sections.length * 0.15));
  return (
    <div className="absolute inset-0 overflow-y-auto scroll-thin">
      <div className="flex min-h-full items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md animate-rise rounded-2xl border border-line bg-paper/95 p-5 shadow-[var(--shadow-soft)] sm:p-6">
          <div className="flex items-center gap-3">
            <Avatar speaking={false} size={68} mood="happy" />
            <div className="min-w-0">
              <p className="text-[12px] font-bold uppercase tracking-wide text-moss">Whiteboard lesson</p>
              <p className="text-[13px] text-muted">
                {content.sections.length} {content.sections.length === 1 ? "part" : "parts"} · about {minutes} min
              </p>
            </div>
          </div>
          <h2 className="mt-3 font-hand text-[2.2rem] font-bold leading-[1.05] text-ink" style={{ fontFamily: "var(--font-hand)", letterSpacing: 0 }}>
            {content.title}
          </h2>
          <ol className="mt-3 space-y-1.5">
            {content.sections.map((s, i) => (
              <li key={i} className={cn("flex items-start gap-2.5 text-[14px] text-ink-3", from > 0 && i === from && "font-semibold text-ink")}>
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-sage text-[11px] font-bold text-moss">{i + 1}</span>
                <span>{s.title}{from > 0 && i === from ? " · your next step" : ""}</span>
              </li>
            ))}
          </ol>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {fromStep ? (
              <>
                <Button variant="lime" size="lg" icon={<Play className="size-4 fill-current" />} onClick={() => onStart(from, fromStep)}>
                  {fromLab ? `Open lab in part ${from + 1}` : `Start at part ${from + 1}`}
                </Button>
                <Button variant="outline" size="lg" onClick={() => onStart(0)}>
                  From the beginning
                </Button>
              </>
            ) : from > 0 ? (
              <>
                <Button variant="lime" size="lg" icon={<Play className="size-4 fill-current" />} onClick={() => onStart(from)}>
                  Start at part {from + 1}
                  {(content.sections[from]?.title ?? "").length <= 24 ? `: ${content.sections[from]?.title}` : ""}
                </Button>
                <Button variant="outline" size="lg" onClick={() => onStart(0)}>
                  From the beginning
                </Button>
              </>
            ) : (
              <Button variant="lime" size="lg" icon={<Play className="size-4 fill-current" />} onClick={() => onStart(0)}>
                Start lesson
              </Button>
            )}
            {canSpeak && (
              <Button variant="outline" size="lg" aria-pressed={sound} icon={sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} onClick={() => onSound(!sound)}>
                {sound ? "Sound on" : "Sound off"}
              </Button>
            )}
          </div>
          {!canSpeak && <p className="mt-3 text-[13px] text-muted">This browser can&apos;t read aloud, so the captions will guide you through the lesson.</p>}
          {offline && (
            <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-amber/15 px-3 py-2 text-[12.5px] text-[#8a5322]">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              This lesson was made without an AI model, so it simply walks through your material. Connect a model for a full lesson.
            </p>
          )}
          <p className="mt-3 hidden text-[12px] text-muted sm:block">Tip: press Space to pause, and the arrow keys to move between steps.</p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Board                                                               */
/* ------------------------------------------------------------------ */

function Board({ st, titles, engine, onOpenTool, onAskAgain }: { st: LessonState; titles: string[]; engine: LessonEngine; onOpenTool?: StudyViewProps<Content>["onOpenTool"]; onAskAgain: () => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [contentRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < 560;
  const done = st.status === "done";
  const visible = useMemo(() => st.beats.slice(0, st.idx + 1), [st.beats, st.idx]);
  // A quick question asked again shows once, at its newest place.
  const shownChecks = useMemo(() => visibleCheckKeys(visible), [visible]);

  // Marks drawn so far, grouped by the element they sit on.
  const marks = useMemo(() => {
    const out = new Map<string, MarkSpec[]>();
    visible.forEach((b, bi) => {
      if (!b.mark) return;
      const key = resolveMarkTarget(visible, bi, b.mark.target);
      if (!key) return;
      const timing: Timing | null = bi === st.animIdx && st.plan?.mark ? st.plan.mark : null;
      out.set(key, [...(out.get(key) ?? []), { id: `${b.key}:m`, style: b.mark.style, timing }]);
    });
    return out;
  }, [visible, st.animIdx, st.plan]);

  // The camera follows the newest writing.
  let focusKey = "";
  if (done) focusKey = "__done";
  else {
    const b = st.beats[st.idx];
    if (st.status === "waiting" && b?.check) focusKey = `${b.key}/check`;
    else if (st.status === "waiting" && b?.kind === "confirm") focusKey = `${b.key}/confirm`;
    else if (b?.board.length) focusKey = b.board[b.board.length - 1].key;
    else if (b?.mark) focusKey = resolveMarkTarget(st.beats, st.idx, b.mark.target) ?? "";
  }
  useEffect(() => {
    const box = scrollRef.current;
    if (!box || !focusKey) return;
    const frame = requestAnimationFrame(() => {
      const target = [...box.querySelectorAll<HTMLElement>("[data-wb-key]")].find((n) => n.dataset.wbKey === focusKey);
      if (!target) return;
      const ch = box.clientHeight;
      const top = target.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      const bottom = top + target.offsetHeight;
      const viewTop = box.scrollTop;
      if (top >= viewTop + ch * 0.06 && bottom <= viewTop + ch * 0.72) return; // already in a comfortable spot
      let want = bottom - ch * 0.66;
      if (top - want < ch * 0.12) want = top - ch * 0.12;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      box.scrollTo({ top: Math.max(0, want), behavior: reduce ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusKey, st.animRun, width]);

  return (
    <div ref={scrollRef} className="wb-board absolute inset-0 overflow-y-auto overflow-x-hidden scroll-thin">
      <div ref={contentRef} className="mx-auto max-w-3xl px-4 pb-[42svh] pt-12 sm:px-10 sm:pt-14">
        {visible.map((b, bi) => {
          const animating = bi === st.animIdx;
          const plan = animating ? st.plan : null;
          const firstOfSection = startsSection(visible, bi);
          const writesOwnHeading = b.board[0]?.type === "heading";
          return (
            <Fragment key={b.key}>
              {firstOfSection && <SectionTitle key={plan ? `t@${st.animRun}` : "t"} n={b.section} title={titles[b.section] ?? ""} showTitle={!writesOwnHeading} timing={plan ? { delay: 0, duration: 600 } : null} />}
              {!!b.board.length && (
                <div className={cn("space-y-4", b.kind === "lesson" ? "mt-4" : "mt-3", b.kind === "answer" && "ml-1 border-l-[3px] border-sky/70 pl-4")}>
                  {b.kind === "answer" && visible[bi - 1]?.kind === "question" && (
                    <p className="-mb-2 text-[11px] font-bold uppercase tracking-wide text-ink-3">Tutor&apos;s answer</p>
                  )}
                  {b.board.map((el) => {
                    const t = plan?.elements.find((x) => x.key === el.key);
                    const timing = t ? { delay: t.delay, duration: t.duration } : null;
                    // a new key restarts the writing when a step is played again
                    return <BoardItem key={plan ? `${el.key}@${st.animRun}` : el.key} el={el} timing={timing} marks={marks.get(el.key)} narrow={narrow} question={b.kind === "question"} />;
                  })}
                </div>
              )}
              {b.lab && !b.labOf && (bi < st.idx || (bi === st.idx && (st.waiting?.key === b.key || st.labs[b.key] !== undefined))) && <LabSlot beat={b} st={st} engine={engine} />}
              {b.check && shownChecks.has(b.key) && (bi < st.idx || (bi === st.idx && (st.waiting?.key === b.key || st.answers[b.key] !== undefined))) && (
                <div data-wb-key={`${b.key}/check`}>
                  <CheckCard beat={b} st={st} engine={engine} />
                </div>
              )}
              {b.kind === "confirm" && bi === st.idx && st.status === "waiting" && (
                <div data-wb-key={`${b.key}/confirm`}>
                  <ConfirmChips engine={engine} onAskAgain={onAskAgain} />
                </div>
              )}
              {b.kind === "question" && st.status === "asking" && bi === st.idx && (
                <p className="wb-thinking mt-2 flex items-center gap-1 pl-1 font-hand text-[1.4rem] text-moss" role="status">
                  Let me think
                  <span>.</span>
                  <span style={{ animationDelay: "0.15s" }}>.</span>
                  <span style={{ animationDelay: "0.3s" }}>.</span>
                </p>
              )}
            </Fragment>
          );
        })}
        {done && (
          <div data-wb-key="__done" className="mt-10 animate-rise rounded-2xl border border-line bg-paper/95 p-5 shadow-[var(--shadow-soft)]">
            <p className="font-hand text-[2rem] font-bold leading-tight text-ink">That&apos;s the lesson!</p>
            <p className="mt-1 text-[14px] text-muted">You went through all {titles.length} parts. Here&apos;s what we covered:</p>
            <ul className="mt-3 space-y-1.5">
              {titles.map((t, i) => (
                <li key={i} className="flex items-start gap-2 text-[14px] text-ink-3">
                  <Check className="mt-0.5 size-4 shrink-0 text-moss" />
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" icon={<RotateCcw className="size-4" />} onClick={() => engine.restart()}>
                Watch again
              </Button>
              {onOpenTool && (
                <Button variant="lime" onClick={() => onOpenTool("quiz")}>
                  Quiz me on this
                </Button>
              )}
              {onOpenTool && (
                <Button variant="outline" onClick={() => onOpenTool("flashcards")}>
                  Make flashcards
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Captions                                                            */
/* ------------------------------------------------------------------ */

function CaptionBar({ st, beat, onJump }: { st: LessonState; beat: Beat | undefined; onJump: (p: number) => void }) {
  const say = beat?.say ?? "";
  // Like subtitles: one sentence at a time, so the bar keeps a steady size.
  const chunks = useMemo(() => splitForSpeech(say, 170), [say]);
  let ci = 0;
  for (let i = 0; i < chunks.length; i++) if (chunks[i].start <= st.charIndex) ci = i;
  const chunk = chunks[ci];
  const words = useMemo(() => (chunk ? splitWords(chunk.text).map((w) => ({ ...w, start: w.start + chunk.start, end: w.end + chunk.start })) : []), [chunk]);
  const cur = st.status === "playing" || st.status === "paused" ? wordAt(words, st.charIndex) : -1;
  const finished = say.length > 0 && st.charIndex >= say.length;
  let body: ReactNode;
  if (st.status === "asking") body = <span className="text-cream/70">Thinking about your question…</span>;
  else if (st.status === "waiting" && st.waiting?.kind === "check") body = <span className="text-lime">Your turn: pick an answer on the board.</span>;
  else if (st.status === "done") body = <span className="text-cream/70">Lesson finished. Watch it again or test yourself.</span>;
  else if (!say) body = <span className="text-cream/60">…</span>;
  else
    body = words.map((w, i) => (
      <Fragment key={i}>
        {i > 0 && " "}
        <span className={cn("rounded-[5px] transition-colors duration-150", i === cur && !finished ? "bg-lime px-0.5 text-ink" : i < cur || finished ? "text-cream" : "text-cream/50")}>{w.text}</span>
      </Fragment>
    ));
  return (
    <div className="rounded-xl bg-ink px-3.5 py-2.5 sm:px-4" data-wb-caption>
      <div className="flex items-start gap-3">
        <p className="min-h-[2.9em] flex-1 text-[14px] leading-[1.45] sm:text-[15px]">{body}</p>
        {!!beat?.pages.length && (
          <span className="shrink-0 pt-0.5 [&_button]:bg-ink-3 [&_button]:text-lime">
            <Pages pages={beat.pages} onJump={onJump} />
          </span>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ask the tutor                                                       */
/* ------------------------------------------------------------------ */

function AskBar({
  engine,
  status,
  onClose,
  inputRef: outerRef,
  autoFocus = true,
}: {
  engine: LessonEngine;
  status: LessonState["status"];
  onClose?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const canListen = useCanListen();
  const recRef = useRef<RecognitionLike | null>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = outerRef ?? ownRef;
  const asking = status === "asking";

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
    return () => recRef.current?.abort();
  }, [autoFocus, inputRef]);

  const submit = async () => {
    const q = text.trim();
    if (!q || asking) return;
    recRef.current?.abort();
    setError(null);
    setText("");
    try {
      if ((await engine.ask(q)) && onClose) onClose();
    } catch (e) {
      setText(q);
      const why = e instanceof Error && e.message ? ` (${e.message})` : "";
      setError(`Sorry, I couldn't answer that just now${why}. Try again, or carry on with the lesson.`);
    }
  };

  const listen = () => {
    const Rec = getRecognition();
    if (!Rec) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    engine.pause();
    stopAll();
    const rec = new Rec();
    rec.lang = typeof navigator !== "undefined" && navigator.language?.startsWith("en") ? navigator.language : "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      setText(t);
    };
    rec.onerror = (e) => {
      setListening(false);
      if (e.error !== "aborted" && e.error !== "no-speech")
        setError(e.error === "not-allowed" ? "Microphone access is off. You can type your question instead." : "I couldn't hear that. Try again or type your question.");
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setError(null);
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  return (
    <div className="animate-rise rounded-xl border border-line bg-cream/70 p-2.5">
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <MessageCircleQuestion className="ml-1 hidden size-4 shrink-0 text-moss sm:block" aria-hidden="true" />
        <label htmlFor="wb-ask" className="sr-only">
          Ask the tutor a question
        </label>
        <input
          id="wb-ask"
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => {
            // Like raising a hand: the tutor stops talking while the student writes.
            engine.pause();
            stopAll();
          }}
          onKeyDown={(e) => e.key === "Escape" && onClose?.()}
          maxLength={1000}
          disabled={asking}
          placeholder={listening ? "Listening…" : "Raise your hand: ask anything"}
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-paper px-3 text-[15px] text-ink outline-none placeholder:text-muted/70 focus:border-moss focus:ring-4 focus:ring-lime/40 disabled:opacity-60"
        />
        {canListen && (
          <button
            type="button"
            onClick={listen}
            disabled={asking}
            aria-label={listening ? "Stop listening" : "Ask with your voice"}
            aria-pressed={listening}
            className={cn("grid size-10 shrink-0 place-items-center rounded-lg transition disabled:opacity-50", listening ? "bg-coral text-white" : "bg-sage text-ink hover:bg-sage-2")}
          >
            {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
          </button>
        )}
        {asking ? (
          <Button type="button" variant="outline" onClick={() => engine.cancelAsk()} className="shrink-0">
            Cancel
          </Button>
        ) : (
          <Button type="submit" variant="primary" disabled={!text.trim()} className="shrink-0 px-3" aria-label="Ask" icon={<SendHorizontal className="size-4" />}>
            <span className="hidden sm:inline">Ask</span>
          </Button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close question box" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-sage">
            <X className="size-4" />
          </button>
        )}
      </form>
      {error && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <ErrorNote>{error}</ErrorNote>
          </div>
          <Button
            size="sm"
            variant="soft"
            onClick={() => {
              setError(null);
              onClose?.();
              engine.play();
            }}
          >
            Carry on
          </Button>
        </div>
      )}
      {asking && <p className="mt-1.5 px-1 text-[12px] text-muted">The tutor is looking through your material…</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

/**
 * Tutor controls instead of a video player bar: one clear button to stop or continue the tutor, raise your hand,
 * and a "More" menu with the lesson parts, "say that again", "skip this step", talking speed, sound and captions.
 * Keyboard: Space stops or continues, the left arrow says the step again, the right arrow skips it.
 */
function Controls({
  st,
  titles,
  engine,
  captions,
  setCaptions,
  showAvatar,
  setShowAvatar,
  askOpen,
  setAskOpen,
  panel,
  setPanel,
  onToggle,
  playing,
  canSpeak,
  onRaiseHand,
  sideAsk,
}: {
  st: LessonState;
  titles: string[];
  engine: LessonEngine;
  captions: boolean;
  setCaptions: (v: boolean) => void;
  showAvatar: boolean;
  setShowAvatar: (v: boolean) => void;
  askOpen: boolean;
  setAskOpen: (v: boolean) => void;
  panel: null | "outline" | "more";
  setPanel: (v: null | "outline" | "more") => void;
  onToggle: () => void;
  playing: boolean;
  canSpeak: boolean;
  onRaiseHand: () => void;
  sideAsk: boolean;
}) {
  const asking = st.status === "asking";
  const waiting = st.status === "waiting";
  const done = st.status === "done";
  const section = st.beats[st.idx]?.section ?? 0;
  const at = SPEEDS.indexOf(st.rate as (typeof SPEEDS)[number]);
  const speedName = (r: number) => (r < 1 ? "Slower" : r === 1 ? "Normal" : r <= 1.25 ? "A bit faster" : "Faster");

  // The one main action, worded the way you'd say it to a tutor.
  const main = asking
    ? { label: "Thinking…", short: "Thinking…", icon: null as ReactNode, disabled: true }
    : waiting
      ? { label: st.waiting?.kind === "check" ? "Answer on the board" : "Choose on the board", short: "Your turn", icon: null as ReactNode, disabled: true }
      : done
        ? { label: "Watch again", short: "Watch again", icon: <RotateCcw className="size-4" />, disabled: false }
        : playing
          ? { label: "Pause the tutor", short: "Pause", icon: <Pause className="size-4 fill-current" />, disabled: false }
          : { label: "Continue", short: "Continue", icon: <Play className="size-4 fill-current" />, disabled: false };

  const menuItem = (label: string, onClick: () => void, icon: ReactNode, opts: { disabled?: boolean; pressed?: boolean } = {}) => (
    <button
      type="button"
      onClick={() => {
        onClick();
      }}
      disabled={opts.disabled}
      aria-pressed={opts.pressed}
      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[14px] text-ink transition hover:bg-sage disabled:pointer-events-none disabled:opacity-40"
    >
      <span className="grid size-5 shrink-0 place-items-center text-ink-3">{icon}</span>
      {label}
    </button>
  );

  return (
    <div className="relative rounded-2xl border border-line bg-paper p-1.5">
      <div className="flex items-center gap-1.5">
        {!sideAsk && (
          <button
            type="button"
            onClick={() => (askOpen ? setAskOpen(false) : onRaiseHand())}
            aria-pressed={askOpen}
            aria-label="Raise your hand to ask a question"
            className={cn("inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[14px] font-semibold transition", askOpen ? "bg-lime text-ink" : "bg-sage/70 text-ink hover:bg-sage")}
          >
            <Hand className="size-[18px]" />
            <span className="hidden min-[380px]:inline">Raise hand</span>
          </button>
        )}
        <button
          type="button"
          onClick={onToggle}
          disabled={main.disabled}
          aria-label={main.label}
          className={cn(
            "inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 text-[14px] font-semibold transition active:scale-[0.99]",
            main.disabled ? "bg-cream text-muted" : playing ? "bg-sage/70 text-ink hover:bg-sage" : "bg-ink text-paper hover:bg-ink-3",
          )}
        >
          {main.icon}
          <span className="sm:hidden" aria-hidden>{main.short}</span>
          <span className="hidden sm:inline" aria-hidden>{main.label}</span>
        </button>
        <button
          type="button"
          onClick={() => setPanel(panel === "more" ? null : "more")}
          aria-expanded={panel === "more"}
          aria-label="More: lesson parts, say that again, speed and sound"
          className={cn("inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-[13px] font-semibold text-ink-3 transition hover:bg-sage", panel === "more" && "bg-sage")}
        >
          <span className="tabular-nums">{done ? "Done" : `Part ${section + 1}/${titles.length}`}</span>
          <SlidersHorizontal className="size-4" />
        </button>
      </div>

      {panel === "more" && (
        <>
          <button type="button" aria-label="Close" tabIndex={-1} className="fixed inset-0 z-20 cursor-default" onClick={() => setPanel(null)} />
          <div role="dialog" aria-label="More lesson options" className="absolute bottom-[calc(100%+6px)] right-1 z-30 max-h-[70svh] w-[min(21rem,calc(100%-8px))] animate-rise overflow-y-auto rounded-2xl border border-line bg-paper p-2 shadow-[var(--shadow-lift)] scroll-thin">
            {!sideAsk && (
              <>
                <p className="px-2.5 pb-1 pt-1 text-[12px] font-bold uppercase tracking-wide text-moss">Lesson parts</p>
                <OutlineList st={st} titles={titles} engine={engine} onPick={() => setPanel(null)} />
                <div className="my-1.5 h-px bg-line" />
              </>
            )}
            {menuItem("Say that again", () => { engine.prev(); setPanel(null); }, <RotateCcw className="size-4" />, { disabled: asking || (st.idx === 0 && st.charIndex < 12) })}
            {menuItem("Skip this step", () => { engine.next(); setPanel(null); }, <SkipForward className="size-4" />, { disabled: asking || done })}
            {menuItem(`Talking speed: ${speedName(st.rate)}`, () => engine.setRate(SPEEDS[(at + 1) % SPEEDS.length]), <Volume2 className="size-4" />)}
            {canSpeak && menuItem(st.sound ? "Turn the voice off" : "Turn the voice on", () => engine.setSound(!st.sound), st.sound ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />, { pressed: !st.sound })}
            {menuItem(captions ? "Hide what the tutor says" : "Show what the tutor says", () => setCaptions(!captions), captions ? <CaptionsOff className="size-4" /> : <Captions className="size-4" />, { pressed: !captions })}
            {menuItem(showAvatar ? "Hide the tutor" : "Show the tutor", () => setShowAvatar(!showAvatar), showAvatar ? <UserRoundX className="size-4" /> : <UserRound className="size-4" />, { pressed: !showAvatar })}
            {menuItem("Start the lesson again", () => { engine.restart(); setPanel(null); }, <RotateCcw className="size-4" />)}
            <div className="my-1.5 h-px bg-line" />
            <VoiceTest engine={engine} rate={st.rate} />
          </div>
        </>
      )}
    </div>
  );
}

function useVoiceStatus(): VoiceStatus {
  return useSyncExternalStore(onVoiceStatus, voiceStatus, voiceStatus);
}

/** Says plainly when no voice can play (captions carry the lesson), and when the device voice stands in. */
function VoiceNotice({ sound, captions, onCaptions }: { sound: boolean; captions: boolean; onCaptions: () => void }) {
  const v = useVoiceStatus();
  const [hidden, setHidden] = useState<string | null>(null);
  const kind = !sound ? null : v.path === "none" ? "none" : v.path === "device" && v.why === "resting" ? "resting" : null;
  // Captions come on by themselves when nothing can be heard.
  useEffect(() => {
    if (kind === "none" && !captions) onCaptions();
  }, [kind, captions, onCaptions]);
  if (!kind || hidden === kind) return null;
  return (
    <div role="status" data-wb-voice-notice={kind} className={cn("flex items-start gap-2 rounded-xl px-3 py-2 text-[13px] leading-relaxed", kind === "none" ? "bg-coral/10 text-ink" : "bg-sage/60 text-ink-3")}>
      <Info className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        {kind === "none" ? (
          <>
            <b>No voice can play in this browser right now</b>, so the captions show what the tutor says. You can check with
            &ldquo;Test the voice&rdquo; in the menu.
          </>
        ) : (
          <>The tutor&apos;s natural voice has reached its limit for now, so this device&apos;s own voice is speaking.</>
        )}
      </p>
      <button type="button" onClick={() => setHidden(kind)} aria-label="Hide this note" className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-sage">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function voiceResult(v: VoiceStatus): string {
  if (v.path === "server") return `You should hear the ${v.provider === "elevenlabs" ? "ElevenLabs" : "Gemini"} voice.`;
  if (v.path === "device")
    return `You should hear this device's voice${v.deviceVoice ? ` (${v.deviceVoice})` : ""}${v.why === "resting" ? ", because the natural voice has reached its limit for now" : ""}. Nothing? Check that the sound is on.`;
  if (v.path === "none") return "No voice could play in this browser. The captions will guide you; Chrome or Edge with the sound on usually works.";
  return "Couldn't tell which voice played.";
}

/** "Test the voice": says one sentence and reports which voice spoke, or that none could. */
function VoiceTest({ engine, rate }: { engine: LessonEngine; rate: number }) {
  const [state, setState] = useState<"idle" | "testing" | string>("idle");
  return (
    <div className="px-2.5 py-1.5">
      <button
        type="button"
        disabled={state === "testing"}
        onClick={() => {
          engine.pause();
          stopAll();
          setState("testing");
          void testVoice(rate).then((v) => setState(voiceResult(v)));
        }}
        className="flex w-full items-center gap-2.5 rounded-xl py-1.5 text-left text-[14px] text-ink transition hover:bg-sage disabled:opacity-60"
      >
        <span className="grid size-5 shrink-0 place-items-center text-ink-3"><Volume2 className="size-4" /></span>
        {state === "testing" ? "Testing the voice…" : "Test the voice"}
      </button>
      {state !== "idle" && state !== "testing" && (
        <p role="status" data-wb-voice-test className="mt-1 pl-7 text-[12.5px] leading-relaxed text-ink-3">{state}</p>
      )}
    </div>
  );
}

function OutlineList({ st, titles, engine, onPick }: { st: LessonState; titles: string[]; engine: LessonEngine; onPick?: () => void }) {
  const asking = st.status === "asking";
  const curSection = st.beats[st.idx]?.section ?? 0;
  return (
    <ol className="max-h-[50svh] overflow-y-auto scroll-thin">
      {titles.map((t, i) => {
        const doneSec = i < curSection || st.status === "done";
        const here = i === curSection && st.status !== "done";
        return (
          <li key={i}>
            <button
              type="button"
              disabled={asking}
              onClick={() => {
                engine.jumpSection(i);
                onPick?.();
              }}
              className={cn("flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left text-[14px] transition hover:bg-sage", here && "bg-sage/70 font-semibold")}
              aria-current={here ? "step" : undefined}
            >
              <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold", doneSec ? "bg-moss text-paper" : here ? "bg-lime text-ink" : "bg-sage text-moss")}>
                {doneSec ? <Check className="size-3" /> : i + 1}
              </span>
              <span className="text-ink">{t}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

