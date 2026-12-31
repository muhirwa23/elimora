"use client";
// What a student has done in a lab (cells typed, code written, the last run), kept outside the component. The board
// can draw a lab again (a phone keyboard or rotation changes its size, the student scrolls back): the work and the
// field being typed in come back instead of starting over.
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

const store = new Map<string, unknown>();
const MAX = 60;

function remember(key: string, value: unknown) {
  store.delete(key);
  store.set(key, value);
  if (store.size > MAX) store.delete(store.keys().next().value as string);
}

/**
 * Forgets all work done in labs: called when a lesson starts again from the beginning ("Restart lesson"), so the
 * labs come back empty instead of showing the last run's cells, code and answers.
 */
export function forgetLabWork() {
  store.clear();
}

/** The lab's identity: the same lab in the same lesson gets the same key, wherever it is drawn. */
export function labKey(lab: object): string {
  return JSON.stringify(lab);
}

/** Like useState, but the value outlives the component: drawn again, the lab shows what the student had. */
export function useKeptState<T>(key: string, init: () => T): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (store.has(key) ? (store.get(key) as T) : init()));
  const set = useCallback(
    (next: T | ((prev: T) => T)) =>
      setValue((prev) => {
        const v = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        remember(key, v);
        return v;
      }),
    [key],
  );
  return [value, set];
}

interface FocusNote {
  field: string;
  start: number | null;
  end: number | null;
  at: number;
}

/**
 * Puts the focus back in the field the student was typing in when the lab was drawn again a moment ago. Fields are
 * found by their data-field attribute inside `root`.
 */
export function useKeptFocus(key: string, root: RefObject<HTMLElement | null>) {
  const focusKey = useMemo(() => `${key}::focus`, [key]);
  const last = useRef<FocusNote | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const note = store.get(focusKey) as FocusNote | undefined;
    if (note && Date.now() - note.at < 2000) {
      const field = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${CSS.escape(note.field)}"]`);
      if (field && document.activeElement !== field) {
        field.focus({ preventScroll: true });
        if (note.start !== null) field.setSelectionRange(note.start, note.end ?? note.start);
      }
    }
    store.delete(focusKey);
    const track = () => {
      const a = document.activeElement as HTMLInputElement | null;
      last.current = a && el.contains(a) && a.dataset.field ? { field: a.dataset.field, start: a.selectionStart ?? null, end: a.selectionEnd ?? null, at: Date.now() } : null;
    };
    el.addEventListener("focusin", track);
    el.addEventListener("input", track);
    el.addEventListener("keyup", track);
    el.addEventListener("selectionchange", track);
    const left = () => setTimeout(() => (last.current = null), 0);
    el.addEventListener("focusout", left);
    return () => {
      el.removeEventListener("focusin", track);
      el.removeEventListener("input", track);
      el.removeEventListener("keyup", track);
      el.removeEventListener("selectionchange", track);
      el.removeEventListener("focusout", left);
      // Taken off the page while a field had the focus: note it, so the lab drawn next puts it back.
      const a = document.activeElement as HTMLInputElement | null;
      const note = a && el.contains(a) && a.dataset.field ? { field: a.dataset.field, start: a.selectionStart ?? null, end: a.selectionEnd ?? null, at: Date.now() } : last.current;
      if (note) store.set(focusKey, { ...note, at: Date.now() });
    };
  }, [focusKey, root]);
}
