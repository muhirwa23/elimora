"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Pause, Play } from "lucide-react";
import { cn } from "@/components/ui";

export type VideoStep = { start: number; title: string; text: string };

/**
 * The "how it works" clip with its step labels. The clip is muted and loops; it only downloads and plays once it is
 * on screen, never autoplays when the device asks for reduced motion or to save data (the poster shows instead), and
 * pauses when scrolled away. The step buttons show where the clip is and jump to a step.
 */
export function HowItWorksVideo({ src, poster, steps, duration }: { src: string; poster: string; steps: VideoStep[]; duration: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [near, setNear] = useState(false);
  const userPaused = useRef(false);

  const play = useCallback(() => {
    const v = video.current;
    if (!v) return;
    setLoaded(true);
    void v.play().catch(() => setPlaying(false));
  }, []);

  // The poster is only fetched once the visitor scrolls near the video, so it doesn't slow the first screen.
  useEffect(() => {
    const el = frame.current;
    if (!el || !("IntersectionObserver" in window)) return setNear(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && (setNear(true), io.disconnect()), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const v = video.current;
    const el = frame.current;
    if (!v || !el) return;
    const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (quiet || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && !userPaused.current) play();
        else if (!e.isIntersecting) v.pause();
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [play]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      userPaused.current = false;
      play();
    } else {
      userPaused.current = true;
      v.pause();
    }
  };

  // On a phone the recording is small, so let people watch it full screen (iPhone Safari only allows the video itself).
  const fullscreen = () => {
    const v = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!v) return;
    if (v.requestFullscreen) void v.requestFullscreen().catch(() => v.webkitEnterFullscreen?.());
    else v.webkitEnterFullscreen?.();
  };

  const seek = (i: number) => {
    const v = video.current;
    if (!v) return;
    userPaused.current = false;
    setLoaded(true);
    // Seek once the clip has loaded enough to know its length.
    const go = () => {
      v.currentTime = steps[i].start + 0.05;
      setTime(v.currentTime);
      void v.play().catch(() => {});
    };
    if (v.readyState >= 1) go();
    else v.addEventListener("loadedmetadata", go, { once: true });
  };

  const active = Math.max(0, steps.findLastIndex((s) => time >= s.start));
  const endOf = (i: number) => (i + 1 < steps.length ? steps[i + 1].start : duration);

  return (
    <div>
      <div ref={frame} className="overflow-hidden rounded-[22px] border border-line bg-paper shadow-[0_40px_90px_-40px_rgb(16_43_43/0.55)]">
        <div className="flex items-center gap-2 border-b border-line bg-cream/80 px-4 py-2.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-coral/70" />
          <span className="size-2.5 rounded-full bg-amber/70" />
          <span className="size-2.5 rounded-full bg-moss/60" />
          <span className="mx-auto rounded-md bg-paper px-3 py-0.5 text-[11.5px] font-medium text-muted">Algojua · S5 Biology</span>
          <span className="w-[42px]" />
        </div>
        <div className="relative aspect-[1280/800] bg-cream">
          <video
            ref={video}
            className="absolute inset-0 size-full"
            poster={near ? poster : undefined}
            muted
            loop
            playsInline
            preload="none"
            aria-label="Screen recording of Algojua: a lecturer uploads notes, a student asks a question and gets an answer that shows the page, the canvas teacher explains the topic on a whiteboard, and the student takes a practice exam."
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          >
            {loaded && <source src={src} type="video/mp4" />}
          </video>
          <button
            type="button"
            onClick={toggle}
            aria-label={playing ? "Pause the video" : "Play the video"}
            className={cn(
              "absolute grid place-items-center rounded-full bg-ink text-lime shadow-[0_12px_30px_-10px_rgb(16_43_43/0.8)] transition hover:scale-105 focus-visible:outline-offset-4",
              playing ? "bottom-2 right-2 size-8 bg-ink/85 sm:bottom-3 sm:right-3 sm:size-10" : "left-1/2 top-1/2 size-14 -translate-x-1/2 -translate-y-1/2 sm:size-16",
            )}
          >
            {playing ? <Pause className="size-3.5 sm:size-4" /> : <Play className="ml-1 size-6" />}
          </button>
          {loaded && (
            <button
              type="button"
              onClick={fullscreen}
              aria-label="Watch full screen"
              className="absolute bottom-2 left-2 grid size-8 place-items-center rounded-full bg-ink/85 text-paper transition hover:scale-105 sm:bottom-3 sm:left-3 sm:size-10"
            >
              <Maximize2 className="size-3.5 sm:size-4" />
            </button>
          )}
        </div>
      </div>

      <ol className="mt-4 grid grid-cols-2 gap-2.5 sm:mt-5 sm:gap-3 lg:grid-cols-4">
        {steps.map((s, i) => {
          const on = i === active && (playing || time > 0);
          const fill = on ? Math.min(1, Math.max(0, (time - s.start) / (endOf(i) - s.start))) : 0;
          return (
            <li key={s.title}>
              <button
                type="button"
                onClick={() => seek(i)}
                aria-current={on ? "step" : undefined}
                className={cn(
                  "relative block h-full w-full overflow-hidden rounded-2xl border p-3 text-left transition sm:p-4",
                  on ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink/30",
                )}
              >
                <span className={cn("font-display text-[13px] font-extrabold", on ? "text-lime" : "text-moss")}>{String(i + 1).padStart(2, "0")}</span>
                <span className="mt-1 block text-[15px] font-extrabold leading-snug tracking-tight sm:text-[16px]">{s.title}</span>
                <span className={cn("mt-1 block text-[12.5px] leading-relaxed sm:text-[13.5px]", on ? "text-paper/75" : "text-ink-3")}>{s.text}</span>
                <span className="absolute inset-x-0 bottom-0 h-1 bg-transparent" aria-hidden>
                  <span className="block h-full origin-left bg-lime transition-transform duration-300 ease-linear" style={{ transform: `scaleX(${fill})` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
