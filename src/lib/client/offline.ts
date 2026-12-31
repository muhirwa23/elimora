"use client";
// Work that survives a dropped connection: an online/offline hook, a fetch that retries with backoff, a small
// on-device queue ("outbox") for requests that can wait, and on-device drafts. Phones on school Wi-Fi and mobile
// data drop often; a student's answers and a lecturer's edits must not be lost when they do.
//
// Nothing here logs what was typed. Stored items stay in this browser's localStorage only, under the signed-in
// person's id: another person signing in on the same computer, or anyone signing out, clears them all.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { ApiError } from "./api";

const PREFIX = "algojua:";
/** Which account this browser's saved work belongs to. */
const OWNER_KEY = PREFIX + "owner";
/** Older per-person keys from before work was kept per account; cleared with the rest. */
const LEGACY_PREFIXES = ["elimora:attempt-flags:", "elimora:plan:"];

/* ------------------------------------------------------------------ */
/* Local storage that never throws, kept per signed-in account          */
/* ------------------------------------------------------------------ */
// School computers are shared: every draft and every waiting request is stored under the signed-in person's id,
// and nothing is read or written until the page knows who that is. A different person signing in, or anyone
// signing out, clears all of it.

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null; // private mode or storage turned off
  }
}

let currentUser: string | null = null;
/** Set when another tab signed someone else in (or signed out): this page's idea of who is signed in is stale. */
let displacedUser: string | null = null;

/** The signed-in person whose work this page keeps, or null while that isn't known. */
export function offlineUser(): string | null {
  return currentUser;
}

function ownerOnDevice(): string | null {
  try {
    return storage()?.getItem(OWNER_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Removes everything this app keeps on the device: drafts, waiting requests, saved answers, for every account. */
export function clearOfflineData(): void {
  const s = storage();
  if (s) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k && (k.startsWith(PREFIX) || LEGACY_PREFIXES.some((p) => k.startsWith(p)))) keys.push(k);
      }
      keys.forEach((k) => s.removeItem(k));
    } catch {
      /* storage unavailable */
    }
  }
  currentUser = null;
  displacedUser = null;
  outboxChanged(true);
}

/**
 * Tells this page who is signed in. When the device's saved work belongs to someone else (another student on a
 * shared computer), it is all cleared first. Safe to call on every render: it does nothing when the id is the same.
 */
export function setOfflineUser(userId: string | null): void {
  // Only in the browser: on the server this module is shared by every request.
  if (typeof window === "undefined") return;
  if (!userId) {
    currentUser = null;
    return;
  }
  // A tab still showing someone who has since been replaced on another tab must not take the device back.
  if (userId === displacedUser) return;
  if (userId === currentUser && ownerOnDevice() === userId) return;
  if (ownerOnDevice() !== userId) {
    clearOfflineData();
    try {
      storage()?.setItem(OWNER_KEY, userId);
    } catch {
      /* storage unavailable: nothing is kept */
    }
  }
  currentUser = userId;
  displacedUser = null;
  // Listeners re-read later, not inside the render that called this.
  outboxChanged(true);
}

/** Reacts to another tab changing who owns the device's saved work. Exported for tests. */
export function onOwnerChanged(newOwner: string | null): void {
  if (currentUser && newOwner !== currentUser) {
    displacedUser = currentUser;
    currentUser = null;
    outboxChanged(true);
  } else if (!currentUser && displacedUser && newOwner === displacedUser) {
    // The same person signed in again on the other tab.
    currentUser = displacedUser;
    displacedUser = null;
    outboxChanged(true);
  }
}

/** Call while rendering, as soon as the signed-in person is known (before any child reads a draft). */
export function useOfflineUser(userId: string | null | undefined): void {
  if (userId) setOfflineUser(userId);
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Someone else signed in (or everyone signed out) on another tab.
    const onStorage = (e: StorageEvent) => {
      if (e.key === OWNER_KEY || e.key === null) onOwnerChanged(ownerOnDevice());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
}

/**
 * Before signing out: sends what is still waiting (for a few seconds at most), then clears everything kept on
 * this device so the next person on the computer sees none of it.
 */
export async function leaveDevice(opts: { waitMs?: number; fetchImpl?: typeof fetch } = {}): Promise<void> {
  const waitMs = opts.waitMs ?? 3000;
  try {
    if (currentUser && isOnline() && readOutbox().length) {
      await Promise.race([flushOutbox({ fetchImpl: opts.fetchImpl }).catch(() => undefined), new Promise((r) => setTimeout(r, waitMs))]);
    }
  } finally {
    clearOfflineData();
  }
}

/** The stored key for this person, or null when no one is known (then nothing is read or written). */
function scopedKey(key: string): string | null {
  if (!currentUser) return null;
  // Another tab may have signed someone else in since this page learned who was signed in.
  if (ownerOnDevice() !== currentUser) return null;
  return `${PREFIX}u:${currentUser}:${key}`;
}

export function readLocal<T>(key: string): T | null {
  const s = storage();
  const k = scopedKey(key);
  if (!s || !k) return null;
  try {
    const raw = s.getItem(k);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Saves a value; false when the browser won't keep it (full, blocked, or no one signed in). */
export function writeLocal(key: string, value: unknown): boolean {
  const s = storage();
  const k = scopedKey(key);
  if (!s || !k) return false;
  try {
    s.setItem(k, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeLocal(key: string): void {
  const k = scopedKey(key);
  if (!k) return;
  try {
    storage()?.removeItem(k);
  } catch {
    /* storage unavailable */
  }
}

/* ------------------------------------------------------------------ */
/* Online / offline                                                    */
/* ------------------------------------------------------------------ */

export function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function subscribeOnline(cb: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** True while the browser has a connection. The server render (and the first paint) count as online. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}

/** Calls `fn` (its latest version) each time the connection comes back, while `enabled`. */
export function useWhenBackOnline(fn: () => void, enabled = true): void {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const go = () => latest.current();
    window.addEventListener("online", go);
    return () => window.removeEventListener("online", go);
  }, [enabled]);
}

/** Resolves when the browser is back online (at once if it already is). */
export function waitForOnline(signal?: AbortSignal): Promise<void> {
  if (isOnline() || typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      window.removeEventListener("online", done);
      signal?.removeEventListener("abort", stop);
      resolve();
    };
    const stop = () => {
      window.removeEventListener("online", done);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    window.addEventListener("online", done);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/* ------------------------------------------------------------------ */
/* Errors and backoff                                                  */
/* ------------------------------------------------------------------ */

/** The request never reached the server (no connection, or it timed out on the way). */
export class OfflineError extends Error {
  constructor(message = "You're offline.") {
    super(message);
    this.name = "OfflineError";
  }
}

/** True for a failure of the connection itself, not an answer from the server. */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof OfflineError) return true;
  if (e instanceof ApiError) return false;
  // fetch() rejects with a TypeError ("Failed to fetch", "Load failed", "NetworkError…") when the network fails.
  if (e instanceof TypeError) return true;
  return e instanceof Error && e.name === "TimeoutError";
}

/** Wait before retry number `attempt` (0 = first retry): doubles each time up to `max`, with some jitter. */
export function backoffDelay(attempt: number, base = 500, max = 8000, random: () => number = Math.random): number {
  const full = Math.min(max, base * 2 ** Math.max(0, attempt));
  return Math.round(full * (0.5 + random() / 2));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** Server answers worth trying again: busy or briefly down. A 4xx is the server saying no, so it isn't retried. */
const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);

export interface RetryOptions {
  /** Retries after the first try (default 3). */
  retries?: number;
  baseDelay?: number;
  maxDelay?: number;
  /** Gives up on one try after this long (default 20 s); 0 for no limit, e.g. a stream. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  random?: () => number;
}

/**
 * fetch() that tries again when the connection fails or the server is briefly busy (502, 503, 504, 408, 429),
 * waiting a little longer each time. Fails at once with OfflineError when the browser is offline, so the screen
 * can say so instead of spinning. Returns the last response (ok or not) for the caller to read.
 */
export async function fetchWithRetry(input: string, init: RequestInit = {}, opts: RetryOptions = {}): Promise<Response> {
  const { retries = 3, baseDelay = 500, maxDelay = 8000, timeoutMs = 20_000, random } = opts;
  const doFetch = opts.fetchImpl ?? fetch;
  const outer = init.signal ?? undefined;
  for (let attempt = 0; ; attempt++) {
    if (!isOnline()) throw new OfflineError();
    const ctrl = new AbortController();
    const onOuter = () => ctrl.abort(outer?.reason);
    outer?.addEventListener("abort", onOuter, { once: true });
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            ctrl.abort();
          }, timeoutMs)
        : null;
    try {
      const res = await doFetch(input, {
        credentials: "same-origin",
        ...init,
        signal: ctrl.signal,
      });
      if (RETRY_STATUSES.has(res.status) && attempt < retries) {
        await sleep(backoffDelay(attempt, baseDelay, maxDelay, random), outer);
        continue;
      }
      return res;
    } catch (e) {
      if (outer?.aborted) throw e;
      const failed = timedOut || isNetworkError(e);
      if (!failed) throw e;
      if (attempt >= retries) throw new OfflineError(isOnline() ? "We couldn't reach Algojua. Check your connection." : "You're offline.");
      await sleep(backoffDelay(attempt, baseDelay, maxDelay, random), outer);
    } finally {
      if (timer) clearTimeout(timer);
      outer?.removeEventListener("abort", onOuter);
    }
  }
}

/** Reads a JSON answer, throwing ApiError (with the server's message) when it isn't ok. */
export async function readJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    const msg = (data.error as string) || (data.message as string) || `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, data.code as string | undefined);
  }
  return data as T;
}

/** JSON POST/PATCH with retries. Same result and errors as api(), plus OfflineError when the network is gone. */
export async function sendJson<T>(url: string, body: unknown, opts: RetryOptions & { method?: string; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetchWithRetry(
    url,
    {
      method: opts.method ?? "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: opts.signal,
    },
    opts,
  );
  return readJsonResponse<T>(res);
}

/* ------------------------------------------------------------------ */
/* Outbox: requests kept on this device until they go through          */
/* ------------------------------------------------------------------ */

export interface OutboxItem {
  /** Also sent as the Idempotency-Key header, so the server counts a repeated send once. */
  id: string;
  /** Who queued it: only that person's session ever sends it. */
  userId: string;
  url: string;
  method: string;
  body: unknown;
  /** What it is, for the count on screen (e.g. "flashcard"). */
  kind: string;
  createdAt: number;
  tries: number;
}

const OUTBOX = "outbox";
/** Items older than this, or tried this many times, are dropped: the server's copy has moved on. */
export const OUTBOX_MAX_AGE_MS = 14 * 24 * 3600_000;
export const OUTBOX_MAX_TRIES = 25;
/** Header names the server reads for outbox sends. */
export const IDEMPOTENCY_HEADER = "idempotency-key";
export const OFFLINE_USER_HEADER = "x-algojua-user";

const outboxListeners = new Set<() => void>();
let outboxVersion = 0;
function outboxChanged(deferred = false) {
  outboxVersion++;
  const tell = () => outboxListeners.forEach((l) => l());
  // Deferred when called while React renders (setOfflineUser), so no other component updates mid-render.
  if (deferred) queueMicrotask(tell);
  else tell();
}

/** This person's waiting requests (items of anyone else are never returned). */
export function readOutbox(): OutboxItem[] {
  const items = readLocal<OutboxItem[]>(OUTBOX);
  const me = currentUser;
  return Array.isArray(items) && me ? items.filter((i) => i && i.userId === me) : [];
}

function writeOutbox(items: OutboxItem[]): boolean {
  const ok = items.length ? writeLocal(OUTBOX, items) : (removeLocal(OUTBOX), true);
  outboxChanged();
  return ok;
}

/** Applies `change` to the outbox as it is now (re-read), so items queued meanwhile are kept. */
function updateOutbox(change: (items: OutboxItem[]) => OutboxItem[]): OutboxItem[] {
  const next = change(readOutbox());
  writeOutbox(next);
  return next;
}

let seq = 0;
/** A one-off id (also used by callers as a request id the server de-duplicates on). */
export const newRequestId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Keeps a request on this device to send later. False when the browser won't store it or no one is signed in. */
export function enqueue(item: { url: string; body: unknown; method?: string; kind?: string; id?: string }, now = Date.now()): boolean {
  if (!currentUser) return false;
  const next: OutboxItem = {
    id: item.id ?? newRequestId(),
    userId: currentUser,
    url: item.url,
    method: item.method ?? "POST",
    body: item.body,
    kind: item.kind ?? "work",
    createdAt: now,
    tries: 0,
  };
  return writeOutbox([...readOutbox(), next]);
}

let flushing: Promise<{ sent: number; left: number }> | null = null;

type LockManagerLike = { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> };
function outboxLock(): LockManagerLike | null {
  const locks = typeof navigator !== "undefined" ? (navigator as { locks?: LockManagerLike }).locks : undefined;
  return locks && typeof locks.request === "function" ? locks : null;
}

/**
 * Sends what's waiting, oldest first. Stops at the first connection failure (the rest wait for the next try).
 * A server "no" (4xx) drops the item, since sending it again can't succeed; a busy server keeps it. Signed out
 * (401): everything waiting is dropped, because it must never go out under the next person's session. Only one
 * tab sends at a time (Web Locks), and each item carries its id so a repeat is counted once by the server.
 */
export function flushOutbox(opts: { fetchImpl?: typeof fetch; now?: number } = {}): Promise<{ sent: number; left: number }> {
  if (flushing) return flushing;
  const run = async () => {
    let sent = 0;
    const now = opts.now ?? Date.now();
    const fresh = (i: OutboxItem) => now - i.createdAt < OUTBOX_MAX_AGE_MS && i.tries < OUTBOX_MAX_TRIES;
    for (;;) {
      const me = currentUser;
      const items = updateOutbox((all) => all.filter(fresh));
      const item = items[0];
      if (!item || !me || !isOnline()) return { sent, left: items.length };
      const bump = () => updateOutbox((all) => all.map((i) => (i.id === item.id ? { ...i, tries: i.tries + 1 } : i)));
      let res: Response;
      try {
        res = await fetchWithRetry(
          item.url,
          {
            method: item.method,
            headers: { "content-type": "application/json", [IDEMPOTENCY_HEADER]: item.id, [OFFLINE_USER_HEADER]: item.userId },
            body: JSON.stringify(item.body),
          },
          { retries: 0, fetchImpl: opts.fetchImpl },
        );
      } catch {
        return { sent, left: bump().length };
      }
      if (res.status === 401) {
        // The session ended: this person's waiting work is dropped, never kept for whoever signs in next.
        return { sent, left: updateOutbox(() => []).length };
      }
      // Busy: keep it for the next try.
      if (res.status >= 500 || res.status === 408 || res.status === 429) return { sent, left: bump().length };
      if (res.ok) sent++;
      updateOutbox((all) => all.filter((i) => i.id !== item.id));
    }
  };
  const lock = outboxLock();
  // Cleared in a later tick, after `flushing` is set (a run with nothing to send finishes without waiting).
  flushing = (lock ? lock.request("algojua-outbox", run) : run()).finally(() => {
    flushing = null;
    outboxChanged();
  });
  outboxChanged();
  return flushing;
}

export type SendOrQueueResult<T> = { status: "sent"; data: T } | { status: "queued" };

/**
 * Sends now when it can; when the connection is gone, keeps the request on this device and sends it later.
 * Only for requests that are safe to send late (a flashcard rating, a saved answer). A server "no" still throws.
 * The same request id goes with every try (and with the queued copy), so the server counts it once.
 */
export async function sendOrQueue<T>(
  url: string,
  body: unknown,
  opts: {
    method?: string;
    kind?: string;
    fetchImpl?: typeof fetch;
    retries?: number;
  } = {},
): Promise<SendOrQueueResult<T>> {
  const id = newRequestId();
  const queue = (): SendOrQueueResult<T> => {
    if (!enqueue({ url, body, method: opts.method, kind: opts.kind, id }))
      throw new OfflineError("You're offline, and this browser couldn't keep your work. Try again when you're back online.");
    return { status: "queued" };
  };
  // Keep order: while older items wait, a new one waits behind them.
  if (!isOnline() || readOutbox().length) {
    const r = queue();
    void flushOutbox({ fetchImpl: opts.fetchImpl });
    return r;
  }
  try {
    const res = await fetchWithRetry(
      url,
      {
        method: opts.method ?? "POST",
        headers: { "content-type": "application/json", [IDEMPOTENCY_HEADER]: id, ...(currentUser ? { [OFFLINE_USER_HEADER]: currentUser } : {}) },
        body: JSON.stringify(body),
      },
      { fetchImpl: opts.fetchImpl, retries: opts.retries ?? 2 },
    );
    return { status: "sent", data: await readJsonResponse<T>(res) };
  } catch (e) {
    if (isNetworkError(e)) return queue();
    throw e;
  }
}

function subscribeOutbox(cb: () => void) {
  outboxListeners.add(cb);
  const onStorage = (e: StorageEvent) => (e.key === null || (e.key.startsWith(PREFIX) && e.key.endsWith(`:${OUTBOX}`)) || e.key === OWNER_KEY) && outboxChanged();
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    outboxListeners.delete(cb);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

let countCache = { version: -1, count: 0 };
function outboxCount() {
  if (countCache.version !== outboxVersion) countCache = { version: outboxVersion, count: readOutbox().length };
  return countCache.count;
}

/** How many requests are waiting on this device. */
export function useOutboxCount(): number {
  return useSyncExternalStore(subscribeOutbox, outboxCount, () => 0);
}

/** True while waiting work is being sent. */
export function useOutboxSending(): boolean {
  return useSyncExternalStore(subscribeOutbox, () => flushing !== null, () => false);
}

/** Sends waiting work when the page opens, when the connection comes back, when the tab is shown, and every 30 s. */
export function useOutboxSync(): void {
  useEffect(() => {
    const go = () => {
      if (isOnline() && readOutbox().length) void flushOutbox();
    };
    const onVis = () => {
      if (document.visibilityState === "visible") go();
    };
    go();
    window.addEventListener("online", go);
    document.addEventListener("visibilitychange", onVis);
    const t = window.setInterval(go, 30_000);
    return () => {
      window.removeEventListener("online", go);
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(t);
    };
  }, []);
}

/* ------------------------------------------------------------------ */
/* Drafts                                                              */
/* ------------------------------------------------------------------ */

interface Stored<T> {
  v: T;
  at: number;
}

/** Drafts are kept for a week. */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 3600_000;

export function saveDraft(key: string, value: unknown, now = Date.now()): boolean {
  return writeLocal(`draft:${key}`, {
    v: value,
    at: now,
  } satisfies Stored<unknown>);
}

export function readDraft<T>(key: string, now = Date.now()): T | null {
  const d = readLocal<Stored<T>>(`draft:${key}`);
  if (!d || typeof d !== "object" || !("v" in d)) return null;
  if (typeof d.at !== "number" || now - d.at > DRAFT_MAX_AGE_MS) {
    removeLocal(`draft:${key}`);
    return null;
  }
  return d.v;
}

export function clearDraft(key: string): void {
  removeLocal(`draft:${key}`);
}

/** Saves `value` as a draft a moment after it stops changing (and right away when the page is hidden). */
export function useDraftAutosave(key: string | null, value: unknown, enabled = true, delay = 400): void {
  const latest = useRef({ key, value, enabled });
  useEffect(() => {
    latest.current = { key, value, enabled };
    if (!key || !enabled) return;
    const t = window.setTimeout(() => saveDraft(key, value), delay);
    return () => window.clearTimeout(t);
  }, [key, value, enabled, delay]);
  useEffect(() => {
    const now = () => {
      const l = latest.current;
      if (l.key && l.enabled) saveDraft(l.key, l.value);
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") now();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", now);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", now);
    };
  }, []);
}

/** A short, stable key part from some text (for drafts of things that have no id of their own). */
export function shortHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/* ------------------------------------------------------------------ */
/* Answers kept on this device while they aren't saved yet              */
/* ------------------------------------------------------------------ */

/**
 * Answers the student changed that the server hasn't confirmed yet, for one exam attempt. Kept until the save goes
 * through, so closing the tab or losing the connection doesn't lose them. Each one remembers when it was changed
 * (this device's clock) and the last save number this device had sent by then, so a newer save on the server (from
 * another device, or one that went through without an answer) wins over it.
 */
export const pendingAnswersKey = (attemptId: string) => `attempt:${attemptId}:pending`;

export interface PendingAnswer<T = unknown> {
  v: T;
  /** When it was changed, by this device's clock. */
  at: number;
  /** The last save number this device had sent for the attempt when it was changed (0 for none). */
  after: number;
}

/** What the server says about the attempt's last save. */
export interface ServerSave {
  /** Which device saved last (null: an older page, or never saved). */
  device: string | null;
  /** That device's save number. */
  seq: number | null;
  /** When it was saved, by the server's clock (ISO). */
  savedAt: string | null;
}

function readPendingRaw(attemptId: string): Record<string, PendingAnswer> {
  const v = readLocal<Record<string, unknown>>(pendingAnswersKey(attemptId));
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, PendingAnswer> = {};
  for (const [k, e] of Object.entries(v)) {
    if (e && typeof e === "object" && "v" in e && typeof (e as PendingAnswer).at === "number") {
      const p = e as PendingAnswer;
      out[k] = { v: p.v, at: p.at, after: typeof p.after === "number" ? p.after : 0 };
    }
  }
  return out;
}

function writePendingRaw(attemptId: string, entries: Record<string, PendingAnswer>): boolean {
  if (!Object.keys(entries).length) {
    removeLocal(pendingAnswersKey(attemptId));
    return true;
  }
  return writeLocal(pendingAnswersKey(attemptId), entries);
}

/**
 * True when this device's unsaved answer is newer than the server's last save. `clockOffset` is the server's
 * clock minus this device's (from the page's fetch), to compare a save made on another device.
 */
export function pendingIsNewer(p: Pick<PendingAnswer, "at" | "after">, server: ServerSave | null | undefined, myDevice: string | null, clockOffset = 0): boolean {
  if (!server) return true;
  // Saved by this device: answers changed before that save went out were carried by it.
  if (myDevice && server.device === myDevice && typeof server.seq === "number") return p.after >= server.seq;
  // Saved somewhere else (or by an older page): the later of the two wins.
  if (!server.savedAt) return true;
  const savedOnDeviceClock = new Date(server.savedAt).getTime() - clockOffset;
  return !Number.isFinite(savedOnDeviceClock) || p.at >= savedOnDeviceClock;
}

/**
 * The answers waiting on this device. With `server`, answers older than the server's last save are dropped (and
 * forgotten), since the server's copy is newer.
 */
export function readPendingAnswers<T>(attemptId: string, server?: { save: ServerSave | null; device: string | null; clockOffset?: number }): Record<string, T> {
  const raw = readPendingRaw(attemptId);
  let keep = raw;
  if (server) {
    keep = Object.fromEntries(Object.entries(raw).filter(([, p]) => pendingIsNewer(p, server.save, server.device, server.clockOffset)));
    if (Object.keys(keep).length !== Object.keys(raw).length) writePendingRaw(attemptId, keep);
  }
  return Object.fromEntries(Object.entries(keep).map(([k, p]) => [k, p.v as T]));
}

/** Keeps the answers just changed (merged with ones already waiting). `after`: the last save number sent so far. */
export function keepPendingAnswers(attemptId: string, changed: Record<string, unknown>, opts: { now?: number; after?: number } = {}): boolean {
  const at = opts.now ?? Date.now();
  const after = opts.after ?? 0;
  const next = { ...readPendingRaw(attemptId) };
  for (const [k, v] of Object.entries(changed)) next[k] = { v, at, after };
  return writePendingRaw(attemptId, next);
}

/**
 * After a save went through: drops the waiting answers that the save carried. An answer changed again while the
 * save was on its way stays (its value differs from what was sent).
 */
export function confirmPendingAnswers(attemptId: string, sent: Record<string, unknown>): void {
  const left = Object.fromEntries(Object.entries(readPendingRaw(attemptId)).filter(([k, p]) => JSON.stringify(p.v) !== JSON.stringify(sent[k])));
  writePendingRaw(attemptId, left);
}

export function clearPendingAnswers(attemptId: string): void {
  removeLocal(pendingAnswersKey(attemptId));
  removeLocal(`attempt:${attemptId}:seq`);
}

/** The server's saved answers with this device's unsaved ones on top (they are newer). */
export function mergeAnswers<T>(server: Record<string, T> | null | undefined, pending: Record<string, T>): Record<string, T> {
  return { ...(server ?? {}), ...pending };
}

/* ------------------------------------------------------------------ */
/* Exam autosave numbering                                              */
/* ------------------------------------------------------------------ */

/** This browser's id for exam saves (per signed-in person). Null when nothing can be kept. */
export function deviceId(): string | null {
  const kept = readLocal<string>("device");
  if (typeof kept === "string" && kept) return kept;
  const id = newRequestId();
  return writeLocal("device", id) ? id : null;
}

/** The last save number this device sent for an attempt. */
export function lastSaveSeq(attemptId: string): number {
  const n = readLocal<number>(`attempt:${attemptId}:seq`);
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * The number for the next save of an attempt: one more than any this device has sent (kept on the device) or the
 * server has seen from it, so a newer save always carries a bigger number.
 */
export function nextSaveSeq(attemptId: string, atLeast = 0): number {
  const n = Math.max(lastSaveSeq(attemptId), Math.floor(atLeast)) + 1;
  writeLocal(`attempt:${attemptId}:seq`, n);
  return n;
}
