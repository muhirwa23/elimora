"use client";
import {
  Captions,
  CaptionsOff,
  Check,
  Info,
  ListOrdered,
  MessageCircleQuestion,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  SendHorizontal,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  UserRound,
  UserRoundX,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { z } from "zod";
import { estimateSpeechMs, speak, speechSupported, splitForSpeech, stopAll, unlockSpeech } from "@/lib/client/speech";
import { whiteboardStepSchema, type whiteboardSchema } from "@/lib/study/schemas";
import { Button, cn, ErrorNote, Pages } from "@/components/ui";
import { Avatar } from "../Avatar";
import type { StudyViewProps } from "../types";
import { BOARD_CSS, BoardItem, SectionTitle, type MarkSpec, type Timing } from "./Elements";
import { LessonEngine, resolveMarkTarget, sectionStarts, splitWords, startsSection, wordAt, type Beat, type LessonState, type Narrator, type WhiteboardContent } from "./lesson";

type Content = z.infer<typeof whiteboardSchema>;

const SPEEDS = [0.75, 1, 1.25, 1.5] as const;

const narrator: Narrator = {
  speak: (text, o) => speak(text, { rate: o.rate, muted: o.muted, voice: "a", onBoundary: o.onBoundary, onStart: o.onStart, onEnd: o.onEnd }),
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

function useCanSpeak() {
  return useSyncExternalStore(noopSubscribe, speechSupported, () => true);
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
      }),
  );
  const st = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
  const reduced = useReducedMotion();
  const canSpeak = useCanSpeak();
  const [captions, setCaptions] = useState(true);
  const [showAvatar, setShowAvatar] = useState(true);
  const [askOpen, setAskOpen] = useState(false);
  const [panel, setPanel] = useState<null | "outline" | "more">(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => engine.setReducedMotion(reduced), [engine, reduced]);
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
  const beat: Beat | undefined = st.beats[st.idx];
  const playing = st.status === "playing";
  const started = st.status !== "intro";

  const start = () => {
    unlockSpeech();
    engine.start();
    rootRef.current?.focus({ preventScroll: true });
  };
  const toggle = () => {
    unlockSpeech();
    engine.toggle();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable='true']")) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === " " || e.code === "Space") {
      if (t.closest("button, a")) return; // the focused button handles Space itself
      e.preventDefault();
      if (st.status === "intro") start();
      else toggle();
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

  const avatarMood = st.status === "asking" ? "thinking" : st.status === "done" || st.status === "intro" ? "happy" : "neutral";

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-2 outline-none"
      aria-label={`Whiteboard lesson: ${content.title}`}
      role="region"
    >
      <style href="elimora-board" precedence="default">
        {BOARD_CSS}
      </style>

      <div
        className={cn(
          "wb-board relative min-h-[min(62svh,440px)] flex-1 overflow-hidden rounded-2xl border border-line shadow-[var(--shadow-soft)]",
          st.status === "paused" && "wb-paused",
        )}
      >
        {started && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 p-2.5">
            <span className="pointer-events-auto max-w-[75%] truncate rounded-full border border-line bg-paper/90 px-3 py-1 text-[12px] font-semibold text-ink-3 backdrop-blur-sm">
              Part {(beat?.section ?? 0) + 1} of {titles.length} · {titles[beat?.section ?? 0]}
            </span>
            {offline && (
              <span className="pointer-events-auto rounded-full bg-amber/25 px-2.5 py-1 text-[11px] font-semibold text-[#8a5322]" title="This lesson was made without an AI model">
                Simple lesson
              </span>
            )}
          </div>
        )}

        {started && <Board st={st} titles={titles} engine={engine} onOpenTool={onOpenTool} />}

        {started && showAvatar && (
          <div className="pointer-events-none absolute bottom-2.5 right-2.5 z-10 drop-shadow-[0_6px_14px_rgb(16_43_43/0.14)]">
            <span className="hidden sm:inline">
              <Avatar speaking={st.speaking} size={92} mood={avatarMood} />
            </span>
            <span className="sm:hidden">
              <Avatar speaking={st.speaking} size={64} mood={avatarMood} />
            </span>
          </div>
        )}

        {!started && <Intro content={content} offline={offline} canSpeak={canSpeak} sound={st.sound} onSound={(v) => engine.setSound(v)} onStart={start} />}
      </div>

      {started && captions && <CaptionBar st={st} beat={beat} onJump={onJump} />}
      {started && !captions && !!beat?.pages.length && (
        <div className="flex items-center gap-1 px-1 text-[12px] text-muted">
          From your material <Pages pages={beat.pages} onJump={onJump} />
        </div>
      )}

      {askOpen && <AskBar engine={engine} status={st.status} onClose={() => setAskOpen(false)} />}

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
        />
      )}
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
}: {
  content: Content;
  offline: boolean;
  canSpeak: boolean;
  sound: boolean;
  onSound: (v: boolean) => void;
  onStart: () => void;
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
              <li key={i} className="flex items-start gap-2.5 text-[14px] text-ink-3">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-sage text-[11px] font-bold text-moss">{i + 1}</span>
                <span>{s.title}</span>
              </li>
            ))}
          </ol>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="lime" size="lg" icon={<Play className="size-4 fill-current" />} onClick={onStart}>
              Start lesson
            </Button>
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

function Board({ st, titles, engine, onOpenTool }: { st: LessonState; titles: string[]; engine: LessonEngine; onOpenTool?: StudyViewProps<Content>["onOpenTool"] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [contentRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < 560;
  const done = st.status === "done";
  const visible = useMemo(() => st.beats.slice(0, st.idx + 1), [st.beats, st.idx]);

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
    if (b?.board.length) focusKey = b.board[b.board.length - 1].key;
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
    <div className="rounded-xl bg-ink px-3.5 py-2.5 sm:px-4">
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

function AskBar({ engine, status, onClose }: { engine: LessonEngine; status: LessonState["status"]; onClose: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const canListen = useCanListen();
  const recRef = useRef<RecognitionLike | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const asking = status === "asking";

  useEffect(() => {
    inputRef.current?.focus();
    return () => recRef.current?.abort();
  }, []);

  const submit = async () => {
    const q = text.trim();
    if (!q || asking) return;
    recRef.current?.abort();
    setError(null);
    setText("");
    try {
      if (await engine.ask(q)) onClose();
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
          onFocus={() => engine.pause()}
          onKeyDown={(e) => e.key === "Escape" && onClose()}
          maxLength={1000}
          disabled={asking}
          placeholder={listening ? "Listening…" : "Ask about this part of the lesson"}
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
        <button type="button" onClick={onClose} aria-label="Close question box" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-sage">
          <X className="size-4" />
        </button>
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
              onClose();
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

function IconBtn({
  label,
  onClick,
  children,
  active,
  disabled,
  className,
  big,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  big?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        "grid shrink-0 place-items-center rounded-xl transition active:scale-95 disabled:pointer-events-none disabled:opacity-40",
        big ? "size-11 bg-ink text-lime hover:bg-ink-3" : "size-9 text-ink hover:bg-sage",
        active && !big && "bg-sage",
        className,
      )}
    >
      {children}
    </button>
  );
}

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
}) {
  const asking = st.status === "asking";
  const starts = sectionStarts(st.beats, titles.length);
  const curSection = st.beats[st.idx]?.section ?? 0;
  const at = SPEEDS.indexOf(st.rate as (typeof SPEEDS)[number]);
  const nextRate = SPEEDS[(at + 1) % SPEEDS.length];
  const rateLabel = `${st.rate}x`;

  const toggles = (
    <>
      {canSpeak && (
        <IconBtn label={st.sound ? "Turn sound off" : "Turn sound on"} onClick={() => engine.setSound(!st.sound)} active={!st.sound}>
          {st.sound ? <Volume2 className="size-[18px]" /> : <VolumeX className="size-[18px]" />}
        </IconBtn>
      )}
      <IconBtn label={captions ? "Hide captions" : "Show captions"} onClick={() => setCaptions(!captions)} active={!captions}>
        {captions ? <Captions className="size-[18px]" /> : <CaptionsOff className="size-[18px]" />}
      </IconBtn>
      <IconBtn label={showAvatar ? "Hide the tutor" : "Show the tutor"} onClick={() => setShowAvatar(!showAvatar)} active={!showAvatar}>
        {showAvatar ? <UserRound className="size-[18px]" /> : <UserRoundX className="size-[18px]" />}
      </IconBtn>
      <IconBtn label="Start again" onClick={() => engine.restart()}>
        <RotateCcw className="size-[18px]" />
      </IconBtn>
    </>
  );

  return (
    <div className="relative rounded-xl border border-line bg-paper px-1.5 pb-1.5 pt-2 sm:px-2">
      <Progress st={st} titles={titles} starts={starts} onSection={(s) => engine.jumpSection(s)} disabled={asking} />
      <div className="mt-1.5 flex items-center justify-between gap-1">
        <div className="flex items-center gap-0.5">
          <IconBtn label="Lesson parts" onClick={() => setPanel(panel === "outline" ? null : "outline")} active={panel === "outline"}>
            <ListOrdered className="size-[18px]" />
          </IconBtn>
          <button
            type="button"
            onClick={() => setAskOpen(!askOpen)}
            aria-pressed={askOpen}
            aria-label="Ask the tutor"
            className={cn("inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-[13px] font-semibold transition", askOpen ? "bg-lime text-ink" : "text-ink hover:bg-sage")}
          >
            <MessageCircleQuestion className="size-[18px]" />
            <span className="hidden min-[400px]:inline">Ask</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <IconBtn label="Previous step" onClick={() => engine.prev()} disabled={asking || (st.idx === 0 && st.charIndex < 12)}>
            <SkipBack className="size-[18px] fill-current" />
          </IconBtn>
          <IconBtn label={playing ? "Pause" : st.status === "done" ? "Play again" : "Play"} onClick={onToggle} disabled={asking} big>
            {playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 translate-x-[1px] fill-current" />}
          </IconBtn>
          <IconBtn label="Next step" onClick={() => engine.next()} disabled={asking || st.status === "done"}>
            <SkipForward className="size-[18px] fill-current" />
          </IconBtn>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => engine.setRate(nextRate)}
            aria-label={`Speed ${rateLabel}. Change to ${nextRate}x`}
            title="Speed"
            className="h-9 min-w-[3rem] rounded-xl px-2 text-[13px] font-bold tabular-nums text-ink hover:bg-sage"
          >
            {rateLabel}
          </button>
          <div className="hidden items-center gap-0.5 sm:flex">{toggles}</div>
          <IconBtn label="More settings" onClick={() => setPanel(panel === "more" ? null : "more")} active={panel === "more"} className="sm:hidden">
            <SlidersHorizontal className="size-[18px]" />
          </IconBtn>
        </div>
      </div>

      {panel && (
        <>
          <button type="button" aria-label="Close" tabIndex={-1} className="fixed inset-0 z-20 cursor-default" onClick={() => setPanel(null)} />
          <div
            role="dialog"
            aria-label={panel === "outline" ? "Lesson parts" : "Settings"}
            className="absolute bottom-[calc(100%+6px)] z-30 w-[min(22rem,calc(100%-8px))] animate-rise rounded-2xl border border-line bg-paper p-2 shadow-[var(--shadow-lift)]"
            style={panel === "outline" ? { left: 4 } : { right: 4 }}
          >
            {panel === "outline" ? (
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
                          setPanel(null);
                        }}
                        className={cn("flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left text-[14px] transition hover:bg-sage", here && "bg-sage/70 font-semibold")}
                        aria-current={here ? "step" : undefined}
                      >
                        <span
                          className={cn(
                            "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold",
                            doneSec ? "bg-moss text-paper" : here ? "bg-lime text-ink" : "bg-sage text-moss",
                          )}
                        >
                          {doneSec ? <Check className="size-3" /> : i + 1}
                        </span>
                        <span className="text-ink">{t}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="flex items-center justify-around">{toggles}</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Progress({ st, titles, starts, onSection, disabled }: { st: LessonState; titles: string[]; starts: number[]; onSection: (s: number) => void; disabled: boolean }) {
  const total = st.beats.length;
  const sayLen = st.beats[st.idx]?.say.length || 1;
  const pos = st.status === "done" ? total : st.idx + Math.min(1, st.charIndex / sayLen);
  return (
    <div className="flex gap-[3px] px-1" role="group" aria-label={`Lesson progress: ${Math.round((pos / Math.max(1, total)) * 100)}%`}>
      {titles.map((t, s) => {
        const from = starts[s];
        const to = s + 1 < starts.length ? starts[s + 1] : total;
        const count = Math.max(1, to - from);
        const fill = Math.max(0, Math.min(1, (pos - from) / count));
        return (
          <button
            key={s}
            type="button"
            disabled={disabled}
            onClick={() => onSection(s)}
            title={`Part ${s + 1}: ${t}`}
            aria-label={`Go to part ${s + 1}: ${t}`}
            className="group relative h-4 min-w-2 py-[5px]"
            style={{ flexGrow: count, flexBasis: 0 }}
          >
            <span className="block h-1.5 overflow-hidden rounded-full bg-sage-2 transition group-hover:bg-sage-2/80">
              <span className="block h-full rounded-full bg-moss transition-[width] duration-300 ease-out" style={{ width: `${fill * 100}%` }} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
