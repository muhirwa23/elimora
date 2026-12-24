"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Chunk } from "../types";

export type ReadStatus = "idle" | "playing" | "paused";

/** Reads paragraphs aloud one by one with the browser's speech engine. */
export function useReadAloud(chunks: Chunk[], lang: string) {
  const [status, setStatus] = useState<ReadStatus>("idle");
  const [current, setCurrent] = useState<Chunk | null>(null);
  const [rate, setRateState] = useState(1);
  const queue = useRef<Chunk[]>([]);
  const idx = useRef(0);
  const rateRef = useRef(1);
  const runId = useRef(0);
  const speakRef = useRef<(i: number) => void>(() => undefined);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;

  const stop = useCallback(() => {
    runId.current++;
    if (supported) window.speechSynthesis.cancel();
    setStatus("idle");
    setCurrent(null);
  }, [supported]);

  const speakAt = useCallback(
    (i: number) => {
      const id = runId.current;
      const c = queue.current[i];
      if (!c) {
        setStatus("idle");
        setCurrent(null);
        return;
      }
      idx.current = i;
      setCurrent(c);
      const u = new SpeechSynthesisUtterance(c.text.replace(/\s+/g, " ").trim());
      u.rate = rateRef.current;
      u.lang = lang;
      u.onend = () => {
        if (runId.current === id) speakRef.current(i + 1);
      };
      u.onerror = (e) => {
        if (runId.current === id && e.error !== "interrupted" && e.error !== "canceled") speakRef.current(i + 1);
      };
      window.speechSynthesis.speak(u);
    },
    [lang],
  );
  useEffect(() => {
    speakRef.current = speakAt;
  }, [speakAt]);

  const start = useCallback(
    (fromPage: number) => {
      if (!supported) return;
      window.speechSynthesis.cancel();
      runId.current++;
      queue.current = chunks.filter((c) => c.pageNo >= fromPage && c.text.trim());
      setStatus("playing");
      speakAt(0);
    },
    [chunks, speakAt, supported],
  );

  const pause = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.pause();
    setStatus("paused");
  }, [supported]);

  const resume = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.resume();
    setStatus("playing");
  }, [supported]);

  const setRate = useCallback(
    (r: number) => {
      rateRef.current = r;
      setRateState(r);
      // Restart the current paragraph at the new speed.
      if (status !== "idle" && supported) {
        runId.current++;
        window.speechSynthesis.cancel();
        setStatus("playing");
        speakAt(idx.current);
      }
    },
    [status, speakAt, supported],
  );

  useEffect(() => () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  return { supported, status, current, rate, start, pause, resume, stop, setRate };
}
