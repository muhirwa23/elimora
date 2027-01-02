"use client";
// Autosave for writing work. Every change is kept on this device first (so a dropped connection or closed tab loses
// nothing), then sent to the server a moment later. Each page numbers its saves so an older one never lands after a
// newer one, and every save says which server revision it was based on: if the server has moved on (another device,
// another tab, a save whose answer was lost), it refuses, and the page loads the newer text and keeps this page's
// text for the student to copy back.
import { useCallback, useEffect, useRef, useState } from "react";
import { deviceId, readLocal, removeLocal, writeLocal } from "@/lib/client/offline";
import type { OutlinePoint, Stage } from "@/lib/writing/text";
import type { WritingWork } from "./types";

export interface Fields {
  stage: Exclude<Stage, "submitted">;
  restatement: string;
  outline: OutlinePoint[];
  body: string;
  reflection: string;
}

export type SaveState = "saved" | "saving" | "waiting" | "offline" | "conflict" | "error";

interface Paste { words: number; preview: string; text: string }

interface Pending {
  fields: Fields;
  /** The server revision these changes were made on. */
  baseRev: number;
  pastes: Paste[];
  at: number;
}

const ACTIVE_WINDOW_MS = 60_000;
const KEEPALIVE_MAX_BYTES = 60_000;

export function fieldsOf(w: WritingWork): Fields {
  return {
    stage: w.stage === "submitted" ? "feedback" : w.stage,
    restatement: w.restatement ?? "",
    outline: w.outline?.length ? w.outline : [{ text: "", children: [] }],
    body: w.body,
    reflection: w.reflection ?? "",
  };
}

const sameText = (a: Fields, b: Fields) =>
  a.body === b.body && a.restatement === b.restatement && a.reflection === b.reflection && JSON.stringify(a.outline) === JSON.stringify(b.outline);

export interface Restore {
  /** This page's id for saves: the browser's id plus one for this page, so two tabs never share a save count. */
  device: string | null;
  /** Changes made on this device on top of the server's current text, to send now, or null. */
  fields: Fields | null;
  pastes: Paste[];
  /** Text from this device that the server moved past (changed elsewhere), shown for the student to copy back. */
  conflict: Fields | null;
}

/** Reads what this device kept for the work. Call once, when the editor opens. */
export function loadRestore(work: WritingWork): Restore {
  const key = `writing:${work.id}`;
  const base = deviceId();
  const device = base ? `${base}:${crypto.randomUUID().slice(0, 8)}` : null;
  const kept = readLocal<Pending>(`${key}:pending`);
  const earlierConflict = readLocal<Fields>(`${key}:conflict`);
  const server = fieldsOf(work);
  if (!kept || work.submittedAt) {
    if (kept) removeLocal(`${key}:pending`);
    return { device, fields: null, pastes: [], conflict: earlierConflict };
  }
  if (kept.baseRev === work.rev && !sameText(kept.fields, server)) return { device, fields: kept.fields, pastes: kept.pastes ?? [], conflict: earlierConflict };
  removeLocal(`${key}:pending`);
  if (sameText(kept.fields, server)) return { device, fields: null, pastes: [], conflict: earlierConflict };
  // The server changed since these edits were made: keep them to copy back rather than write over the newer text.
  writeLocal(`${key}:conflict`, kept.fields);
  return { device, fields: null, pastes: [], conflict: kept.fields };
}

export function useAutosave(taskId: string, work: WritingWork, restore: Restore, onReplaced: (w: WritingWork, mine: Fields | null) => void) {
  const device = useRef<string | null>(restore.device);
  const seq = useRef(0);
  const rev = useRef(work.rev);
  const pendingPastes = useRef<Paste[]>(restore.pastes);
  const newSession = useRef(true);
  const lastActive = useRef(0);
  const activeMs = useRef(0);
  const lastTick = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const latest = useRef<Fields>(restore.fields ?? fieldsOf(work));
  const dirty = useRef(Boolean(restore.fields));
  const [state, setState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState<Date | null>(work.savedAt ? new Date(work.savedAt) : null);
  const key = `writing:${work.id}`;
  const restored = Boolean(restore.fields);

  const keep = useCallback(() => {
    writeLocal(`${key}:pending`, { fields: latest.current, baseRev: rev.current, pastes: pendingPastes.current, at: Date.now() } satisfies Pending);
  }, [key]);

  // Counts only time the student is actually working: the tab visible and a key or click in the last minute.
  useEffect(() => {
    lastActive.current = Date.now();
    lastTick.current = Date.now();
    const mark = () => { lastActive.current = Date.now(); };
    const tick = setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === "visible" && now - lastActive.current < ACTIVE_WINDOW_MS) activeMs.current += now - lastTick.current;
      lastTick.current = now;
    }, 5000);
    window.addEventListener("keydown", mark);
    window.addEventListener("pointerdown", mark);
    return () => {
      clearInterval(tick);
      window.removeEventListener("keydown", mark);
      window.removeEventListener("pointerdown", mark);
    };
  }, []);

  const again = useRef<(() => Promise<void>) | null>(null);
  const send = useCallback(async (leaving = false) => {
    if (inFlight.current || !dirty.current) return;
    if (!device.current) { setState("error"); return; }
    inFlight.current = true;
    dirty.current = false;
    const fields = latest.current;
    seq.current += 1;
    const mySeq = seq.current;
    const pastes = pendingPastes.current.splice(0);
    const seconds = Math.round(activeMs.current / 1000);
    activeMs.current = 0;
    let sent = false;
    const putBack = () => {
      pendingPastes.current.unshift(...pastes);
      activeMs.current += seconds * 1000;
      dirty.current = true;
    };
    if (!leaving) setState("saving");
    try {
      const payload = JSON.stringify({
        ...fields,
        outline: fields.outline.filter((p) => p.text.trim() || p.children.some((c) => c.trim())),
        device: device.current, seq: mySeq, baseRev: rev.current, seconds: Math.min(seconds, 3600),
        newSession: newSession.current, pastes: pastes.length ? pastes : undefined,
      });
      // When the page is closing, a small save is sent so the browser finishes it after the page has gone.
      const res = await fetch(`/api/writing/${taskId}/work`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: payload,
        keepalive: leaving && payload.length < KEEPALIVE_MAX_BYTES,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        sent = true;
        newSession.current = false;
        if (typeof data.rev === "number") rev.current = data.rev;
        if (dirty.current) keep(); // newer edits wait, now based on the new revision
        else removeLocal(`${key}:pending`);
        setSavedAt(new Date());
        setState(dirty.current ? "waiting" : "saved");
      } else if (res.status === 409 && data.conflict && data.work) {
        const next = data.work as WritingWork;
        rev.current = next.rev;
        const mine = sameText(fields, fieldsOf(next)) ? null : fields;
        if (mine) writeLocal(`${key}:conflict`, mine);
        removeLocal(`${key}:pending`);
        latest.current = fieldsOf(next);
        dirty.current = false;
        pendingPastes.current = [];
        setState("conflict");
        onReplaced(next, mine);
      } else if (res.status === 409 && data.submitted) {
        // Handed in from another device or tab: show the handed-in work, read-only.
        removeLocal(`${key}:pending`);
        const fresh = await fetch(`/api/writing/${taskId}/work`, { credentials: "same-origin" }).then((r) => r.json()).catch(() => null);
        setState("saved");
        if (fresh?.work) onReplaced(fresh.work as WritingWork, sameText(fields, fieldsOf(fresh.work)) ? null : fields);
      } else if (res.status === 409) {
        setState("error");
      } else {
        putBack();
        setState(res.status >= 500 || res.status === 429 ? "offline" : "error");
      }
    } catch {
      putBack();
      setState("offline");
    } finally {
      inFlight.current = false;
      // Edits made while this save was on its way go next.
      if (sent && dirty.current && !leaving) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void again.current?.(), 300);
      }
    }
  }, [keep, key, onReplaced, taskId]);

  useEffect(() => {
    again.current = () => send();
  }, [send]);

  // While offline, try again every 10 seconds and as soon as the browser is back online.
  useEffect(() => {
    if (state !== "offline") return;
    const retry = setInterval(() => void send(), 10_000);
    const online = () => void send();
    window.addEventListener("online", online);
    return () => { clearInterval(retry); window.removeEventListener("online", online); };
  }, [send, state]);

  useEffect(() => {
    if (restored) timer.current = setTimeout(() => void send(), 500);
    const flush = () => { if (dirty.current) void send(true); };
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); if (timer.current) clearTimeout(timer.current); };
  }, [restored, send]);

  const change = useCallback((fields: Fields, delayMs = 1500) => {
    latest.current = fields;
    dirty.current = true;
    keep();
    setState((s) => (s === "offline" ? s : "waiting"));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void send(), delayMs);
  }, [keep, send]);

  /** Records a large paste; it is kept on the device with the text until the save that carries it goes through. */
  const notePaste = useCallback((text: string, words: number) => {
    if (words < 40) return;
    pendingPastes.current.push({ words, preview: text.slice(0, 100), text: text.slice(0, 20000) });
    keep();
  }, [keep]);

  const flushNow = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    for (let i = 0; i < 40 && inFlight.current; i++) await new Promise((r) => setTimeout(r, 150));
    await send();
    return !dirty.current;
  }, [send]);

  const clearConflict = useCallback(() => removeLocal(`${key}:conflict`), [key]);

  return { state, savedAt, change, notePaste, flushNow, clearConflict };
}
