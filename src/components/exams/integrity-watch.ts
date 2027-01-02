"use client";
// The exam page's side of the integrity watch (see lib/exam-integrity.ts): notices leaving the page, copying and
// pasting, and full-screen exits, queues them on the device and sends them in small batches. Nothing the student
// typed, copied or pasted is sent: only what happened, when, and for copy and paste how many characters.
import { useCallback, useEffect, useRef, useState } from "react";
import { readLocal, removeLocal, writeLocal } from "@/lib/client/offline";

export type IntegrityMode = "off" | "record" | "strict";
type Kind = "left" | "paste" | "copy" | "blocked" | "fullscreen_exit";
interface Ev { k: Kind; t: number; ms?: number; n?: number; q?: number }

const MIN_LEFT_MS = 1500;
const SEND_EVERY_MS = 8000;
const BATCH = 50;

export const INTEGRITY_NOTICE: Record<Exclude<IntegrityMode, "off">, string> = {
  record: "This exam notes when you leave this page and when you copy or paste text. Your lecturer sees how often and for how long, never what you copied or pasted.",
  strict: "This exam runs in full screen where your device allows it. Copying and pasting are off, and leaving the page is noted for your lecturer.",
};

export function canFullscreen(): boolean {
  return typeof document !== "undefined" && !!document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === "function";
}

/**
 * Watches the exam page while a test is open. `questionRef` holds the question number on screen (1-based), so the
 * lecturer sees where a paste went. Returns what the page needs to show: a short note after a blocked action, whether
 * full screen should be asked for again, and `flush` to send what is queued (called before the hand-in).
 */
export function useIntegrityWatch({ attemptId, mode, startedAt, questionRef }: { attemptId: string; mode: IntegrityMode; startedAt: string; questionRef: { current: number } }) {
  const key = `attempt:${attemptId}:integrity`;
  const queue = useRef<Ev[]>([]);
  const sending = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const [needFullscreen, setNeedFullscreen] = useState(false);
  // Set when the page itself leaves full screen at the hand-in, so that isn't counted as the student leaving it.
  const ending = useRef(false);
  const on = mode !== "off";
  const strict = mode === "strict";
  const started = new Date(startedAt).getTime();

  const push = useCallback((e: Omit<Ev, "t" | "q">) => {
    const ev: Ev = { ...e, t: Math.max(0, Math.round((Date.now() - started) / 1000)), q: questionRef.current };
    queue.current.push(ev);
    writeLocal(key, queue.current.slice(-500));
  }, [key, started, questionRef]);

  const flush = useCallback(async (keepalive = false): Promise<void> => {
    if (!on || sending.current || !queue.current.length) return;
    sending.current = true;
    const batch = queue.current.slice(0, BATCH);
    try {
      const res = await fetch(`/api/attempts/${attemptId}/integrity`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: batch }),
        credentials: "same-origin",
        keepalive,
      });
      // Sent (or refused for good, e.g. the attempt is closed): take them off the queue either way, except on a
      // rate limit or server error, where they wait for the next try.
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        queue.current = queue.current.slice(batch.length);
        if (queue.current.length) writeLocal(key, queue.current);
        else removeLocal(key);
      }
    } catch {
      /* offline: they stay queued on the device */
    } finally {
      sending.current = false;
    }
  }, [attemptId, key, on]);

  // Events queued on this device before a reload or a dropped connection are sent again.
  useEffect(() => {
    if (!on) return;
    const kept = readLocal<Ev[]>(key);
    if (Array.isArray(kept) && kept.length) queue.current = [...kept, ...queue.current];
  }, [key, on]);

  useEffect(() => {
    if (!on) return;
    let awayAt: number | null = null;
    const away = () => { if (awayAt === null) awayAt = Date.now(); };
    const back = () => {
      if (awayAt === null) return;
      const ms = Date.now() - awayAt;
      awayAt = null;
      if (ms >= MIN_LEFT_MS) push({ k: "left", ms });
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        away();
        void flush(true);
      } else back();
    };
    // Focus moving to another window (an app beside the browser) counts too, once the page has really lost focus.
    const onBlur = () => setTimeout(() => { if (!document.hasFocus()) away(); }, 0);
    const onFocus = () => back();
    const chars = (e: ClipboardEvent, fallback = 0) => e.clipboardData?.getData("text")?.length ?? fallback;
    const onPaste = (e: ClipboardEvent) => {
      if (strict) {
        e.preventDefault();
        push({ k: "blocked" });
        setNote("Pasting is off in this exam.");
        return;
      }
      push({ k: "paste", n: chars(e) });
    };
    const onCopy = (e: ClipboardEvent) => {
      if (strict) {
        e.preventDefault();
        push({ k: "blocked" });
        setNote("Copying is off in this exam.");
        return;
      }
      push({ k: "copy", n: window.getSelection()?.toString().length ?? 0 });
    };
    const onMenu = (e: MouseEvent) => {
      if (!strict) return;
      const t = e.target as HTMLElement | null;
      // The menu stays on inside answer boxes (spelling suggestions), where paste is still blocked.
      if (t && (t.closest("textarea, input"))) return;
      e.preventDefault();
    };
    const onFs = () => {
      if (!strict || ending.current) return;
      if (!document.fullscreenElement) {
        push({ k: "fullscreen_exit" });
        setNeedFullscreen(true);
      } else setNeedFullscreen(false);
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("copy", onCopy, true);
    document.addEventListener("cut", onCopy, true);
    document.addEventListener("contextmenu", onMenu, true);
    document.addEventListener("fullscreenchange", onFs);
    const timer = setInterval(() => void flush(), SEND_EVERY_MS);
    return () => {
      back();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("paste", onPaste, true);
      document.removeEventListener("copy", onCopy, true);
      document.removeEventListener("cut", onCopy, true);
      document.removeEventListener("contextmenu", onMenu, true);
      document.removeEventListener("fullscreenchange", onFs);
      clearInterval(timer);
      void flush(true);
    };
  }, [on, strict, push, flush]);

  // Strict exams ask for full screen at the start where the device allows it (not on iPhones).
  useEffect(() => {
    if (!strict || !canFullscreen() || document.fullscreenElement) return;
    // After the first paint, so the exam shows behind the ask.
    const t = setTimeout(() => setNeedFullscreen(true), 0);
    return () => clearTimeout(t);
  }, [strict]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3500);
    return () => clearTimeout(t);
  }, [note]);

  const enterFullscreen = useCallback(async () => {
    try {
      await document.documentElement.requestFullscreen();
      setNeedFullscreen(false);
    } catch {
      // Refused by the browser: the exam goes on without it; leaving is still noted.
      setNeedFullscreen(false);
    }
  }, []);

  const leaveFullscreen = useCallback(() => {
    ending.current = true;
    if (typeof document !== "undefined" && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);

  return { note, needFullscreen, enterFullscreen, leaveFullscreen, flush };
}
