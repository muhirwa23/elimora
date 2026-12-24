"use client";
import { Headphones, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { z } from "zod";
import { speak, speechSupported, stopAll, unlockSpeech } from "@/lib/client/speech";
import type { podcastSchema } from "@/lib/study/schemas";
import { cn } from "@/components/ui";
import { Avatar } from "../Avatar";
import type { StudyViewProps } from "../types";

type Content = z.infer<typeof podcastSchema>;
type Line = Content["lines"][number];

const SPEEDS = [0.75, 1, 1.25, 1.5] as const;
const LINE_GAP_MS = 380;

interface PodState {
  idx: number;
  playing: boolean;
  speaking: boolean;
  charIndex: number;
  rate: number;
  done: boolean;
}

/** Plays the conversation line by line with two device voices. */
class PodcastPlayer {
  private state: PodState = { idx: 0, playing: false, speaking: false, charIndex: 0, rate: 1, done: false };
  private listeners = new Set<() => void>();
  private handle: { cancel(): void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private resumeChar = 0;

  constructor(private lines: Line[]) {}

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  getState = () => this.state;
  private set(p: Partial<PodState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((f) => f());
  }

  private stop() {
    this.handle?.cancel();
    this.handle = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private say() {
    this.stop();
    const line = this.lines[this.state.idx];
    if (!line) return;
    const from = this.resumeChar;
    const text = line.text.slice(from);
    this.handle = speak(text, {
      rate: this.state.rate,
      voice: line.speaker === "guest" ? "b" : "a",
      onStart: () => this.set({ speaking: true }),
      onBoundary: (c) => {
        this.resumeChar = from + c;
        this.set({ charIndex: from + c });
      },
      onEnd: () => {
        this.handle = null;
        this.set({ speaking: false, charIndex: line.text.length });
        this.timer = setTimeout(() => {
          this.timer = null;
          if (!this.state.playing) return;
          if (this.state.idx < this.lines.length - 1) this.goto(this.state.idx + 1);
          else {
            this.resumeChar = 0;
            this.set({ playing: false, done: true });
          }
        }, LINE_GAP_MS);
      },
    });
  }

  goto(i: number) {
    const idx = Math.max(0, Math.min(this.lines.length - 1, i));
    this.stop();
    this.resumeChar = 0;
    this.set({ idx, charIndex: 0, speaking: false, done: false });
    if (this.state.playing) this.say();
  }

  play() {
    unlockSpeech();
    if (this.state.done) {
      this.set({ playing: true, done: false });
      this.goto(0);
      return;
    }
    this.set({ playing: true });
    if (this.resumeChar >= (this.lines[this.state.idx]?.text.length ?? 0)) this.resumeChar = 0;
    this.say();
  }

  pause() {
    this.stop();
    this.set({ playing: false, speaking: false });
  }

  toggle() {
    if (this.state.playing) this.pause();
    else this.play();
  }

  playFrom(i: number) {
    unlockSpeech();
    this.set({ playing: true, done: false });
    this.goto(i);
  }

  setRate(rate: number) {
    this.set({ rate });
    if (this.state.playing && this.handle) this.say();
  }

  dispose() {
    this.stop();
    if (this.state.playing) this.set({ playing: false, speaking: false });
  }
}

const noopSubscribe = () => () => {};

export function PodcastView(props: StudyViewProps<Content>) {
  return <Podcast key={`${props.set.id}:${props.set.updatedAt}`} {...props} />;
}

function Podcast({ content }: StudyViewProps<Content>) {
  const lines = content.lines;
  const [player] = useState(() => new PodcastPlayer(lines));
  const st = useSyncExternalStore(player.subscribe, player.getState, player.getState);
  const canSpeak = useSyncExternalStore(noopSubscribe, speechSupported, () => true);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && player.pause();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      player.dispose();
      stopAll();
    };
  }, [player]);

  // Keep the line being read in view inside the transcript (without moving the page).
  useEffect(() => {
    const box = listRef.current;
    const item = box?.querySelector<HTMLElement>(`[data-line="${st.idx}"]`);
    if (!box || !item) return;
    const top = item.offsetTop; // the list is position:relative, so this is relative to it
    const bottom = top + item.offsetHeight;
    if (top < box.scrollTop + 8 || bottom > box.scrollTop + box.clientHeight - 8) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      box.scrollTo({ top: Math.max(0, top - box.clientHeight * 0.3), behavior: reduce ? "auto" : "smooth" });
    }
  }, [st.idx]);

  const current = lines[st.idx];
  const at = SPEEDS.indexOf(st.rate as (typeof SPEEDS)[number]);
  const nextRate = SPEEDS[(at + 1) % SPEEDS.length];
  const progress = lines.length ? (st.done ? 1 : (st.idx + Math.min(1, st.charIndex / Math.max(1, current?.text.length ?? 1))) / lines.length) : 0;
  const totalWords = useMemo(() => lines.reduce((a, l) => a + l.text.split(/\s+/).length, 0), [lines]);
  const minutes = Math.max(1, Math.round(totalWords / 165));

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select") || e.altKey || e.ctrlKey || e.metaKey) return;
    if ((e.key === " " || e.code === "Space") && !t.closest("button, a")) {
      e.preventDefault();
      player.toggle();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      player.goto(st.idx + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      player.goto(st.idx - 1);
    }
  };

  const speakerOf = (l?: Line) => (l?.speaker === "guest" ? "guest" : "host");
  const activeSpeaker = st.playing || st.speaking ? speakerOf(current) : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3" onKeyDown={onKeyDown} role="region" aria-label={`Audio recap: ${content.title}`}>
      <div className="rounded-2xl border border-line bg-sage/60 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="flex -space-x-3">
            <span className={cn("rounded-full ring-2 transition", activeSpeaker === "host" ? "z-10 ring-lime" : "ring-paper")}>
              <Avatar speaking={st.speaking && speakerOf(current) === "host"} size={52} look="a" label="Host" />
            </span>
            <span className={cn("rounded-full ring-2 transition", activeSpeaker === "guest" ? "z-10 ring-lime" : "ring-paper")}>
              <Avatar speaking={st.speaking && speakerOf(current) === "guest"} size={52} look="b" label="Guest" />
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-moss">
              <Headphones className="size-3.5" /> Audio recap
            </p>
            <h2 className="mt-0.5 text-[17px] font-bold leading-snug text-ink sm:text-lg">{content.title}</h2>
            <p className="text-[13px] text-muted">
              {lines.length} lines · about {minutes} min
            </p>
          </div>
        </div>

        <div className="mt-4">
          <div className="h-1.5 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label="Recap progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="h-full rounded-full bg-moss transition-[width] duration-300 ease-out" style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="w-16 text-[12px] tabular-nums text-muted">
              {Math.min(st.idx + 1, lines.length)} / {lines.length}
            </span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => player.goto(st.idx - 1)} disabled={st.idx === 0} aria-label="Previous line" title="Previous line" className="grid size-10 place-items-center rounded-xl text-ink transition hover:bg-paper disabled:opacity-40">
                <SkipBack className="size-[18px] fill-current" />
              </button>
              <button
                type="button"
                onClick={() => player.toggle()}
                aria-label={st.playing ? "Pause" : st.done ? "Play again" : "Play"}
                className="grid size-12 place-items-center rounded-full bg-ink text-lime shadow-[var(--shadow-soft)] transition hover:bg-ink-3 active:scale-95"
              >
                {st.playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 translate-x-[1px] fill-current" />}
              </button>
              <button type="button" onClick={() => player.goto(st.idx + 1)} disabled={st.idx >= lines.length - 1} aria-label="Next line" title="Next line" className="grid size-10 place-items-center rounded-xl text-ink transition hover:bg-paper disabled:opacity-40">
                <SkipForward className="size-[18px] fill-current" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => player.setRate(nextRate)}
              aria-label={`Speed ${st.rate}x. Change to ${nextRate}x`}
              className="h-9 w-16 rounded-xl bg-paper text-[13px] font-bold tabular-nums text-ink transition hover:bg-cream"
            >
              {st.rate}x
            </button>
          </div>
        </div>
      </div>

      <ol ref={listRef} className="relative min-h-[240px] flex-1 space-y-1.5 overflow-y-auto pr-1 scroll-thin" aria-label="Transcript">
        {lines.map((l, i) => {
          const here = i === st.idx;
          const who = speakerOf(l);
          return (
            <li key={i} data-line={i}>
              <button
                type="button"
                onClick={() => player.playFrom(i)}
                aria-current={here ? "true" : undefined}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl border-l-4 px-3 py-2.5 text-left transition",
                  here ? "border-lime bg-sage/80" : "border-transparent hover:bg-cream",
                  who === "guest" && "sm:pl-6",
                )}
              >
                <Avatar speaking={here && st.speaking} size={30} look={who === "guest" ? "b" : "a"} label={who === "guest" ? "Guest" : "Host"} />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-[11px] font-bold uppercase tracking-wide", who === "guest" ? "text-[#3f6f8f]" : "text-moss")}>{who === "guest" ? "Guest" : "Host"}</span>
                  <span className={cn("block text-[15px] leading-relaxed", here ? "text-ink" : "text-ink-3")}>
                    {here && (st.playing || st.charIndex > 0) ? <Spoken text={l.text} charIndex={st.charIndex} /> : l.text}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <p className="px-1 text-[12px] text-muted">
        {canSpeak
          ? "Audio is read by your device's voice, so it can sound different on each phone or computer."
          : "This browser can't read aloud. Tap play and follow the transcript as it moves along."}
      </p>
    </div>
  );
}

/** The current line with the word being read highlighted. */
function Spoken({ text, charIndex }: { text: string; charIndex: number }) {
  const parts = useMemo(() => {
    const out: { w: string; start: number }[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.push({ w: m[0], start: m.index });
    return out;
  }, [text]);
  let cur = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i].start <= charIndex) cur = i;
  const finished = charIndex >= text.length;
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <span className={cn("rounded-[4px]", i === cur && !finished ? "bg-lime text-ink" : i > cur && !finished ? "text-ink-3/70" : "")}>{p.w}</span>
        </Fragment>
      ))}
    </>
  );
}
