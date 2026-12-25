"use client";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ExternalLink, ListVideo } from "lucide-react";
import { clock } from "../lib";

export interface VideoPlayerHandle {
  /** Plays from this moment (seconds). */
  seek(t: number): void;
}

export interface VideoMeta {
  videoId: string;
  author?: string;
  summary?: string;
  source: "pasted" | "gemini";
  chapters: { start: number; title: string }[];
}

const ORIGIN = "https://www.youtube-nocookie.com";

/** The 11-character id of a YouTube link (watch, youtu.be, shorts or embed), or null. */
export function videoIdFrom(url: string | null): string | null {
  if (!url) return null;
  const m = /(?:v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/.exec(url);
  return m?.[1] ?? null;
}

/** The player's address: privacy-enhanced domain, the JS API on, our origin named (YouTube checks it for messages). */
export function embedSrc(id: string, start: number, autoplay: boolean, origin = typeof window !== "undefined" ? window.location.origin : ""): string {
  const q = new URLSearchParams({ enablejsapi: "1", rel: "0", playsinline: "1" });
  if (origin) q.set("origin", origin);
  if (start > 0) q.set("start", String(Math.floor(start)));
  if (autoplay) q.set("autoplay", "1");
  return `${ORIGIN}/embed/${id}?${q}`;
}

/** What YouTube's error codes mean for the student. */
export function playErrorText(code: number): string {
  if (code === 101 || code === 150 || code === 153) return "YouTube doesn't let this video play inside other sites.";
  if (code === 100) return "YouTube says this video was removed or made private.";
  return "YouTube couldn't play the video here.";
}

/**
 * YouTube's own embedded player (privacy-enhanced mode: no cookies until the student presses play). Nothing is
 * downloaded or copied; the transcript beside it carries the words. Seeking and the current time go through the
 * player's documented postMessage interface, so no YouTube script is loaded into the page. When YouTube refuses to
 * play here, the student gets a link to the same moment on YouTube, and the transcript keeps working.
 */
export const VideoPlayer = forwardRef<VideoPlayerHandle, { videoId: string; title: string; sourceUrl: string; meta: VideoMeta | null; onTime?: (t: number) => void }>(
  function VideoPlayer({ videoId, title, sourceUrl, meta, onTime }, ref) {
    const frame = useRef<HTMLIFrameElement>(null);
    const ready = useRef(false);
    const [src, setSrc] = useState(() => embedSrc(videoId, 0, false));
    const [lastSeek, setLastSeek] = useState<number | null>(null);
    // YouTube's error codes: 2 bad id, 5 player error, 100 removed or private, 101/150/153 not playable when embedded.
    const [playError, setPlayError] = useState<number | null>(null);

    const post = useCallback((func: string, args: unknown[] = []) => {
      frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }), ORIGIN);
    }, []);
    // The player only reports back once it has heard "listening", and it may not be ready to hear it when the frame
    // loads, so say it every 250 ms until it answers (as YouTube's own script does), for up to 15 s.
    const listen = useRef<ReturnType<typeof setInterval> | null>(null);
    const startListening = useCallback(() => {
      if (listen.current) clearInterval(listen.current);
      let n = 0;
      listen.current = setInterval(() => {
        if (ready.current || ++n > 60) {
          if (listen.current) clearInterval(listen.current);
          listen.current = null;
          return;
        }
        frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), ORIGIN);
      }, 250);
    }, []);
    useEffect(() => () => {
      if (listen.current) clearInterval(listen.current);
    }, []);

    useEffect(() => {
      const onMessage = (e: MessageEvent) => {
        if (e.origin !== ORIGIN || e.source !== frame.current?.contentWindow || typeof e.data !== "string") return;
        let data: { event?: string; info?: unknown } = {};
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }
        if (data.event === "onReady" || data.event === "infoDelivery" || data.event === "initialDelivery") ready.current = true;
        if (data.event === "onError" && typeof data.info === "number") setPlayError(data.info);
        const t = (data.info as { currentTime?: unknown } | null)?.currentTime;
        if (typeof t === "number") onTime?.(t);
      };
      window.addEventListener("message", onMessage);
      return () => window.removeEventListener("message", onMessage);
    }, [onTime]);

    const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
      if (fallback.current) clearTimeout(fallback.current);
    }, []);
    const seek = useCallback(
      (t: number) => {
        setLastSeek(t);
        if (fallback.current) clearTimeout(fallback.current);
        if (playError != null) return setSrc(embedSrc(videoId, t, false));
        post("seekTo", [t, true]);
        post("playVideo");
        // Only when the player still hasn't answered is it reloaded at that moment (reloading interrupts playback).
        if (!ready.current) fallback.current = setTimeout(() => !ready.current && setSrc(embedSrc(videoId, t, true)), 1500);
      },
      [post, videoId, playError],
    );
    useImperativeHandle(ref, () => ({ seek }), [seek]);

    const onYouTube = `${sourceUrl}${lastSeek ? `&t=${Math.floor(lastSeek)}s` : ""}`;
    return (
      <>
        {/* On wider screens the video stays in view while the transcript scrolls under it. */}
        <div className="z-10 -mx-3 -mt-4 bg-cream/95 px-3 pb-2 pt-4 backdrop-blur sm:sticky sm:top-0 sm:-mx-6 sm:px-6">
          <div className="relative mx-auto aspect-video w-full max-w-[720px] overflow-hidden rounded-2xl bg-ink shadow-[0_1px_2px_rgb(16_43_43/0.12)]">
            <iframe
              ref={frame}
              src={src}
              title={`Video: ${title}`}
              data-video-id={videoId}
              data-last-seek={lastSeek ?? undefined}
              className="absolute inset-0 size-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
              onLoad={() => {
                ready.current = false;
                setPlayError(null);
                // Ask the player to report its state; it answers with onReady / infoDelivery messages.
                startListening();
              }}
            />
            {playError != null && (
              <div role="alert" data-video-error={playError} className="absolute inset-x-3 bottom-3 rounded-xl bg-ink/90 px-3.5 py-2.5 text-[13px] leading-relaxed text-paper">
                {playErrorText(playError)}{" "}
                <a href={onYouTube} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-lime underline underline-offset-2">
                  Watch it on YouTube{lastSeek ? ` from ${clock(lastSeek)}` : ""}
                </a>
                . The transcript here still works.
              </div>
            )}
          </div>
        </div>
        <div className="mx-auto -mt-2 w-full max-w-[720px]">
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-3">
            {meta?.author && <span className="font-semibold">{meta.author}</span>}
            <a href={onYouTube} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-medium text-moss hover:underline">
              Watch on YouTube{lastSeek ? ` from ${clock(lastSeek)}` : ""} <ExternalLink className="size-3" />
            </a>
            <span className="text-muted">{meta?.source === "gemini" ? "Transcript written by AI from the video" : meta?.source === "pasted" ? "Transcript pasted from YouTube" : ""}</span>
          </div>
          {meta?.summary && (
            <p className="mt-3 rounded-xl bg-sage/60 px-3.5 py-2.5 text-[14px] leading-relaxed text-ink-2">
              <b>About this video.</b> {meta.summary}
            </p>
          )}
          {!!meta?.chapters.length && (
            <nav aria-label="Chapters" className="mt-3">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
                <ListVideo className="size-3.5" /> Chapters
              </p>
              <ol className="flex flex-wrap gap-1.5">
                {meta.chapters.map((c) => (
                  <li key={`${c.start}-${c.title}`}>
                    <button
                      type="button"
                      onClick={() => seek(c.start)}
                      className="rounded-full border border-line bg-paper px-2.5 py-1 text-[12.5px] font-medium text-ink hover:border-moss hover:bg-sage"
                    >
                      <span className="tabular-nums text-moss">{clock(c.start)}</span> {c.title}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
        </div>
      </>
    );
  },
);
