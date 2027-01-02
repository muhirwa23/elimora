"use client";
import {
  ArrowUp,
  AudioLines,
  Captions,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Focus,
  Gauge,
  Hand,
  HelpCircle,
  Info,
  Laptop,
  Layers,
  Maximize2,
  Menu,
  Mic,
  MicOff,
  Minimize2,
  MoreVertical,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import type { z } from "zod";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { estimateSpeechMs, speechSupported, splitForSpeech, stopAll, unlockSpeech } from "@/lib/client/speech";
import { forgetLabWork } from "../labs/labWork";
import { AskFnContext, CodeReviewContext, LabAskContext, LabStepContext, type AskAboutGraph, type CodeReviewer, type ReviewResult } from "../labs/labAsk";
import { useLabsHere } from "@/lib/client/device";
import { isOnline } from "@/lib/client/offline";
import { askFailureMessage, postQuestion } from "./askRequest";
import { dockInsetFor, type DockMeasure } from "./dockRoom";
import { HeightHold } from "./steadyHeight";
import { onVoiceStatus, prepareVoiceAhead, speakWithVoice, testVoice, unlockVoice, voiceStatus, type VoiceStatus } from "@/lib/client/voice";
import { whiteboardStepSchema, type CheckQuestion, type whiteboardSchema } from "@/lib/study/schemas";
import { Button, cn, ErrorNote, Pages } from "@/components/ui";
import { Avatar } from "../Avatar";
import type { StudyViewProps } from "../types";
import { BOARD_CSS, BoardColumnWidth, BoardItem, SectionTitle, type MarkSpec, type Timing } from "./Elements";
import { columnsFor, lastSlot, placeBlocks, type Slot } from "./boardLayout";
import { classifySpokenFollowUp, decideSilentTurn, MAX_SILENT_RELISTENS, micErrorMessage, resolveRecognitionLang } from "./voiceIntent";
import { LessonEngine, resolveMarkTarget, visibleCheckKeys, splitWords, startsSection, whyNotText, wordAt, type Beat, type LessonState, type Narrator, type WhiteboardContent } from "./lesson";

type Content = z.infer<typeof whiteboardSchema>;

const SPEEDS = [0.75, 1, 1.25, 1.5] as const;

// The tutor's voice: the server's voice (Gemini) when set up, otherwise the device's own voice.
const narrator: Narrator = {
  speak: (text, o) =>
    speakWithVoice(text, {
      rate: o.rate,
      muted: o.muted,
      full: o.full,
      from: o.from,
      onBoundary: o.onBoundary,
      onStart: o.onStart,
      onEnd: o.onEnd,
      onPlaying: o.onPlaying,
      onWaiting: o.onWaiting,
      onDuration: o.onDuration,
      onBlocked: o.onBlocked,
      onPaused: o.onPaused,
    }),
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

// Any browser that plays audio can hear the server voice; the device voice is the fallback.
const canHear = () => speechSupported() || typeof Audio !== "undefined";
function useCanSpeak() {
  return useSyncExternalStore(noopSubscribe, canHear, () => true);
}

/**
 * A short, wide screen (a phone held sideways, about 360-430 px high): there is no room for the dock under the
 * writing, so the dock moves to the right-hand side and the board writes in the full height beside it.
 */
const SIDE_DOCK_QUERY = "(max-height: 500px) and (min-width: 560px)";
/** Width kept on the board's right for the side dock: the dock (296 px, at most 38% of the screen) plus a gap. */
const sideDockRoom = (screenWidth: number) => Math.round(Math.min(296, 0.38 * screenWidth)) + 20;
function subscribeSideDock(onChange: () => void) {
  const mq = window.matchMedia?.(SIDE_DOCK_QUERY);
  mq?.addEventListener?.("change", onChange);
  return () => mq?.removeEventListener?.("change", onChange);
}
function useSideDock(): boolean {
  return useSyncExternalStore(
    subscribeSideDock,
    () => window.matchMedia?.(SIDE_DOCK_QUERY).matches ?? false,
    () => false,
  );
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => {
      const r = e[0].contentRect;
      const next = { width: Math.round(r.width), height: Math.round(r.height) };
      setSize((s) => (s.width === next.width && s.height === next.height ? s : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const NOT_TYPED = new Set(["button", "checkbox", "radio", "range", "submit", "reset", "file", "color", "image"]);
const isTextField = (el: EventTarget | Element | null) =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !NOT_TYPED.has(el.type)) || (el instanceof HTMLElement && el.isContentEditable);

/**
 * The board's height, held still while the student types in a lab (see steadyHeight.ts for when the hold ends:
 * after typing, when Android's Back closes the keyboard, and at once when the phone is turned).
 */
function useSteadyHeight(height: number, width: number): number {
  const [steady, setSteady] = useState(height);
  const [hold] = useState(
    () =>
      new HeightHold({
        take: setSteady,
        viewport: () => ({ visible: window.visualViewport?.height ?? window.innerHeight, inner: window.innerHeight }),
      }),
  );
  useEffect(() => {
    hold.measured(height, width);
  }, [hold, height, width]);
  useEffect(() => {
    const onIn = (e: FocusEvent) => {
      if (isTextField(e.target)) hold.hold();
    };
    // Tapping a field that still has the focus (after Back closed the keyboard) brings the keyboard up again with no
    // focus event: hold the height before it comes.
    const onDown = (e: PointerEvent) => {
      if (isTextField(e.target) && e.target === document.activeElement) hold.hold();
    };
    const onOut = () => hold.focusOut(() => isTextField(document.activeElement));
    const onViewport = () => hold.viewportChanged();
    const vv = window.visualViewport;
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    document.addEventListener("pointerdown", onDown, true);
    vv?.addEventListener("resize", onViewport);
    return () => {
      hold.dispose();
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      document.removeEventListener("pointerdown", onDown, true);
      vv?.removeEventListener("resize", onViewport);
    };
  }, [hold]);
  return steady;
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
  // "Ask about my graph" in a lab: one hint from the tutor about the student's current graph (guide 06).
  const askGraph = useCallback<AskAboutGraph>(
    async (step, state, tries) => {
      const res = await postQuestion(`/api/study-sets/${set.id}/ask`, { question: "Can you give me a hint about my graph?", graph: { step, state, tries } });
      const data = (await res.json().catch(() => ({}))) as { steps?: { say?: string }[]; error?: string };
      if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
      return data.steps?.map((s) => s.say ?? "").filter(Boolean).join(" ") || "Look closely at where your point is now, and at what the check said.";
    },
    [set.id],
  );
  // "Review my code" in a code lab (guide 08).
  const reviewer = useMemo<CodeReviewer>(
    () => ({
      review: async (step, code, run) => {
        const res = await fetch(`/api/study-sets/${set.id}/lab/review`, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ step, code, run }) });
        const data = (await res.json().catch(() => ({}))) as ReviewResult & { error?: string };
        if (!res.ok) throw Object.assign(new Error(data.error || `request failed (${res.status})`), { status: res.status });
        return data;
      },
      left: async (step) => {
        const res = await fetch(`/api/study-sets/${set.id}/lab/review?step=${encodeURIComponent(step)}`, { credentials: "same-origin" });
        const data = (await res.json().catch(() => ({}))) as { left?: number };
        return typeof data.left === "number" ? data.left : 3;
      },
    }),
    [set.id],
  );
  const [engine] = useState(
    () =>
      new LessonEngine(content as WhiteboardContent, {
        narrator,
        ask: async (input, signal) => {
          // Waits longer than the server may take (a slow AI model); sent again only after a dropped connection.
          // The question stays in the box if it still fails.
          const res = await postQuestion(`/api/study-sets/${set.id}/ask`, input, signal);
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
        // A fresh run of the lesson (Start, Restart lesson): the labs come back empty, not with the last run's work.
        onNewRun: forgetLabWork,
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
  const [panel, setPanel] = useState<null | "outline" | "more">(null);
  const [focus, setFocus] = useState(false);
  const native = useRef(false);
  const askInput = useRef<HTMLInputElement>(null);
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
    // Leaving the tab pauses the lesson; coming back plays it on from the sentence it stopped in.
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        engine.hide();
        stopAll();
      } else engine.show();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      engine.dispose();
      stopAll();
    };
  }, [engine]);

  // Labs open on a laptop, desktop or tablet only; on a phone the lesson goes on past them with a note on the board.
  const labsHere = useLabsHere();
  useEffect(() => {
    if (labsHere !== null) engine.setLabsHere(labsHere);
  }, [engine, labsHere]);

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
  const boardNavRef = useRef<{ followTutor: () => void; scrollToSheet: (i: number) => void } | null>(null);
  // Follow mode: the board glides to the tutor's sheet as the lesson moves. Panning or scrolling to another
  // board unlocks it (so the student can look back without being pulled away); "Follow tutor" locks it again.
  const [following, setFollowing] = useState(true);
  // Live voice mode: hands-free talking with the tutor. Lifted so the top bar and the "Does that make sense?" card know.
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  // Bumped whenever the lesson restarts, so the dock drops any listening turn or pending re-listen.
  const [voiceReset, setVoiceReset] = useState(0);
  const restartLesson = () => {
    setVoiceReset((n) => n + 1);
    engine.restart();
  };
  const sideDock = useSideDock();
  // Height of the floating bottom stack (voice notice, "Follow tutor", dock), so the board keeps room below its content.
  const dockStackRef = useRef<HTMLDivElement>(null);
  // Each height is noted with where the dock stood when it was measured (see dockInsetFor).
  const [dockStack, setDockStack] = useState<DockMeasure>({ h: 0, side: false });
  useEffect(() => {
    const el = dockStackRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setDockStack({ h: Math.ceil(el.getBoundingClientRect().height), side: sideDock });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [started, sideDock]);
  const [sheetNav, setSheetNav] = useState({ shown: 0, total: 1, live: 0 });
  const raiseHand = () => {
    engine.pause();
    stopAll();
    requestAnimationFrame(() => askInput.current?.focus());
  };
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
      // A lab waiting for the student is skipped with its own Skip button, never by an arrow key meant for the graph.
      if (st.status === "waiting" && st.waiting?.kind === "lab") return;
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

  const progressPct = st.beats.length > 0 ? Math.min(100, Math.round(((st.status === "done" ? st.beats.length : st.idx + 1) / st.beats.length) * 100)) : 0;
  const completedParts = st.status === "done" ? titles.length : (beat?.section ?? 0);

  const tutorStatus =
    voiceListening ? "Listening…" :
    st.status === "asking" ? "Thinking…" :
    st.status === "waiting" ? (st.waiting?.kind === "check" ? "Your turn" : "Waiting") :
    st.status === "paused" ? "Paused. I'm listening." :
    st.status === "done" ? "Finished" :
    st.speaking ? "Explaining" : "Writing";

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(
        "relative flex flex-col overflow-hidden bg-cream text-ink outline-none",
        focus ? "fixed inset-0 z-[80]" : "h-full min-h-[min(64svh,460px)] rounded-2xl border border-line shadow-[var(--shadow-soft)]",
        // Writing waits while paused, and while the step's voice hasn't started yet or is buffering.
        (st.status === "paused" || !st.inkRunning) && "wb-paused",
      )}
      data-wb-ink={st.inkRunning ? "running" : "held"}
      aria-label={`Whiteboard lesson: ${content.title}`}
      role="region"
    >
      <style href="elimora-board" precedence="default">
        {BOARD_CSS}
      </style>

      {/* Progress hairline */}
      {started && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[2px] bg-line/60" aria-hidden="true">
          <div className="h-full bg-moss transition-[width] duration-500 ease-out" style={{ width: `${progressPct}%` }} />
        </div>
      )}

      {/* Razor-thin top studio bar */}
      {started && (
        <header className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line/80 bg-paper/85 px-3 backdrop-blur-md sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setPanel(panel === "outline" ? null : "outline")}
              aria-expanded={panel === "outline"}
              aria-label="Lesson outline"
              title="Lesson outline"
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-sage/70 hover:text-ink active:scale-95",
                panel === "outline" && "bg-sage/85 text-ink",
              )}
            >
              <Menu className="size-4" strokeWidth={1.75} />
            </button>
            <h2 className="min-w-0 truncate text-[13.5px] font-medium tracking-[-0.01em] text-ink">{content.title}</h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {sheetNav.total > 1 && (
              <div className="hidden items-center gap-0.5 rounded-full border border-line bg-cream/90 px-1 py-0.5 sm:inline-flex">
                <button
                  type="button"
                  onClick={() => boardNavRef.current?.scrollToSheet(sheetNav.shown - 1)}
                  disabled={sheetNav.shown <= 0}
                  aria-label="Previous board"
                  className="grid size-6 place-items-center rounded-full text-muted transition hover:bg-sage/70 hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronLeft className="size-3.5" strokeWidth={1.75} />
                </button>
                <span className="px-1.5 text-[11px] font-medium tabular-nums text-ink-2">
                  Board {sheetNav.shown + 1}/{sheetNav.total}
                </span>
                <button
                  type="button"
                  onClick={() => boardNavRef.current?.scrollToSheet(sheetNav.shown + 1)}
                  disabled={sheetNav.shown >= sheetNav.total - 1}
                  aria-label="Next board"
                  className="grid size-6 place-items-center rounded-full text-muted transition hover:bg-sage/70 hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronRight className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={raiseHand}
              disabled={st.status === "asking"}
              aria-label="Raise your hand to ask a question"
              title="Raise your hand to ask a question"
              className="inline-flex h-8 items-center gap-2 rounded-full border border-line bg-cream/90 pl-1.5 pr-2.5 text-[12px] font-medium text-ink transition hover:border-moss/40 hover:bg-sage/55 active:scale-[0.98] disabled:opacity-50"
            >
              {showAvatar ? (
                <span className="overflow-hidden rounded-full bg-sage/75">
                  <Avatar speaking={st.speaking} size={22} mood={avatarMood} />
                </span>
              ) : (
                <Hand className="ml-1 size-3.5 text-moss" strokeWidth={1.75} />
              )}
              <span className="sr-only">Your tutor</span>
              <span className="flex items-center gap-1.5" aria-live="polite">
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    voiceListening
                      ? "bg-coral motion-safe:animate-pulse"
                      : voiceMode
                        ? "bg-moss"
                      : st.status === "playing"
                      ? "bg-lime motion-safe:animate-pulse"
                      : st.status === "waiting"
                        ? "bg-amber"
                        : st.status === "asking"
                          ? "bg-sky motion-safe:animate-pulse"
                          : "bg-muted/60",
                  )}
                />
                <span className="hidden max-w-[140px] truncate text-ink-2 sm:inline">{tutorStatus}</span>
              </span>
            </button>

            <span className="hidden rounded-full border border-line bg-cream/90 px-2.5 py-1 text-[11.5px] font-medium tabular-nums text-ink-2 md:inline-flex">
              <span aria-hidden="true">
                Part {(beat?.section ?? 0) + 1}/{titles.length}
              </span>
              <span className="sr-only">
                Part {(beat?.section ?? 0) + 1} of {titles.length}
              </span>
            </span>

            {offline && (
              <span className="hidden rounded-full border border-amber/30 bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber sm:inline" title="This lesson was made without an AI model">
                Simple
              </span>
            )}

            <button
              type="button"
              onClick={focus ? exitFocus : enterFocus}
              aria-label={focus ? "Leave full screen" : "Full screen"}
              title={focus ? "Leave full screen (Esc)" : "Full screen"}
              className="grid size-8 place-items-center rounded-lg text-muted transition hover:bg-sage/70 hover:text-ink active:scale-95"
            >
              {focus ? <Minimize2 className="size-4" strokeWidth={1.75} /> : <Maximize2 className="size-4" strokeWidth={1.75} />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setPanel(panel === "more" ? null : "more")}
                aria-expanded={panel === "more"}
                aria-label="More: lesson outline, replay, speed and voice"
                title="Options"
                className={cn(
                  "grid size-8 place-items-center rounded-lg text-muted transition hover:bg-sage/70 hover:text-ink active:scale-95",
                  panel === "more" && "bg-sage/85 text-ink",
                )}
              >
                <MoreVertical className="size-4" strokeWidth={1.75} />
              </button>

              {panel === "more" && (
                <OptionsPopover
                  st={st}
                  titles={titles}
                  engine={engine}
                  captions={captions}
                  setCaptions={setCaptions}
                  showAvatar={showAvatar}
                  setShowAvatar={setShowAvatar}
                  canSpeak={canSpeak}
                  onClose={() => setPanel(null)}
                  onFollow={() => boardNavRef.current?.followTutor()}
                  onRestart={restartLesson}
                />
              )}
            </div>
          </div>
        </header>
      )}

      {/* Floating Slide-Over Lesson Outline Drawer */}
      {started && panel === "outline" && (
        <>
          <button type="button" aria-label="Close outline" tabIndex={-1} className="fixed inset-0 z-30 cursor-default bg-black/40 backdrop-blur-[1px]" onClick={() => setPanel(null)} />
          <aside
            role="dialog"
            aria-label="Lesson outline"
            className="absolute left-3 top-14 z-40 max-h-[min(70svh,460px)] w-[min(19rem,calc(100vw-24px))] animate-rise overflow-y-auto rounded-2xl border border-line bg-paper/96 p-3 shadow-[var(--shadow-lift)] backdrop-blur-xl scroll-thin"
          >
            <div className="mb-2 flex items-center justify-between px-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Lesson outline</p>
              <span className="rounded-md bg-sage/75 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink-2">
                {completedParts}/{titles.length}
              </span>
            </div>
            <OutlineList st={st} titles={titles} engine={engine} onPick={() => setPanel(null)} onFollow={() => boardNavRef.current?.followTutor()} />
          </aside>
        </>
      )}

      {/* Full-bleed Spatial Dark Studio Canvas */}
      <div className={cn("wb-board relative min-h-0 flex-1 overflow-hidden", started && "wb-stage")}>
        {started && (
          <AskFnContext.Provider value={askGraph}>
          <CodeReviewContext.Provider value={reviewer}>
          <Board
            st={st}
            titles={titles}
            engine={engine}
            onOpenTool={onOpenTool}
            onAskAgain={raiseHand}
            voiceMode={voiceMode}
            onRestart={restartLesson}
            bottomInset={dockInsetFor(dockStack, sideDock)}
            sideDock={sideDock}
            navRef={boardNavRef}
            onNavChange={setSheetNav}
            following={following}
            onFollowing={setFollowing}
          />
          </CodeReviewContext.Provider>
          </AskFnContext.Provider>
        )}

        {!started && (
          <Intro
            content={content}
            offline={offline}
            canSpeak={canSpeak}
            sound={st.sound}
            onSound={(v) => engine.setSound(v)}
            from={fromSection}
            fromStep={fromStep}
            fromLab={parsedStep?.isLab}
            onStart={start}
          />
        )}

        {/* Voice Notice floating cleanly above bottom dock if needed */}
        {started && (
          <div
            ref={dockStackRef}
            data-wb-dock-stack
            data-wb-dock-side={sideDock ? "" : undefined}
            className={cn(
              "pointer-events-none absolute z-20 flex flex-col items-center gap-2",
              // A phone held sideways: the dock stands on the right, the full height free for writing beside it.
              // It stands on the bottom and is only as tall as what it holds, kept below the top of the screen.
              sideDock ? "bottom-2 right-3 max-h-[calc(100%-1rem)] w-[min(296px,38vw)] overflow-y-auto" : "inset-x-0 bottom-3 px-3 sm:bottom-4",
            )}
          >
            <div className="pointer-events-auto w-full max-w-[560px]">
              {st.blocked && st.status === "paused" ? (
                <TapToContinue onTap={toggle} />
              ) : (
                <VoiceNotice sound={st.sound} captions={captions} onCaptions={() => setCaptions(true)} />
              )}
            </div>

            {/* "Follow tutor" pill: only while the student has moved away from the tutor's board */}
            {!following && (
              <button
                type="button"
                onClick={() => boardNavRef.current?.followTutor()}
                aria-label="Follow tutor"
                className="pointer-events-auto inline-flex animate-rise items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-[12px] font-semibold text-paper shadow-[var(--shadow-lift)] transition hover:bg-ink-2 active:scale-95"
              >
                <Focus className="size-3.5" strokeWidth={2} />
                Follow tutor
              </button>
            )}

            {/* Centered Two-Tier Frosted Bottom Studio Dock */}
            <BottomDock
              st={st}
              beat={beat}
              engine={engine}
              captions={captions}
              setCaptions={setCaptions}
              onJump={onJump}
              onToggle={toggle}
              playing={playing}
              inputRef={askInput}
              voiceMode={voiceMode}
              setVoiceMode={setVoiceMode}
              listening={voiceListening}
              setListening={setVoiceListening}
              resetSignal={voiceReset}
              language={typeof set.options?.language === "string" ? set.options.language : undefined}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Questions the tutor asks, and "does that make sense?"               */
/* ------------------------------------------------------------------ */

const LETTERS = ["A", "B", "C", "D"];

// The labs load only when a lesson has one, so other lessons stay light.
const LabCard = dynamic(() => import("../labs/LabCard"), {
  loading: () => <div className="mt-4 h-40 rounded-2xl border border-line bg-sage/40 motion-safe:animate-pulse" />,
});

/** A lab on the board: live while the tutor waits on it (also when it comes back after a student's question). */
function LabSlot({ beat, st, engine }: { beat: Beat; st: LessonState; engine: LessonEngine }) {
  const askFn = useContext(AskFnContext);
  const w = st.status === "waiting" && st.waiting?.kind === "lab" ? st.waiting.key : null;
  const live = !!w && (w === beat.key || st.beats.some((b) => b.key === w && b.labOf === beat.key));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [live]);
  const outcome = st.labs[beat.key];
  // Also when the student pressed Next before the tutor reached the lab: on a phone no lab is drawn at all.
  const labsHere = useLabsHere();
  if (outcome?.onPhone || labsHere === false) return <LabOnBiggerScreen beat={beat} />;
  return (
    <div ref={ref} data-wb-key={`${beat.key}/lab`}>
      <LabStepContext.Provider value={beat.labOf ?? beat.key}>
        <LabAskContext.Provider value={askFn ? { ask: askFn, step: beat.labOf ?? beat.key } : null}>
          <LabCard lab={beat.lab!} live={live} outcome={outcome} onFinish={(o) => engine.finishLab(o)} />
        </LabAskContext.Provider>
      </LabStepContext.Provider>
    </div>
  );
}

/** In a lab's place on a phone: labs open on a laptop, desktop or tablet, and the lesson goes on without it. */
function LabOnBiggerScreen({ beat }: { beat: Beat }) {
  const title = beat.lab?.title?.trim();
  return (
    <div
      data-wb-key={`${beat.key}/lab`}
      data-wb-lab-phone=""
      role="note"
      className="mt-3 flex items-start gap-3 rounded-2xl border border-dashed border-line bg-cream/70 px-4 py-3"
    >
      <Laptop className="mt-0.5 size-5 shrink-0 text-moss" strokeWidth={1.75} aria-hidden />
      <p className="text-[14px] leading-snug text-ink">
        <span className="font-medium">{title ? `The lab “${title}”` : "This lab"} opens on a laptop, desktop or tablet.</span>{" "}
        <span className="text-muted">Open this lesson there to try it. The lesson carries on here.</span>
      </p>
    </div>
  );
}

function CheckCard({ beat, st, engine }: { beat: Beat; st: LessonState; engine: LessonEngine }) {
  const check = beat.check!;
  const picked = st.answers[beat.key];
  const waitingKey = st.status === "waiting" && st.waiting?.kind === "check" ? st.waiting.key : null;
  const waitingHere = !!waitingKey && (waitingKey === beat.key || st.beats.some((b) => b.key === waitingKey && b.checkOf === beat.key));
  const answered = picked !== undefined;
  return (
    <div
      className={cn(
        "wb-check mt-5 max-w-[38rem] animate-rise overflow-hidden rounded-2xl border bg-paper shadow-[var(--shadow-soft)] transition-colors",
        waitingHere ? "border-moss/50 ring-2 ring-lime/50" : "border-line",
      )}
      role="group"
      aria-label="Quick question from your tutor"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line/80 bg-cream/80 px-4 py-2.5">
        <p className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-wider text-moss">
          <span className="grid size-5 place-items-center rounded-md bg-lime text-ink">
            <HelpCircle className="size-3" strokeWidth={1.9} />
          </span>
          Quick question
        </p>
        {waitingHere && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-lime px-2.5 py-0.5 text-[11px] font-semibold text-ink">
            <span className="size-1.5 rounded-full bg-ink motion-safe:animate-pulse" aria-hidden="true" />
            Your turn
          </span>
        )}
      </div>
      <div className="p-4 sm:p-5">
        <p className="text-[16px] font-semibold leading-snug text-ink sm:text-[17px]">{check.prompt}</p>
        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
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
                  "flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-[14px] font-medium transition",
                  right
                    ? "border-moss/50 bg-lime/35 text-ink"
                    : wrong
                      ? "border-coral/50 bg-coral/15 text-ink"
                      : "border-line bg-cream/65 text-ink-2",
                  waitingHere && "hover:border-moss/50 hover:bg-sage/50 active:scale-[0.99]",
                  !waitingHere && !answered && "opacity-55",
                )}
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-lg text-[11.5px] font-bold transition-colors",
                    right ? "bg-lime text-ink" : wrong ? "bg-coral text-paper" : "bg-sage/80 text-ink-2",
                  )}
                >
                  {right ? <Check className="size-3.5" strokeWidth={2} /> : wrong ? <X className="size-3.5" strokeWidth={2} /> : LETTERS[i]}
                </span>
                <span className="min-w-0 flex-1 leading-snug">{o}</span>
              </button>
            );
          })}
        </div>
        {waitingHere && <p className="mt-3 text-[12px] text-muted">Pick an answer (or press 1–{check.options.length}). Ask a question below if you&apos;re not sure.</p>}
        {answered && <CheckExplanation check={check} picked={picked} />}
      </div>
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
      className={cn(
        "mt-3 rounded-xl border px-3.5 py-2.5 text-[13.5px] leading-relaxed text-ink-2",
        right ? "border-lime/30 bg-lime/10" : "border-coral/30 bg-coral/10",
      )}
    >
      {right ? (
        <p><b className="text-lime">That&apos;s right.</b> {check.explain}</p>
      ) : (
        <>
          <p>
            <b className="text-coral">Not quite.</b> {whyNot ? <>&ldquo;{check.options[picked]}&rdquo; isn&apos;t it: {whyNot}</> : null}
          </p>
          <p className="mt-1">
            The answer is <b className="text-ink">{check.options[check.answer]}</b>.{check.explain ? <> {check.explain}</> : null}
          </p>
        </>
      )}
    </div>
  );
}

function ConfirmChips({ engine, onAskAgain, voiceMode = false }: { engine: LessonEngine; onAskAgain: () => void; voiceMode?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const followUp = (question: string, shown: string) => {
    setError(null);
    engine.ask(question, { shown, keepPlace: true }).catch(() => setError("Sorry, I couldn't answer that just now. You can carry on or ask again."));
  };
  const chip = "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-cream/80 px-3.5 text-[13px] font-medium text-ink transition hover:bg-sage/60";
  return (
    <div className="mt-4 max-w-[36rem] animate-rise rounded-2xl border border-line bg-paper p-3.5 shadow-[var(--shadow-soft)]" role="group" aria-label="Did the answer help?">
      <p className="mb-2.5 text-[12px] font-medium text-muted">Did that clear it up?</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="lime" size="sm" className="h-9 rounded-xl px-3.5" icon={<Check className="size-4" strokeWidth={1.75} />} onClick={() => engine.continueLesson()}>
          Yes, carry on
        </Button>
        <button
          type="button"
          className={chip}
          onClick={() => {
            setError(null);
            engine.explainSimpler().catch(() => setError("Sorry, I couldn't explain it again just now. You can carry on or ask again."));
          }}
        >
          Explain it more simply
        </button>
        <button type="button" className={chip} onClick={() => followUp("Give me a concrete, worked example of that on the board.", "Give me an example")}>
          <Sparkles className="size-3.5 text-moss" strokeWidth={1.75} />
          Give an example
        </button>
        <button type="button" className={chip} onClick={() => followUp("Explain that in more detail step by step on the board.", "Explain in more detail")}>
          <Layers className="size-3.5 text-moss" strokeWidth={1.75} />
          Explain in more detail
        </button>
        <button
          type="button"
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-medium text-muted transition hover:bg-sage/60 hover:text-ink"
          onClick={onAskAgain}
        >
          <Hand className="size-3.5" strokeWidth={1.75} />
          Ask something else
        </button>
      </div>
      <p className="mt-2.5 flex items-center gap-1.5 text-[12px] text-muted" data-wb-confirm-hint>
        {voiceMode ? (
          <>
            <Mic className="size-3.5 shrink-0 text-coral" strokeWidth={1.9} />
            Listening for your follow-up, or pick an option
          </>
        ) : (
          <>
            <Mic className="size-3.5 shrink-0 text-moss" strokeWidth={1.9} />
            Or tap the mic and say it, or type your question below.
          </>
        )}
      </p>
      {error && <div className="mt-2.5"><ErrorNote>{error}</ErrorNote></div>}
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
  // A lab link opened on a phone starts the part; the lab itself opens on a laptop, desktop or tablet.
  const labsHere = useLabsHere();
  const words = content.sections.reduce((a, s) => a + s.steps.reduce((b, x) => b + (x.say ? x.say.split(/\s+/).length : 0), 0), 0);
  const minutes = Math.max(1, Math.round(words / 140 + content.sections.length * 0.15));
  return (
    <div className="absolute inset-0 overflow-y-auto scroll-thin">
      <div className="flex min-h-full items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-lg animate-rise">
          <div className="flex items-center gap-3">
            <div className="shrink-0 rounded-2xl border border-line bg-paper p-1 shadow-[var(--shadow-soft)]">
              <Avatar speaking={false} size={52} mood="happy" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Whiteboard lesson</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-paper/90 px-2.5 py-0.5">
                  <Layers className="size-3 text-moss" strokeWidth={1.75} />
                  {content.sections.length} {content.sections.length === 1 ? "part" : "parts"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-paper/90 px-2.5 py-0.5">
                  <Clock className="size-3 text-moss" strokeWidth={1.75} />
                  ~{minutes} min
                </span>
              </div>
            </div>
          </div>

          <h2 className="mt-5 font-display text-[1.75rem] font-bold leading-[1.15] tracking-[-0.025em] text-ink sm:text-[2.1rem]">
            {content.title}
          </h2>

          {/* Signature YouLearn-style warm butter-cream highlighted topic list */}
          <ol className="mt-5 space-y-2">
            {content.sections.map((s, i) => {
              const isNext = from > 0 && i === from;
              return (
                <li key={i} className="flex items-baseline gap-2.5 text-[14.5px] leading-snug">
                  <span className="w-5 shrink-0 text-right font-mono text-[12px] font-medium text-muted">{i + 1}.</span>
                  <span className="min-w-0 flex-1">
                    <span className="inline rounded-[5px] bg-lime/80 px-2 py-0.5 font-medium text-ink box-decoration-clone">
                      {s.title}
                    </span>
                    {isNext && (
                      <span className="ml-2 inline-flex items-center rounded-full bg-lime/20 px-2 py-0.5 text-[11px] font-semibold text-lime">
                        Your next step
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>

          <p className="mt-5 text-[13.5px] leading-relaxed text-muted">
            Would you like to walk through all {content.sections.length} {content.sections.length === 1 ? "part" : "parts"} step by step?
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            {fromStep ? (
              <>
                <button
                  type="button"
                  onClick={() => onStart(from, fromStep)}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[14px] font-semibold text-paper shadow-[var(--shadow-soft)] transition hover:bg-ink-2 active:scale-[0.98]"
                >
                  <Play className="size-4 fill-current" strokeWidth={1.75} />
                  {fromLab && labsHere !== false ? `Open lab in part ${from + 1}` : `Start at part ${from + 1}`}
                </button>
                <button
                  type="button"
                  onClick={() => onStart(0)}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-line bg-paper px-4 text-[13.5px] font-medium text-ink transition hover:bg-sage/60"
                >
                  From the beginning
                </button>
              </>
            ) : from > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => onStart(from)}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[14px] font-semibold text-paper shadow-[var(--shadow-soft)] transition hover:bg-ink-2 active:scale-[0.98]"
                >
                  <Play className="size-4 fill-current" strokeWidth={1.75} />
                  Start at part {from + 1}
                  {(content.sections[from]?.title ?? "").length <= 24 ? `: ${content.sections[from]?.title}` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => onStart(0)}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-line bg-paper px-4 text-[13.5px] font-medium text-ink transition hover:bg-sage/60"
                >
                  From the beginning
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onStart(0)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[14px] font-semibold text-paper shadow-[var(--shadow-soft)] transition hover:bg-ink-2 active:scale-[0.98]"
              >
                <Play className="size-4 fill-current" strokeWidth={1.75} />
                Start lesson
              </button>
            )}
            {canSpeak && (
              <button
                type="button"
                aria-pressed={sound}
                onClick={() => onSound(!sound)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-line bg-paper px-4 text-[13.5px] font-medium text-ink-2 transition hover:bg-sage/60 hover:text-ink"
              >
                {sound ? <Volume2 className="size-4" strokeWidth={1.75} /> : <VolumeX className="size-4" strokeWidth={1.75} />}
                {sound ? "Sound on" : "Sound off"}
              </button>
            )}
          </div>

          {!canSpeak && <p className="mt-3 text-[13px] text-muted">This browser can&apos;t read aloud, so live captions will guide you through the lesson.</p>}
          {offline && (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-amber/25 bg-amber/10 px-3 py-2.5 text-[12.5px] leading-relaxed text-amber">
              <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              This lesson was made without an AI model, so it simply walks through your material. Connect a model for a full lesson.
            </p>
          )}
          <p className="mt-6 hidden items-center gap-2 text-[12px] text-muted sm:flex">
            <span>Shortcuts:</span>
            <kbd className="rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10.5px] text-ink-2">Space</kbd>
            <span>pause</span>
            <kbd className="rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10.5px] text-ink-2">←</kbd>
            <kbd className="rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10.5px] text-ink-2">→</kbd>
            <span>step</span>
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Board — Horizontal Sliding Dark Studio Sheets                       */
/* ------------------------------------------------------------------ */

interface SheetItem {
  beat: Beat;
  bi: number;
  firstOfSection: boolean;
  showLab: boolean;
  showCheck: boolean;
  showConfirm: boolean;
  showThinking: boolean;
}

/**
 * One piece of the board that gets its own place: what a step writes, or the question card, lab or chips that come
 * up after it. They are placed separately because they appear later; each takes the next free space when it shows,
 * so nothing that comes later can push a full column over its edge.
 */
interface BoardBlock {
  key: string;
  item: SheetItem | null;
  part: "main" | "lab" | "check" | "confirm" | "thinking" | "done";
  /** Extra room to keep under it for what it will still grow by (a question's answer note). */
  reserve: number;
}

interface BoardSheet {
  id: string;
  /** The board's columns, left to right; each holds pieces top to bottom. */
  cols: BoardBlock[][];
}

/** Key the end-of-lesson card is placed under. */
const DONE_KEY = "__done";
/** Room kept under an unanswered question for the note that explains the answer. */
const CHECK_NOTE_ROOM = 96;

function Board({
  st,
  titles,
  engine,
  onOpenTool,
  onAskAgain,
  voiceMode,
  onRestart,
  bottomInset,
  sideDock = false,
  navRef,
  onNavChange,
  following,
  onFollowing,
}: {
  st: LessonState;
  titles: string[];
  engine: LessonEngine;
  onOpenTool?: StudyViewProps<Content>["onOpenTool"];
  onAskAgain: () => void;
  voiceMode?: boolean;
  onRestart: () => void;
  /** Height of the floating bottom stack, in px. */
  bottomInset: number;
  /** The dock stands on the board's right (a phone held sideways), not under the writing. */
  sideDock?: boolean;
  navRef: RefObject<{ followTutor: () => void; scrollToSheet: (i: number) => void } | null>;
  onNavChange: (nav: { shown: number; total: number; live: number }) => void;
  following: boolean;
  onFollowing: (v: boolean) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [stageRef, stage] = useSize<HTMLDivElement>();
  const steadyHeight = useSteadyHeight(stage.height, stage.width);
  const width = stage.width;
  const narrow = width > 0 && width < 560;
  const done = st.status === "done";
  const visible = useMemo(() => st.beats.slice(0, st.idx + 1), [st.beats, st.idx]);
  const shownChecks = useMemo(() => visibleCheckKeys(visible), [visible]);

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

  // Every step that shows something on the board, in order.
  const items = useMemo<SheetItem[]>(() => {
    const out: SheetItem[] = [];
    for (let bi = 0; bi < visible.length; bi++) {
      const b = visible[bi];
      const item: SheetItem = {
        beat: b,
        bi,
        firstOfSection: startsSection(visible, bi),
        // A lab in the lesson's last step stays on the board once the lesson ends, also if Next went past it.
        showLab: !!(b.lab && !b.labOf && (bi < st.idx || (bi === st.idx && (done || st.waiting?.key === b.key || st.labs[b.key] !== undefined)))),
        showCheck: !!(b.check && shownChecks.has(b.key) && (bi < st.idx || (bi === st.idx && (st.waiting?.key === b.key || st.answers[b.key] !== undefined)))),
        showConfirm: b.kind === "confirm" && bi === st.idx && st.status === "waiting",
        showThinking: b.kind === "question" && st.status === "asking" && bi === st.idx,
      };
      const hasVisual = item.firstOfSection || b.board.length > 0 || item.showLab || item.showCheck || item.showConfirm || item.showThinking;
      if (!hasVisual && out.length) continue;
      out.push(item);
    }
    return out;
  }, [visible, st.idx, st.waiting?.key, st.labs, st.answers, st.status, shownChecks, done]);

  // Where each step sits: board and column. Measured after drawing (see the layout effect below); a step keeps its
  // place once it has one, so earlier writing never moves. A new board width starts the layout again.
  const sideRoom = sideDock ? sideDockRoom(typeof window === "undefined" ? width : window.innerWidth) : 0;
  const cols = columnsFor(Math.max(0, width - 96 - sideRoom));
  const [layout, setLayout] = useState<{ sig: string; map: Map<string, Slot> }>({ sig: "", map: new Map() });
  // Width a step's writing gets in a column. Diagrams and equations size themselves from it on their first drawing,
  // so a step is measured at its final height before it is given a place.
  const [colW, setColW] = useState(0);
  // The room for writing: when the board or the dock under it changes size (a voice notice comes or goes, the phone
  // turns), the board is laid out again so nothing ends up under the dock or cut off.
  // Room kept for the dock only grows (captions going from one line to two, a voice notice), so the board isn't laid
  // out again every time the captions change length.
  const [dockRoom, setDockRoom] = useState(150);
  // Beside a side dock the stack's height says nothing about room under the writing.
  if (!sideDock && bottomInset + 20 > dockRoom) setDockRoom(bottomInset + 36);
  const bottomRoom = sideDock ? 14 : dockRoom;
  const writeHeight = steadyHeight - bottomRoom;
  const sig = `${cols}:${Math.round(width / 8)}:${Math.round(writeHeight / 16)}:${sideRoom}`;
  const placed = useMemo(() => (layout.sig === sig ? layout.map : new Map<string, Slot>()), [layout, sig]);
  const blocks = useMemo<BoardBlock[]>(() => {
    const out: BoardBlock[] = [];
    for (const it of items) {
      const k = it.beat.key;
      if (it.firstOfSection || it.beat.board.length || out.length === 0) out.push({ key: k, item: it, part: "main", reserve: 0 });
      if (it.showLab) out.push({ key: `${k}/lab`, item: it, part: "lab", reserve: 0 });
      if (it.showCheck) out.push({ key: `${k}/check`, item: it, part: "check", reserve: st.waiting?.key === k && st.answers[k] === undefined ? CHECK_NOTE_ROOM : 0 });
      if (it.showConfirm) out.push({ key: `${k}/confirm`, item: it, part: "confirm", reserve: 0 });
      if (it.showThinking) out.push({ key: `${k}/thinking`, item: it, part: "thinking", reserve: 0 });
    }
    if (done) out.push({ key: DONE_KEY, item: null, part: "done", reserve: 0 });
    return out;
  }, [items, done, st.answers, st.waiting?.key]);
  const blockKeys = useMemo(() => blocks.map((bl) => bl.key), [blocks]);

  const sheets = useMemo<BoardSheet[]>(() => {
    const pending = lastSlot(blockKeys, placed);
    const out: BoardSheet[] = [];
    const sheetAt = (i: number) => {
      while (out.length <= i) out.push({ id: `sheet-${out.length}`, cols: Array.from({ length: cols }, () => []) });
      return out[i];
    };
    sheetAt(0);
    for (const bl of blocks) {
      const slot = placed.get(bl.key) ?? pending;
      sheetAt(slot.sheet).cols[Math.min(slot.col, cols - 1)].push(bl);
    }
    return out;
  }, [blocks, cols, blockKeys, placed]);

  // Measures the steps that have no place yet and gives them one: under the last step if they fit, else the next
  // column, else a new board. Runs before the browser paints, so a step never shows in the wrong place.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const missing = blockKeys.filter((k) => !placed.has(k));
    if (!missing.length) return;
    const colEl = track.querySelector<HTMLElement>("[data-wb-col]");
    if (!colEl) return;
    const colHeight = colEl.clientHeight;
    if (colHeight < 80) return;
    const cs = getComputedStyle(colEl);
    const innerW = Math.round(colEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    if (innerW > 0 && Math.abs(innerW - colW) > 4) {
      // Draw again at the known width first; this effect runs again and places the steps then.
      setColW(innerW); // eslint-disable-line react-hooks/set-state-in-effect -- measured from layout
      return;
    }
    const heights = new Map<string, number>();
    track.querySelectorAll<HTMLElement>("[data-wb-block]").forEach((n) => heights.set(n.dataset.wbBlock ?? "", n.offsetHeight));
    const measured = blocks.map((bl) => ({
      key: bl.key,
      height: (heights.get(bl.key) ?? 0) + (placed.has(bl.key) ? 0 : bl.reserve),
      startsSection: bl.part === "main" && Boolean(bl.item?.firstOfSection),
    }));
    // Measuring needs the drawn page, and the result must be in place before the browser paints.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLayout({ sig, map: placeBlocks(measured, placed, cols, colHeight) });
  }, [blocks, blockKeys, placed, cols, sig, colW]);

  let focusKey = "";
  if (done) focusKey = DONE_KEY;
  else {
    const b = st.beats[st.idx];
    if (st.status === "waiting" && b?.check) focusKey = `${b.key}/check`;
    else if (st.status === "waiting" && b?.kind === "confirm") focusKey = `${b.key}/confirm`;
    else if (b?.board.length) focusKey = b.board[b.board.length - 1].key;
    else if (b?.mark) focusKey = resolveMarkTarget(st.beats, st.idx, b.mark.target) ?? "";
  }

  const focusSheetIdx = useMemo(() => {
    if (!sheets.length) return 0;
    if (done) return sheets.length - 1;
    for (let si = sheets.length - 1; si >= 0; si--) {
      if (sheets[si].cols.some((c) => c.some((bl) => bl.item?.bi === st.idx))) return si;
    }
    return sheets.length - 1;
  }, [sheets, done, st.idx]);

  const [activeSheet, setActiveSheet] = useState(0);
  const scrollRaf = useRef<number | null>(null);
  // The board the student went to by hand, kept as the key of its first step: when the screen changes size the boards
  // are laid out again and renumbered, and this finds the same writing on its new board.
  const anchorKey = useRef<string | null>(null);
  const firstKeyOf = useCallback((idx: number) => sheets[idx]?.cols.flat()[0]?.key ?? null, [sheets]);
  // A new size throws the old places away; for one drawing every step sits on Board 1 (the browser then scrolls the
  // boards back to the start) until the steps are measured and placed again. The board in view is put back after that.
  const sizeChanged = layout.sig !== "" && layout.sig !== sig && layout.map.size > 0;
  const restorePending = useRef(false);

  // Set while the student moves the boards by hand (drag, swipe, wheel, board buttons, clicking a board),
  // so the scroll that follows can unlock follow mode. Programmatic glides never set it.
  const manual = useRef(false);
  const manualTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markManual = useCallback(() => {
    manual.current = true;
    if (manualTimer.current) clearTimeout(manualTimer.current);
    manualTimer.current = setTimeout(() => (manual.current = false), 1500);
  }, []);
  const followingRef = useRef(following);
  useEffect(() => {
    followingRef.current = following;
  }, [following]);
  const focusRef = useRef(focusSheetIdx);
  useEffect(() => {
    focusRef.current = focusSheetIdx;
  }, [focusSheetIdx]);

  const scrollToSheet = useCallback(
    (idx: number, instant = false, byHand = false) => {
      if (byHand) {
        const target = Math.max(0, Math.min(sheets.length - 1, idx));
        anchorKey.current = firstKeyOf(target);
        if (target !== focusRef.current) onFollowing(false);
        else onFollowing(true);
      }
      const track = trackRef.current;
      if (!track) return;
      const clamped = Math.max(0, Math.min(sheets.length - 1, idx));
      const el = track.querySelector<HTMLElement>(`[data-wb-sheet="${clamped}"]`);
      if (!el) return;
      const reduce = instant || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const targetLeft = el.offsetLeft - (track.clientWidth - el.clientWidth) / 2;
      track.scrollTo({ left: Math.max(0, targetLeft), behavior: reduce ? "auto" : "smooth" });
      setActiveSheet(clamped);
    },
    [sheets.length, onFollowing, firstKeyOf],
  );

  useEffect(() => {
    navRef.current = {
      followTutor: () => {
        onFollowing(true);
        scrollToSheet(focusSheetIdx);
      },
      scrollToSheet: (i: number) => scrollToSheet(i, false, true),
    };
  }, [navRef, scrollToSheet, focusSheetIdx, onFollowing]);

  const shownSheet = Math.min(activeSheet, Math.max(0, sheets.length - 1));
  useEffect(() => {
    onNavChange({ shown: shownSheet, total: sheets.length, live: focusSheetIdx });
  }, [shownSheet, sheets.length, focusSheetIdx, onNavChange]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || !sheets.length) return;
    const frame = requestAnimationFrame(() => {
      const sheetEl = track.querySelector<HTMLElement>(`[data-wb-sheet="${focusSheetIdx}"]`);
      if (!sheetEl) return;
      if (!followingRef.current) return; // the student is looking at another board
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const targetLeft = sheetEl.offsetLeft - (track.clientWidth - sheetEl.clientWidth) / 2;
      track.scrollTo({ left: Math.max(0, targetLeft), behavior: reduce ? "auto" : "smooth" });
      setActiveSheet(focusSheetIdx);

      if (focusKey) {
        const target = [...sheetEl.querySelectorAll<HTMLElement>("[data-wb-key]")].find((n) => n.dataset.wbKey === focusKey);
        // Columns only scroll when one step is taller than the column (a lab, say); keep the newest writing in view.
        const col = target?.closest<HTMLElement>("[data-wb-col]");
        if (target && col && col.scrollHeight > col.clientHeight + 2) {
          const ch = col.clientHeight;
          const top = target.getBoundingClientRect().top - col.getBoundingClientRect().top + col.scrollTop;
          const bottom = top + target.offsetHeight;
          const viewTop = col.scrollTop;
          if (top < viewTop + ch * 0.04 || bottom > viewTop + ch * 0.96) {
            let want = bottom - ch * 0.9;
            if (top - want < ch * 0.04) want = top - ch * 0.04;
            col.scrollTo({ top: Math.max(0, want), behavior: reduce ? "auto" : "smooth" });
          }
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusKey, focusSheetIdx, sheets.length, st.animRun, width, following]);

  // After the boards are laid out again for a new size, show the same board without a glide: the tutor's board when
  // following, else the board holding the writing the student went back to.
  useLayoutEffect(() => {
    if (sizeChanged) restorePending.current = true;
  }, [sizeChanged]);
  useLayoutEffect(() => {
    if (!restorePending.current || sizeChanged || layout.sig !== sig || !sheets.length) return;
    const track = trackRef.current;
    if (!track) return;
    restorePending.current = false;
    let idx = focusSheetIdx;
    if (!followingRef.current) {
      const key = anchorKey.current;
      const found = key ? sheets.findIndex((sh) => sh.cols.some((c) => c.some((bl) => bl.key === key))) : -1;
      idx = found >= 0 ? found : Math.min(activeSheet, sheets.length - 1);
    }
    const el = track.querySelector<HTMLElement>(`[data-wb-sheet="${idx}"]`);
    if (el) track.scrollTo({ left: Math.max(0, el.offsetLeft - (track.clientWidth - el.clientWidth) / 2), behavior: "auto" });
    // Put back before the browser paints, so Board 1 never flashes up.
    setActiveSheet(idx);
  }, [sizeChanged, layout, sig, sheets, focusSheetIdx, activeSheet]);

  const onTrackScroll = () => {
    if (scrollRaf.current !== null) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null;
      const track = trackRef.current;
      if (!track) return;
      // The browser's own scroll while the boards are laid out again isn't the student's choice.
      if (restorePending.current) return;
      const center = track.scrollLeft + track.clientWidth / 2;
      let best = 0;
      let bestDist = Infinity;
      track.querySelectorAll<HTMLElement>("[data-wb-sheet]").forEach((el, idx) => {
        const mid = el.offsetLeft + el.clientWidth / 2;
        const d = Math.abs(mid - center);
        if (d < bestDist) {
          bestDist = d;
          best = idx;
        }
      });
      setActiveSheet(best);
      if (manual.current) {
        anchorKey.current = firstKeyOf(best);
        if (best !== focusRef.current && followingRef.current) onFollowing(false);
        else if (best === focusRef.current && !followingRef.current) onFollowing(true);
      }
    });
  };

  useEffect(() => {
    return () => {
      if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
      if (manualTimer.current) clearTimeout(manualTimer.current);
    };
  }, []);

  // One piece on the board: a step's part title and writing, or the question, lab or chips that follow it.
  const renderBlock = (bl: BoardBlock, firstInCol: boolean) => {
    if (bl.part === "done") return null;
    const item = bl.item!;
    const { beat: b, bi, firstOfSection } = item;
    if (bl.part !== "main")
      return (
        <div key={bl.key} data-wb-block={bl.key} className="pb-6">
          {bl.part === "lab" && <LabSlot beat={b} st={st} engine={engine} />}
          {bl.part === "check" && (
            <div data-wb-key={`${b.key}/check`}>
              <CheckCard beat={b} st={st} engine={engine} />
            </div>
          )}
          {bl.part === "confirm" && (
            <div data-wb-key={`${b.key}/confirm`}>
              <ConfirmChips engine={engine} onAskAgain={onAskAgain} voiceMode={voiceMode} />
            </div>
          )}
          {bl.part === "thinking" && (
            <p className="wb-thinking flex items-center gap-1 pl-1 text-[14px] font-medium text-moss" role="status">
              Thinking
              <span>.</span>
              <span style={{ animationDelay: "0.15s" }}>.</span>
              <span style={{ animationDelay: "0.3s" }}>.</span>
            </p>
          )}
        </div>
      );
    const animating = bi === st.animIdx;
    const plan = animating ? st.plan : null;
    const writesOwnHeading = b.board[0]?.type === "heading";
    return (
      <div key={b.key} data-wb-block={b.key} data-wb-section={firstOfSection ? "" : undefined} className="pb-6">
        {firstOfSection && (
          <SectionTitle
            key={plan ? `t@${st.animRun}` : "t"}
            n={b.section}
            title={titles[b.section] ?? ""}
            showTitle={!writesOwnHeading}
            divider={!firstInCol}
            timing={plan ? { delay: 0, duration: 600 } : null}
          />
        )}
        {!!b.board.length && (
          <div
            className={cn(
              "space-y-4",
              firstOfSection ? "mt-4" : firstInCol ? "" : b.kind === "lesson" ? "mt-1" : "mt-0",
              b.kind === "answer" && "rounded-r-2xl border-l-2 border-sky/70 bg-sky/[0.06] py-3 pl-4 pr-3.5",
            )}
          >
            {b.kind === "answer" && visible[bi - 1]?.kind === "question" && (
              <p className="-mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-sky/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-sky">
                <Sparkles className="size-3" strokeWidth={1.75} />
                Tutor&apos;s answer
              </p>
            )}
            {b.board.map((el) => {
              const t = plan?.elements.find((x) => x.key === el.key);
              const timing = t ? { delay: t.delay, duration: t.duration } : null;
              return (
                <BoardItem
                  key={plan ? `${el.key}@${st.animRun}` : el.key}
                  el={el}
                  timing={timing}
                  marks={marks.get(el.key)}
                  narrow={narrow}
                  question={b.kind === "question"}
                />
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const multi = sheets.length > 1;

  return (
    <BoardColumnWidth.Provider value={colW}>
    <div ref={stageRef} className="absolute inset-0 flex flex-col">
      <div
        ref={trackRef}
        onScroll={onTrackScroll}
        onWheel={markManual}
        onTouchMove={markManual}
        onPointerDown={(e) => {
          // A press on the scrollbar or a drag starts a manual move; a plain tap on the active board does not.
          if (e.pointerType !== "mouse" || e.target === e.currentTarget) markManual();
        }}
        className={cn(
          // The board's frame and margins are the same from the first board on, so its size never changes when the
          // second board appears (that would reflow writing that was already placed).
          "flex min-h-0 flex-1 snap-x snap-mandatory gap-4 overflow-x-auto overflow-y-hidden px-3 py-3 scroll-thin sm:gap-6 sm:px-8 sm:py-5",
          // Sideways on a phone every pixel of height and width counts: slimmer margins round the boards.
          sideDock && "py-2 sm:px-3 sm:py-2",
        )}
      >
        {sheets.map((sheet, si) => {
          const isActive = si === shownSheet;
          return (
            <section
              key={sheet.id}
              data-wb-sheet={si}
              aria-label={`Board ${si + 1} of ${sheets.length}`}
              onClick={multi && !isActive ? () => scrollToSheet(si, false, true) : undefined}
              className={cn(
                "wb-sheet relative h-full shrink-0 snap-center overflow-y-auto overflow-x-hidden scroll-thin motion-safe:transition-[opacity,transform,border-color] motion-safe:duration-300",
                "w-[calc(100%-12px)] rounded-2xl border sm:w-[calc(100%-96px)]",
                sideDock && "sm:w-[calc(100%-24px)]",
                !multi && "border-line",
                multi && (isActive
                  ? "border-line opacity-100 scale-100 shadow-[var(--shadow-soft)]"
                  : "cursor-pointer border-line/60 opacity-55 scale-[0.988] hover:opacity-85"),
              )}
            >
              {multi && (
                <span className="pointer-events-none absolute right-4 top-3.5 z-10 rounded-full border border-line bg-paper/90 px-2.5 py-0.5 text-[10.5px] font-medium tabular-nums text-muted">
                  Board {si + 1}
                </span>
              )}
              <div
                className={cn("flex h-full w-full pt-7 sm:pt-9", cols > 1 ? "px-5 sm:px-10" : "justify-center px-1 sm:px-6", sideDock && "pt-8 sm:px-2 sm:pt-8")}
                // Columns end above the floating dock stack (dock, voice strip, voice notice).
                style={{ paddingBottom: bottomRoom, paddingRight: sideRoom || undefined }}
              >
                {sheet.cols.map((col, ci) => (
                  <div
                    key={ci}
                    data-wb-col={ci}
                    className={cn(
                      "wb-col relative h-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden scroll-thin",
                      // Underlines and circles reach a little past the writing; the column's padding keeps them in view.
                      cols > 1 ? "px-5 sm:px-7" : "max-w-[700px] px-4 sm:px-6",
                      cols > 1 && ci > 0 && "border-l border-dashed border-line",
                    )}
                  >
                    {col.map((bl, ii) => renderBlock(bl, ii === 0))}
                    {col.some((bl) => bl.part === "done") && (
                      <div data-wb-block={DONE_KEY} className="pb-6">
                        <div data-wb-key="__done" className="animate-rise overflow-hidden rounded-2xl border border-line bg-paper shadow-[var(--shadow-soft)]">
                    <div className="border-b border-line/80 bg-cream/80 px-5 py-4 sm:px-6">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-lime/20 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-lime">
                        <CheckCircle2 className="size-3" strokeWidth={1.75} /> Completed
                      </span>
                      <p className="mt-2 font-display text-[1.6rem] font-bold leading-tight text-ink">That&apos;s the lesson!</p>
                      <p className="mt-0.5 text-[13.5px] text-muted">You covered all {titles.length} parts:</p>
                    </div>
                    <div className="p-5 sm:p-6">
                      <ul className="grid gap-2 sm:grid-cols-2">
                        {titles.map((t, i) => (
                          <li key={i} className="flex items-start gap-2 rounded-xl border border-line/80 bg-cream/65 px-3 py-2 text-[13px] text-ink-2">
                            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-lime/25 text-lime">
                              <Check className="size-2.5" strokeWidth={2} />
                            </span>
                            <span className="leading-snug">{t}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={onRestart}
                          className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13.5px] font-semibold text-paper transition hover:bg-ink-2"
                        >
                          <RotateCcw className="size-3.5" strokeWidth={1.75} />
                          Watch again
                        </button>
                        {onOpenTool && (
                          <Button variant="lime" className="rounded-full" onClick={() => onOpenTool("quiz")}>
                            Quiz me on this
                          </Button>
                        )}
                        {onOpenTool && (
                          <button
                            type="button"
                            onClick={() => onOpenTool("flashcards")}
                            className="inline-flex h-10 items-center rounded-full border border-line bg-paper px-4 text-[13.5px] font-medium text-ink transition hover:bg-sage/60"
                          >
                            Make flashcards
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
    </BoardColumnWidth.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Centered Floating Bottom Studio Dock (Captions + Controls + Ask)    */
/* ------------------------------------------------------------------ */

/** One listening turn. Callbacks from an older turn (after cancel, typing or a new turn) are ignored. */
interface ListenTurn {
  rec: RecognitionLike;
  /** Hands-free turn started by live voice mode (vs. a single tap of the mic). */
  auto: boolean;
  /** Throw away whatever was heard (Cancel, typing, leaving voice mode). */
  discard: boolean;
  done: boolean;
  finalText: string;
  heard: string;
  error: string | null;
}

const RELISTEN_DELAY_MS = 450;
const DIDNT_HEAR = "Didn't hear anything — tap the mic or pick an option.";

function BottomDock({
  st,
  beat,
  engine,
  captions,
  setCaptions,
  onJump,
  onToggle,
  playing,
  inputRef,
  voiceMode,
  setVoiceMode,
  listening,
  setListening,
  resetSignal,
  language,
}: {
  st: LessonState;
  beat: Beat | undefined;
  engine: LessonEngine;
  captions: boolean;
  setCaptions: (v: boolean) => void;
  onJump: (p: number) => void;
  onToggle: () => void;
  playing: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  voiceMode: boolean;
  setVoiceMode: (v: boolean) => void;
  listening: boolean;
  setListening: (v: boolean) => void;
  /** Changes when the lesson restarts: drop any listening turn and pending re-listen. */
  resetSignal: number;
  /** The lesson's language (study-set option), if it has one; speech recognition prefers it. */
  language?: string;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expandedCaption, setExpandedCaption] = useState(false);
  const canListen = useCanListen();
  const turnRef = useRef<ListenTurn | null>(null);
  const voiceModeRef = useRef(voiceMode);
  const textRef = useRef(text);
  /** After Cancel or typing, don't reopen the mic by itself until the next "Does that make sense?" or a mic tap. */
  const holdAutoRef = useRef(false);
  const silentRef = useRef(0);
  const confirmKeyRef = useRef<string | null>(null);
  const timersRef = useRef<Set<number>>(new Set());
  const beatKey = beat?.key ?? null;
  const beatKeyRef = useRef(beatKey);
  const asking = st.status === "asking";
  const waiting = st.status === "waiting";
  const done = st.status === "done";
  const confirmKey = st.status === "waiting" && st.waiting?.kind === "confirm" ? st.waiting.key : null;
  const at = SPEEDS.indexOf(st.rate as (typeof SPEEDS)[number]);
  const speedName = (r: number) => (r < 1 ? "Slower" : r === 1 ? "Normal" : r <= 1.25 ? "A bit faster" : "Faster");

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);
  useEffect(() => {
    textRef.current = text;
  }, [text]);

  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  };
  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current.clear();
  };

  const onConfirm = () => {
    const s = engine.getState();
    return s.status === "waiting" && s.waiting?.kind === "confirm";
  };

  /** Sends a question to the tutor. On the "Does that make sense?" beat it keeps the lesson's place. */
  const askTutor = async (q: string) => {
    if (!isOnline()) {
      setText(q);
      setError("You're offline. Your question is still in the box. Ask again when you're back online.");
      return;
    }
    setError(null);
    setText("");
    try {
      await engine.ask(q, onConfirm() ? { keepPlace: true } : {});
    } catch (e) {
      setText(q);
      setError(askFailureMessage(e));
    }
  };

  const submit = async () => {
    const q = text.trim();
    if (!q || asking) return;
    cancelTurn();
    await askTutor(q);
  };

  /** A finished spoken turn: route it (follow-up intents on the confirm beat), otherwise ask the tutor. */
  const handleSpoken = async (said: string) => {
    const q = said.trim();
    if (!q) return;
    if (engine.getState().status === "asking") return;
    if (classifySpokenFollowUp(q) === "ignore") {
      setText("");
      return;
    }
    if (voiceModeRef.current && onConfirm()) {
      const intent = classifySpokenFollowUp(q);
      if (intent === "ignore") {
        // Only filler ("uh", "hmm") or noise: don't send it to the tutor.
        setText("");
        return;
      }
      if (intent === "continue") {
        setText("");
        engine.continueLesson();
        return;
      }
      if (intent === "simpler") {
        setText("");
        setError(null);
        try {
          await engine.explainSimpler();
        } catch {
          // Keep the message up: don't reopen the mic by itself (which clears the error) until she taps it or the next beat.
          holdAutoRef.current = true;
          clearTimers();
          setError("Sorry, I couldn't explain it again just now. You can carry on or ask again.");
        }
        return;
      }
    }
    await askTutor(q);
  };
  const handleSpokenRef = useRef(handleSpoken);
  useEffect(() => {
    handleSpokenRef.current = handleSpoken;
  });

  function cancelTurn() {
    const turn = turnRef.current;
    if (!turn) return;
    turn.discard = true;
    turn.done = true;
    turnRef.current = null;
    try {
      turn.rec.abort();
    } catch {
      /* already stopped */
    }
    setListening(false);
  }

  /** Stops listening and uses what was heard (the Stop button). */
  const finishTurn = () => {
    const turn = turnRef.current;
    if (!turn) return;
    try {
      turn.rec.stop();
    } catch {
      /* already stopped */
    }
  };

  const startListening = (auto: boolean) => {
    const Rec = getRecognition();
    if (!Rec || turnRef.current) return;
    if (!auto) holdAutoRef.current = false;
    engine.pause();
    stopAll();
    const rec = new Rec();
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    rec.lang = resolveRecognitionLang(language, nav?.language, nav?.languages);
    rec.interimResults = true;
    rec.continuous = false;
    const turn: ListenTurn = { rec, auto, discard: false, done: false, finalText: "", heard: "", error: null };
    turnRef.current = turn;
    rec.onresult = (e) => {
      if (turn.done || turn.discard) return;
      let all = "";
      let finals = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        all += r[0].transcript;
        if (r.isFinal) finals += r[0].transcript;
      }
      turn.finalText = finals;
      turn.heard = all.trim();
      setText(all.trim());
    };
    rec.onerror = (e) => {
      if (turn.done) return;
      turn.error = e.error;
    };
    rec.onend = () => {
      if (turn.done) return;
      turn.done = true;
      if (turnRef.current === turn) turnRef.current = null;
      setListening(false);
      if (turn.discard) return;
      const said = (turn.finalText || turn.heard).trim();
      const err = turn.error;
      if (err === "not-allowed" || err === "service-not-allowed" || err === "audio-capture") {
        // Never keep reopening a blocked or missing microphone.
        clearTimers();
        holdAutoRef.current = true;
        setVoiceMode(false);
        setError(err === "audio-capture" ? "No microphone found. Check your mic or type your question." : micErrorMessage(err));
        return;
      }
      if (said && err !== "aborted") {
        if (voiceModeRef.current && onConfirm() && classifySpokenFollowUp(said) === "ignore") {
          // Only filler or noise: drop it, and count it like silence so noise can't reopen the mic forever.
          setText("");
          const d = decideSilentTurn({ silent: silentRef.current, auto: turn.auto, voiceMode: voiceModeRef.current, onConfirm: true });
          silentRef.current = d.silent;
          if (d.outcome === "relisten") {
            later(() => {
              if (voiceModeRef.current && !holdAutoRef.current && !turnRef.current && onConfirm() && !textRef.current.trim()) startListeningRef.current(true);
            }, RELISTEN_DELAY_MS * 2);
          } else if (d.outcome === "stop" || (!turn.auto && silentRef.current >= MAX_SILENT_RELISTENS)) {
            silentRef.current = MAX_SILENT_RELISTENS + 1;
            setError(DIDNT_HEAR);
          }
          return;
        }
        // A real reply: start the silence count again.
        silentRef.current = 0;
        setText(said);
        void handleSpokenRef.current(said);
        return;
      }
      if (err && err !== "no-speech" && err !== "aborted") {
        // Keep the message up: don't reopen the mic by itself until she taps it or the next "Does that make sense?".
        clearTimers();
        holdAutoRef.current = true;
        setError(micErrorMessage(err));
        return;
      }
      // Nothing heard.
      const d = decideSilentTurn({ silent: silentRef.current, auto: turn.auto, voiceMode: voiceModeRef.current, onConfirm: onConfirm() });
      silentRef.current = d.silent;
      if (d.outcome === "relisten") {
        later(() => {
          if (voiceModeRef.current && !holdAutoRef.current && !turnRef.current && onConfirm() && !textRef.current.trim()) startListeningRef.current(true);
        }, RELISTEN_DELAY_MS * 2);
        return;
      }
      if (d.outcome === "stop") {
        setError(DIDNT_HEAR);
        return;
      }
      if (!turn.auto || err === "no-speech") setError(micErrorMessage("no-speech"));
    };
    setError(null);
    try {
      rec.start();
      setListening(true);
    } catch {
      turn.done = true;
      turnRef.current = null;
      setListening(false);
      // Don't let hands-free mode retry a microphone that won't start, over and over.
      holdAutoRef.current = true;
      setError("Couldn't start the microphone. Try again or type.");
    }
  };
  const startListeningRef = useRef(startListening);
  useEffect(() => {
    startListeningRef.current = startListening;
  });

  useEffect(
    () => () => {
      const turn = turnRef.current;
      if (turn) {
        turn.discard = true;
        turn.done = true;
        try {
          turn.rec.abort();
        } catch {
          /* already stopped */
        }
      }
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current.clear();
    },
    [],
  );

  // Live voice mode: when the tutor reaches "Does that make sense?", open the mic again after a short beat.
  useEffect(() => {
    // Only a new "Does that make sense?" starts fresh. Leaving it while the tutor thinks (confirmKey null) and
    // coming back to the same one after a failed request must keep a hold set by that error.
    if (confirmKey && confirmKey !== confirmKeyRef.current) {
      confirmKeyRef.current = confirmKey;
      holdAutoRef.current = false;
      silentRef.current = 0;
    }
    if (!voiceMode || !confirmKey || listening || asking) return;
    if (holdAutoRef.current || textRef.current.trim()) return;
    if (silentRef.current > MAX_SILENT_RELISTENS) return; // heard nothing several times: wait for a tap
    const t = window.setTimeout(() => {
      if (!voiceModeRef.current || holdAutoRef.current || turnRef.current || !onConfirm() || textRef.current.trim()) return;
      if (silentRef.current > MAX_SILENT_RELISTENS) return;
      if (inputRef.current && document.activeElement === inputRef.current) return; // she is typing
      startListeningRef.current(true);
    }, RELISTEN_DELAY_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceMode, confirmKey, listening, asking]);

  // Moving to another beat starts the silence count again.
  useEffect(() => {
    if (beatKey !== beatKeyRef.current) {
      beatKeyRef.current = beatKey;
      if (silentRef.current > MAX_SILENT_RELISTENS) silentRef.current = 0;
    }
  }, [beatKey]);

  // The lesson restarted: drop the listening turn, pending re-listens and anything half-said.
  const resetRef = useRef(resetSignal);
  useEffect(() => {
    if (resetSignal === resetRef.current) return;
    resetRef.current = resetSignal;
    cancelTurn();
    clearTimers();
    holdAutoRef.current = false;
    silentRef.current = 0;
    setText("");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  // While the tutor is thinking about a question, don't keep the mic open.
  useEffect(() => {
    if (asking && turnRef.current) cancelTurn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking]);

  /** The mic button: starts live voice mode and listens; while listening, stops and sends what was heard. */
  const onMic = () => {
    if (listening) {
      finishTurn();
      return;
    }
    unlockVoice();
    if (canListen) setVoiceMode(true);
    silentRef.current = 0;
    startListening(false);
  };

  const leaveVoiceMode = () => {
    cancelTurn();
    holdAutoRef.current = true;
    setVoiceMode(false);
  };

  const cancelListening = () => {
    cancelTurn();
    holdAutoRef.current = true;
    setText("");
  };

  const voiceStrip = listening || voiceMode;
  const stripLabel = listening
    ? confirmKey && voiceMode
      ? "Listening… say yes, or ask for an example or more detail"
      : "Listening… speak your question"
    : asking
      ? "Voice mode on · thinking about your question"
      : confirmKey
        ? "Voice mode on · your turn to reply"
        : "Voice mode on · tap the mic to interrupt and ask";

  // Caption computation
  const say = beat?.say ?? "";
  const chunks = useMemo(() => splitForSpeech(say, 170), [say]);
  let ci = 0;
  for (let i = 0; i < chunks.length; i++) if (chunks[i].start <= st.charIndex) ci = i;
  const chunk = chunks[ci];
  const words = useMemo(() => (chunk ? splitWords(chunk.text).map((w) => ({ ...w, start: w.start + chunk.start, end: w.end + chunk.start })) : []), [chunk]);
  const cur = st.status === "playing" || st.status === "paused" ? wordAt(words, st.charIndex) : -1;
  const finished = say.length > 0 && st.charIndex >= say.length;

  let captionBody: ReactNode;
  if (asking) captionBody = <span className="text-muted">Thinking about your question…</span>;
  else if (waiting && st.waiting?.kind === "check") captionBody = <span className="font-medium text-moss">Your turn: pick an answer on the board.</span>;
  else if (done) captionBody = <span className="text-muted">Lesson finished. Watch again or test yourself.</span>;
  else if (!say) captionBody = <span className="text-muted/60">…</span>;
  else
    captionBody = words.map((w, i) => (
      <Fragment key={i}>
        {i > 0 && " "}
        <span className={cn("rounded px-0.5 transition-colors duration-150", i === cur && !finished ? "bg-lime font-medium text-ink" : i < cur || finished ? "text-ink" : "text-muted/65")}>
          {w.text}
        </span>
      </Fragment>
    ));

  const mainAction = asking
    ? { label: "Thinking…", icon: <Pause className="size-3.5" strokeWidth={1.75} />, disabled: true }
    : waiting
      ? { label: st.waiting?.kind === "check" ? "Answer on the board" : "Choose on the board", icon: <Play className="size-3.5" strokeWidth={1.75} />, disabled: true }
      : done
        ? { label: "Watch again", icon: <RotateCcw className="size-3.5" strokeWidth={1.75} />, disabled: false }
        : playing
          ? { label: "Pause the tutor", icon: <Pause className="size-3.5 fill-current" strokeWidth={1.75} />, disabled: false }
          : { label: "Continue", icon: <Play className="size-3.5 fill-current" strokeWidth={1.75} />, disabled: false };

  return (
    <div className="pointer-events-auto w-full max-w-[560px] rounded-2xl border border-line/90 bg-paper/95 p-2 shadow-[var(--shadow-lift)] backdrop-blur-xl" data-wb-dock data-wb-voice-mode={voiceMode ? "on" : "off"}>
      {captions && (
        <div className="flex items-start justify-between gap-2.5 px-2 pb-2 pt-0.5" data-wb-caption data-wb-char={st.charIndex}>
          <p className={cn("min-w-0 flex-1 text-[13px] leading-[1.45] text-ink-2", !expandedCaption && "line-clamp-2")}>
            {captionBody}
          </p>
          <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
            {!!beat?.pages.length && (
              <span className="[&_button]:border-line [&_button]:bg-sage/70 [&_button]:text-ink-2">
                <Pages pages={beat.pages} onJump={onJump} />
              </span>
            )}
            <button
              type="button"
              onClick={() => setExpandedCaption((v) => !v)}
              aria-label={expandedCaption ? "Collapse captions" : "Expand captions"}
              title={expandedCaption ? "Collapse captions" : "Expand captions"}
              className="grid size-6 place-items-center rounded-md text-muted transition hover:bg-sage/70 hover:text-ink"
            >
              {expandedCaption ? <Minimize2 className="size-3" strokeWidth={1.75} /> : <Maximize2 className="size-3" strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      )}

      {voiceStrip && (
        <div
          data-wb-voice-strip
          data-listening={listening ? "true" : "false"}
          className={cn(
            "mb-1.5 flex animate-rise items-center gap-2 rounded-xl border px-2.5 py-1.5",
            listening ? "border-coral/35 bg-coral/10" : "border-line bg-lime/25",
          )}
        >
          <span className="flex h-4 shrink-0 items-center gap-[3px]" aria-hidden="true">
            {listening ? (
              [0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className={cn("wb-voice-bar", i % 2 ? "bg-lime-2" : "bg-coral")}
                  style={{ animationDelay: `${i * 0.12}s`, height: `${10 + ((i * 7) % 7)}px` }}
                />
              ))
            ) : (
              <AudioLines className="size-4 text-moss" strokeWidth={1.9} />
            )}
          </span>
          <p role="status" aria-live="polite" className="min-w-0 flex-1 text-[12px] font-medium leading-snug text-ink">
            {stripLabel}
          </p>
          {listening && (
            <>
              <button
                type="button"
                onClick={finishTurn}
                className="inline-flex h-7 shrink-0 items-center rounded-full bg-ink px-2.5 text-[12px] font-semibold text-lime transition hover:bg-ink-2 active:scale-95"
              >
                Stop
              </button>
              <button
                type="button"
                onClick={cancelListening}
                aria-label="Cancel listening"
                title="Cancel listening"
                className="grid size-7 shrink-0 place-items-center rounded-full text-muted transition hover:bg-sage/70 hover:text-ink"
              >
                <X className="size-3.5" strokeWidth={2} />
              </button>
            </>
          )}
          {voiceMode && (
            <button
              type="button"
              onClick={leaveVoiceMode}
              aria-label="Turn off voice mode"
              title="Turn off voice mode"
              className="inline-flex h-7 shrink-0 items-center rounded-full border border-line bg-paper px-2.5 text-[12px] font-medium text-ink-2 transition hover:bg-sage/70 hover:text-ink"
            >
              <span className="sm:hidden">Off</span>
              <span className="hidden sm:inline">Voice mode off</span>
            </button>
          )}
        </div>
      )}

      <form
        className="flex items-center gap-1.5 rounded-xl border border-line/80 bg-cream/90 p-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <button
          type="button"
          onClick={onToggle}
          disabled={mainAction.disabled}
          aria-label={mainAction.label}
          title={mainAction.label}
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-line/80 bg-paper text-ink transition hover:bg-sage/65 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
        >
          {mainAction.icon}
        </button>

        <button
          type="button"
          onClick={() => engine.setRate(SPEEDS[(at + 1) % SPEEDS.length])}
          aria-label={`Voice speed: ${st.rate}x`}
          title={`Voice speed (${speedName(st.rate)})`}
          className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg px-2 text-[12px] font-semibold tabular-nums text-ink-2 transition hover:bg-sage/65 hover:text-ink active:scale-95"
        >
          {st.rate}×
        </button>

        <label htmlFor="wb-ask" className="sr-only">
          Ask the tutor a question
        </label>
        <input
          id="wb-ask"
          ref={inputRef}
          value={text}
          onChange={(e) => {
            // Switching to typing: drop what the mic heard so it isn't sent by itself.
            if (turnRef.current) {
              cancelTurn();
              holdAutoRef.current = true;
            }
            setText(e.target.value);
          }}
          onFocus={() => {
            engine.pause();
            stopAll();
          }}
          maxLength={1000}
          disabled={asking}
          placeholder={listening ? "Listening…" : "Ask a question or type your answer…"}
          className="h-9 min-w-0 flex-1 bg-transparent px-1.5 text-[13.5px] text-ink outline-none placeholder:text-muted/75 disabled:opacity-50"
        />

        {asking ? (
          <button
            type="button"
            onClick={() => engine.cancelAsk()}
            className="inline-flex h-9 shrink-0 items-center rounded-full border border-line bg-paper px-3 text-[12.5px] font-medium text-ink transition hover:bg-sage/65"
          >
            Cancel
          </button>
        ) : (
          <>
            {text.trim() && !listening && (
              <button
                type="submit"
                aria-label="Ask"
                title="Send question"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-lime shadow-sm transition hover:bg-ink-2 active:scale-95"
              >
                <ArrowUp className="size-4" strokeWidth={2} />
              </button>
            )}
            {canListen ? (
              <button
                type="button"
                onClick={onMic}
                disabled={asking}
                aria-label={listening ? "Stop listening" : voiceMode ? "Ask with your voice (voice mode on)" : "Ask with your voice"}
                aria-pressed={listening || voiceMode}
                title={listening ? "Stop listening and send" : "Ask with your voice"}
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-full shadow-sm transition active:scale-95",
                  listening ? "bg-coral text-paper motion-safe:animate-pulse" : voiceMode ? "bg-lime text-ink ring-2 ring-moss/40 hover:bg-lime-2" : "bg-ink text-lime hover:bg-ink-2",
                )}
              >
                {listening ? <MicOff className="size-4" strokeWidth={1.9} /> : <Mic className="size-4" strokeWidth={1.9} />}
              </button>
            ) : (
              !text.trim() && (
                <button
                  type="submit"
                  disabled
                  aria-label="Ask"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-sage/80 text-muted"
                >
                  <ArrowUp className="size-4" strokeWidth={2} />
                </button>
              )
            )}
          </>
        )}
      </form>

      {!captions && !!beat?.pages.length && (
        <div className="mt-1.5 flex items-center justify-between px-2 text-[11.5px] text-muted">
          <span className="flex items-center gap-1.5 [&_button]:bg-sage/70 [&_button]:text-ink-2">
            From your material <Pages pages={beat.pages} onJump={onJump} />
          </span>
          <button type="button" onClick={() => setCaptions(true)} className="text-muted hover:text-ink">
            Show captions
          </button>
        </div>
      )}

      {error && (
        <div className="mt-2 flex items-center gap-2 px-1" data-wb-voice-error>
          <div className="min-w-0 flex-1 text-[12.5px] text-coral" role="status">{error}</div>
          <button
            type="button"
            onClick={() => {
              setError(null);
              silentRef.current = 0;
              const s = engine.getState();
              if (s.status === "waiting" && s.waiting?.kind === "confirm") engine.continueLesson();
              else engine.play();
            }}
            className="shrink-0 rounded-lg bg-sage/75 px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-sage-2"
          >
            Carry on
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dark Options Popover (from Top Bar)                                 */
/* ------------------------------------------------------------------ */

function OptionsPopover({
  st,
  titles,
  engine,
  captions,
  setCaptions,
  showAvatar,
  setShowAvatar,
  canSpeak,
  onClose,
  onFollow,
  onRestart,
}: {
  st: LessonState;
  titles: string[];
  engine: LessonEngine;
  captions: boolean;
  setCaptions: (v: boolean) => void;
  showAvatar: boolean;
  setShowAvatar: (v: boolean) => void;
  canSpeak: boolean;
  onClose: () => void;
  onFollow: () => void;
  onRestart: () => void;
}) {
  const asking = st.status === "asking";
  const done = st.status === "done";
  const at = SPEEDS.indexOf(st.rate as (typeof SPEEDS)[number]);
  const speedName = (r: number) => (r < 1 ? "Slower" : r === 1 ? "Normal" : r <= 1.25 ? "A bit faster" : "Faster");

  const menuItem = (
    label: string,
    onClick: () => void,
    icon: ReactNode,
    opts: { disabled?: boolean; pressed?: boolean; trailing?: ReactNode; ariaLabel?: string; srText?: string } = {},
  ) => (
    <button
      type="button"
      onClick={onClick}
      disabled={opts.disabled}
      aria-pressed={opts.pressed}
      aria-label={opts.ariaLabel}
      className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-ink-2 transition hover:bg-sage/60 hover:text-ink disabled:pointer-events-none disabled:opacity-35 sm:min-h-[34px]"
    >
      <span className="grid size-4 shrink-0 place-items-center text-muted">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {opts.srText && <span className="sr-only">{opts.srText}</span>}
      {opts.trailing}
    </button>
  );

  const badge = (text: string, active = false) => (
    <span
      className={cn(
        "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
        active ? "bg-lime text-ink" : "bg-sage/70 text-muted",
      )}
    >
      {text}
    </span>
  );

  return (
    <>
      <button type="button" aria-label="Close" tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={onClose} />
      <div
        role="dialog"
        aria-label="More lesson options"
        className="absolute right-0 top-[calc(100%+8px)] z-40 max-h-[min(72svh,480px)] w-[min(17.5rem,calc(100vw-24px))] animate-rise overflow-y-auto rounded-2xl border border-line bg-paper/96 p-2 pb-2.5 shadow-[var(--shadow-lift)] backdrop-blur-xl scroll-thin"
      >
        <p className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Playback</p>
        {menuItem("Replay step", () => { engine.prev(); onClose(); }, <RotateCcw className="size-4" strokeWidth={1.75} />, {
          disabled: asking || (st.idx === 0 && st.charIndex < 12),
          trailing: <kbd className="hidden rounded border border-line bg-cream px-1.5 py-0.5 font-mono text-[10px] text-muted sm:inline">←</kbd>,
        })}
        {menuItem("Skip step", () => { engine.next(); onClose(); }, <SkipForward className="size-4" strokeWidth={1.75} />, {
          disabled: asking || done,
          trailing: <kbd className="hidden rounded border border-line bg-cream px-1.5 py-0.5 font-mono text-[10px] text-muted sm:inline">→</kbd>,
        })}
        <div className="my-1.5 h-px bg-line/70" />
        <p className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Audio &amp; display</p>
        {menuItem("Voice speed", () => engine.setRate(SPEEDS[(at + 1) % SPEEDS.length]), <Gauge className="size-4" strokeWidth={1.75} />, {
          ariaLabel: `Talking speed: ${speedName(st.rate)}`,
          srText: ` ${speedName(st.rate)}`,
          trailing: badge(`${st.rate}×`, st.rate !== 1),
        })}
        {canSpeak && menuItem("Tutor voice", () => engine.setSound(!st.sound), st.sound ? <Volume2 className="size-4" strokeWidth={1.75} /> : <VolumeX className="size-4" strokeWidth={1.75} />, {
          pressed: st.sound,
          trailing: badge(st.sound ? "On" : "Off", st.sound),
        })}
        {menuItem("Live captions", () => setCaptions(!captions), <Captions className="size-4" strokeWidth={1.75} />, {
          pressed: captions,
          trailing: badge(captions ? "On" : "Off", captions),
        })}
        {menuItem("Tutor avatar", () => setShowAvatar(!showAvatar), <UserRound className="size-4" strokeWidth={1.75} />, {
          pressed: showAvatar,
          trailing: badge(showAvatar ? "On" : "Off", showAvatar),
        })}
        <div className="my-1.5 h-px bg-line/70" />
        <p className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Session</p>
        {menuItem("Restart lesson", () => { onRestart(); onClose(); }, <RefreshCw className="size-4" strokeWidth={1.75} />)}
        <VoiceTest engine={engine} rate={st.rate} />
        <div className="my-1.5 h-px bg-line/70 sm:hidden" />
        <div className="sm:hidden">
          <p className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Lesson outline</p>
          <OutlineList st={st} titles={titles} engine={engine} onPick={onClose} onFollow={onFollow} />
        </div>
      </div>
    </>
  );
}

function useVoiceStatus(): VoiceStatus {
  return useSyncExternalStore(onVoiceStatus, voiceStatus, voiceStatus);
}

/** The browser wouldn't play the voice without a tap (back from another app, say): one tap carries on. */
function TapToContinue({ onTap }: { onTap: () => void }) {
  return (
    <button
      type="button"
      onClick={onTap}
      data-wb-tap-to-continue
      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-moss/40 bg-lime px-3 py-2 text-[14px] font-semibold text-ink shadow-[var(--shadow-soft)] hover:bg-lime-2"
    >
      <Play className="size-4 fill-current" strokeWidth={1.75} />
      Tap to continue the lesson
    </button>
  );
}

/** Says plainly when no voice can play (captions carry the lesson), and when the device voice stands in. */
function VoiceNotice({ sound, captions, onCaptions }: { sound: boolean; captions: boolean; onCaptions: () => void }) {
  const v = useVoiceStatus();
  const [hidden, setHidden] = useState<string | null>(null);
  const kind = !sound ? null : v.path === "none" ? "none" : v.path === "device" && v.why === "resting" ? "resting" : null;
  useEffect(() => {
    if (kind === "none" && !captions) onCaptions();
  }, [kind, captions, onCaptions]);
  if (!kind || hidden === kind) return null;
  return (
    <div
      role="status"
      data-wb-voice-notice={kind}
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3 py-2 text-[12.5px] leading-relaxed backdrop-blur-md",
        kind === "none" ? "border-coral/40 bg-paper/95 text-ink shadow-[var(--shadow-soft)]" : "border-line bg-paper/95 text-ink-2 shadow-[var(--shadow-soft)]",
      )}
    >
      <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
      <p className="min-w-0 flex-1">
        {kind === "none" ? (
          <>
            <b>No voice can play in this browser right now</b>, so live captions show what the tutor says.
          </>
        ) : (
          <>The natural voice is resting for now, so your device&apos;s voice is speaking.</>
        )}
      </p>
      <button type="button" onClick={() => setHidden(kind)} aria-label="Hide this note" className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-sage/70 hover:text-ink">
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

function voiceResult(v: VoiceStatus): string {
  if (v.path === "server") return `You should hear the ${v.provider === "elevenlabs" ? "ElevenLabs" : "Gemini"} voice.`;
  if (v.path === "device")
    return `You should hear this device's voice${v.deviceVoice ? ` (${v.deviceVoice})` : ""}${v.why === "resting" ? ", because the natural voice has reached its limit for now" : ""}. Nothing? Check that the sound is on.`;
  if (v.path === "none") return "No voice could play in this browser. Live captions will guide you; Chrome or Edge with sound on usually works.";
  return "Couldn't tell which voice played.";
}

function VoiceTest({ engine, rate }: { engine: LessonEngine; rate: number }) {
  const [state, setState] = useState<"idle" | "testing" | string>("idle");
  return (
    <div>
      <button
        type="button"
        disabled={state === "testing"}
        aria-label="Test the voice"
        onClick={() => {
          engine.pause();
          stopAll();
          setState("testing");
          void testVoice(rate).then((v) => setState(voiceResult(v)));
        }}
        className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-ink-2 transition hover:bg-sage/60 hover:text-ink disabled:opacity-50 sm:min-h-[34px]"
      >
        <span className="grid size-4 shrink-0 place-items-center text-muted"><AudioLines className="size-4" strokeWidth={1.75} /></span>
        <span className="min-w-0 flex-1 truncate">{state === "testing" ? "Previewing voice…" : "Preview voice"}</span>
      </button>
      {state !== "idle" && state !== "testing" && (
        <p role="status" data-wb-voice-test className="mt-1 pl-7 text-[12px] leading-relaxed text-muted">{state}</p>
      )}
    </div>
  );
}

function OutlineList({ st, titles, engine, onPick, onFollow }: { st: LessonState; titles: string[]; engine: LessonEngine; onPick?: () => void; onFollow?: () => void }) {
  const asking = st.status === "asking";
  const curSection = st.beats[st.idx]?.section ?? 0;
  return (
    <ol className="space-y-0.5">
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
                onFollow?.();
                onPick?.();
              }}
              className={cn(
                "flex min-h-[36px] w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition hover:bg-sage/50",
                here ? "bg-sage/70 font-semibold text-ink" : "text-ink-2 hover:bg-sage/45 hover:text-ink",
              )}
              aria-current={here ? "step" : undefined}
            >
              <span
                className={cn(
                  "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[10px] font-bold",
                  doneSec ? "bg-lime/55 text-ink" : here ? "bg-lime text-ink" : "bg-sage/75 text-muted",
                )}
              >
                {doneSec ? <Check className="size-2.5" strokeWidth={2} /> : i + 1}
              </span>
              <span className="leading-snug">{t}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
