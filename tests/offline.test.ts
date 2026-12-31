import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backoffDelay,
  clearDraft,
  clearOfflineData,
  IDEMPOTENCY_HEADER,
  lastSaveSeq,
  leaveDevice,
  nextSaveSeq,
  OFFLINE_USER_HEADER,
  offlineUser,
  onOwnerChanged,
  pendingIsNewer,
  setOfflineUser,
  confirmPendingAnswers,
  enqueue,
  fetchWithRetry,
  flushOutbox,
  isNetworkError,
  keepPendingAnswers,
  mergeAnswers,
  OfflineError,
  OUTBOX_MAX_AGE_MS,
  readDraft,
  readOutbox,
  readPendingAnswers,
  saveDraft,
  sendJson,
  sendOrQueue,
  shortHash,
  DRAFT_MAX_AGE_MS,
} from "@/lib/client/offline";
import { ApiError } from "@/lib/client/api";

// A browser-like world: localStorage, online/offline events and navigator.onLine we can flip.
function fakeWindow() {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  return {
    store,
    win: {
      localStorage,
      addEventListener: (t: string, f: () => void) => (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(f),
      removeEventListener: (t: string, f: () => void) => listeners.get(t)?.delete(f),
      fire: (t: string) => listeners.get(t)?.forEach((f) => f()),
    },
  };
}

const nav = { onLine: true };
let w: ReturnType<typeof fakeWindow>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const netFail = () => Promise.reject(new TypeError("Failed to fetch"));
const noJitter = () => 1;

beforeEach(() => {
  w = fakeWindow();
  nav.onLine = true;
  vi.stubGlobal("window", w.win);
  vi.stubGlobal("navigator", nav);
  vi.useFakeTimers();
  clearOfflineData();
  setOfflineUser("u1");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("backoffDelay", () => {
  it("doubles from the base and stops at the cap", () => {
    expect([0, 1, 2, 3, 4, 5].map((n) => backoffDelay(n, 500, 8000, noJitter))).toEqual([500, 1000, 2000, 4000, 8000, 8000]);
  });
  it("jitters between half and the full wait", () => {
    expect(backoffDelay(2, 500, 8000, () => 0)).toBe(1000);
    expect(backoffDelay(2, 500, 8000, () => 0.5)).toBe(1500);
  });
});

describe("isNetworkError", () => {
  it("tells a dropped connection from a server answer", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new OfflineError())).toBe(true);
    expect(isNetworkError(new ApiError(400, "Bad"))).toBe(false);
    expect(isNetworkError(new Error("boom"))).toBe(false);
  });
});

describe("fetchWithRetry", () => {
  it("tries again after a dropped connection, waiting longer each time", async () => {
    const f = vi
      .fn()
      .mockImplementationOnce(netFail)
      .mockImplementationOnce(netFail)
      .mockResolvedValueOnce(json(200, { ok: true }));
    const p = fetchWithRetry("/api/x", {}, { fetchImpl: f, random: noJitter, baseDelay: 500 });
    await vi.advanceTimersByTimeAsync(0);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f).toHaveBeenCalledTimes(3);
    expect((await p).status).toBe(200);
  });

  it("tries again when the server is busy (503) and returns the good answer", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(503, {}))
      .mockResolvedValueOnce(json(200, { n: 1 }));
    const p = fetchWithRetry("/api/x", {}, { fetchImpl: f, random: noJitter });
    await vi.runAllTimersAsync();
    expect((await p).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a request the server refused (400)", async () => {
    const f = vi.fn().mockResolvedValue(json(400, { error: "No" }));
    const res = await fetchWithRetry("/api/x", {}, { fetchImpl: f });
    expect(res.status).toBe(400);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("gives up with OfflineError after the last retry", async () => {
    const f = vi.fn().mockImplementation(netFail);
    const p = fetchWithRetry("/api/x", {}, { fetchImpl: f, retries: 2, random: noJitter });
    const caught = p.catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await caught).toBeInstanceOf(OfflineError);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("fails at once while the browser is offline, without calling the network", async () => {
    nav.onLine = false;
    const f = vi.fn();
    await expect(fetchWithRetry("/api/x", {}, { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError);
    expect(f).not.toHaveBeenCalled();
  });

  it("counts a try that hangs past the time limit as failed and tries again", async () => {
    const f = vi
      .fn()
      .mockImplementationOnce(
        (_u: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))),
      )
      .mockResolvedValueOnce(json(200, {}));
    const p = fetchWithRetry("/api/x", {}, { fetchImpl: f, timeoutMs: 1000, random: noJitter });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(500);
    expect((await p).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("stops when the caller cancels", async () => {
    const ctrl = new AbortController();
    const f = vi.fn().mockImplementation(netFail);
    const p = fetchWithRetry("/api/x", { signal: ctrl.signal }, { fetchImpl: f, random: noJitter }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(0);
    ctrl.abort();
    await vi.runAllTimersAsync();
    expect(await p).not.toBeInstanceOf(OfflineError);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("sendJson", () => {
  it("returns the JSON and throws the server's message on an error", async () => {
    expect(await sendJson("/api/x", { a: 1 }, { fetchImpl: vi.fn().mockResolvedValue(json(200, { due: "soon" })) })).toEqual({ due: "soon" });
    await expect(sendJson("/api/x", {}, { fetchImpl: vi.fn().mockResolvedValue(json(403, { error: "Not yours", code: "x" })) })).rejects.toMatchObject({
      status: 403,
      message: "Not yours",
    });
  });
});

describe("outbox", () => {
  it("keeps a request on the device when the connection drops, and sends it later", async () => {
    const down = vi.fn().mockImplementation(netFail);
    const p = sendOrQueue("/api/study-sets/s1/review", { cardNo: 2, grade: "good" }, { fetchImpl: down, kind: "flashcard" });
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ status: "queued" });
    expect(readOutbox()).toHaveLength(1);
    expect(readOutbox()[0]).toMatchObject({ url: "/api/study-sets/s1/review", body: { cardNo: 2, grade: "good" }, kind: "flashcard" });

    const up = vi.fn().mockResolvedValue(json(200, { due: "x" }));
    expect(await flushOutbox({ fetchImpl: up })).toEqual({ sent: 1, left: 0 });
    expect(up).toHaveBeenCalledWith(
      "/api/study-sets/s1/review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ cardNo: 2, grade: "good" }) }),
    );
    expect(readOutbox()).toHaveLength(0);
  });

  it("queues straight away while offline", async () => {
    nav.onLine = false;
    const f = vi.fn();
    expect(await sendOrQueue("/api/a", { n: 1 }, { fetchImpl: f })).toEqual({ status: "queued" });
    expect(f).not.toHaveBeenCalled();
    expect(readOutbox()).toHaveLength(1);
  });

  it("sends now and returns the answer when online", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { due: "tomorrow" }));
    expect(await sendOrQueue("/api/a", { n: 1 }, { fetchImpl: f })).toEqual({ status: "sent", data: { due: "tomorrow" } });
    expect(readOutbox()).toHaveLength(0);
  });

  it("throws a server refusal instead of queueing it", async () => {
    const f = vi.fn().mockResolvedValue(json(422, { error: "Bad card" }));
    await expect(sendOrQueue("/api/a", {}, { fetchImpl: f })).rejects.toBeInstanceOf(ApiError);
    expect(readOutbox()).toHaveLength(0);
  });

  it("keeps the order: a new item waits behind older ones", async () => {
    nav.onLine = false;
    await sendOrQueue("/api/a", { n: 1 });
    nav.onLine = true;
    const f = vi.fn().mockImplementation(netFail);
    expect(await sendOrQueue("/api/a", { n: 2 }, { fetchImpl: f })).toEqual({ status: "queued" });
    await vi.runAllTimersAsync();
    const sent: unknown[] = [];
    const up = vi.fn().mockImplementation(async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return json(200, {});
    });
    await flushOutbox({ fetchImpl: up });
    expect(sent).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("stops at a dropped connection, keeps a busy server's item, drops a refused one", async () => {
    enqueue({ url: "/api/1", body: 1 });
    enqueue({ url: "/api/2", body: 2 });
    enqueue({ url: "/api/3", body: 3 });
    const f = vi.fn().mockResolvedValueOnce(json(400, {})).mockResolvedValueOnce(json(503, {}));
    expect(await flushOutbox({ fetchImpl: f })).toEqual({ sent: 0, left: 2 });
    expect(readOutbox().map((i) => [i.url, i.tries])).toEqual([
      ["/api/2", 1],
      ["/api/3", 0],
    ]);
    const g = vi.fn().mockImplementation(netFail);
    expect(await flushOutbox({ fetchImpl: g })).toEqual({ sent: 0, left: 2 });
    expect(g).toHaveBeenCalledTimes(1);
  });

  it("drops items that are too old", async () => {
    enqueue({ url: "/api/old", body: 1 }, Date.now() - OUTBOX_MAX_AGE_MS - 1);
    const f = vi.fn();
    expect(await flushOutbox({ fetchImpl: f })).toEqual({ sent: 0, left: 0 });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("drafts", () => {
  it("saves, reads back and clears a draft", () => {
    saveDraft("exam:e1:q0", { prompt: "What is a cell?" });
    expect(readDraft("exam:e1:q0")).toEqual({ prompt: "What is a cell?" });
    clearDraft("exam:e1:q0");
    expect(readDraft("exam:e1:q0")).toBeNull();
  });
  it("forgets a draft older than a week", () => {
    saveDraft("k", "old", Date.now() - DRAFT_MAX_AGE_MS - 1);
    expect(readDraft("k")).toBeNull();
  });
  it("reads nothing when storage is unavailable", () => {
    vi.stubGlobal("window", {});
    expect(saveDraft("k", 1)).toBe(false);
    expect(readDraft("k")).toBeNull();
  });
  it("gives a stable short key for text", () => {
    expect(shortHash("abc")).toBe(shortHash("abc"));
    expect(shortHash("abc")).not.toBe(shortHash("abd"));
  });
});

describe("answers waiting to be saved", () => {
  it("keeps changed answers until a save confirms them", () => {
    keepPendingAnswers("a1", { "0": "B" });
    keepPendingAnswers("a1", { "1": true });
    expect(readPendingAnswers("a1")).toEqual({ "0": "B", "1": true });
    // The save carried both, but question 1 was changed again on its way: it stays.
    keepPendingAnswers("a1", { "1": false });
    confirmPendingAnswers("a1", { "0": "B", "1": true });
    expect(readPendingAnswers("a1")).toEqual({ "1": false });
    confirmPendingAnswers("a1", { "1": false });
    expect(readPendingAnswers("a1")).toEqual({});
  });
  it("puts this device's unsaved answers over the server's", () => {
    expect(mergeAnswers({ "0": "A", "2": "C" }, { "0": "B" })).toEqual({ "0": "B", "2": "C" });
    expect(mergeAnswers(null, { "1": 3 })).toEqual({ "1": 3 });
  });
});

const headerOf = (init: RequestInit | undefined, name: string) => new Headers(init?.headers).get(name);

describe("work kept per signed-in person (shared computers)", () => {
  it("keeps nothing until someone is signed in", async () => {
    clearOfflineData();
    expect(offlineUser()).toBeNull();
    expect(saveDraft("k", 1)).toBe(false);
    expect(readDraft("k")).toBeNull();
    expect(enqueue({ url: "/api/a", body: 1 })).toBe(false);
    nav.onLine = false;
    await expect(sendOrQueue("/api/a", { n: 1 })).rejects.toBeInstanceOf(OfflineError);
    expect(w.store.size).toBe(0);
  });

  it("stores everything under the person's id", () => {
    saveDraft("quiz:s1", { a: 1 });
    enqueue({ url: "/api/a", body: 1 });
    const keys = [...w.store.keys()].sort();
    expect(keys).toEqual(["algojua:owner", "algojua:u:u1:draft:quiz:s1", "algojua:u:u1:outbox"]);
    expect(readOutbox()[0]).toMatchObject({ userId: "u1" });
  });

  it("clears the first student's drafts and waiting work when another student signs in", () => {
    saveDraft("quiz:s1", { answers: { "0": "A" } });
    keepPendingAnswers("a1", { "0": "B" });
    enqueue({ url: "/api/study-sets/s1/review", body: { cardNo: 1, grade: "good" }, kind: "flashcard" });
    setOfflineUser("u2");
    expect(readDraft("quiz:s1")).toBeNull();
    expect(readPendingAnswers("a1")).toEqual({});
    expect(readOutbox()).toEqual([]);
    expect([...w.store.keys()]).toEqual(["algojua:owner"]);
    expect(w.store.get("algojua:owner")).toBe("u2");
    // Back to the first student: their old work is gone too, not just hidden.
    setOfflineUser("u1");
    expect(readDraft("quiz:s1")).toBeNull();
  });

  it("keeps the same person's work across a reload", () => {
    saveDraft("quiz:s1", { idx: 2 });
    setOfflineUser(null);
    expect(readDraft("quiz:s1")).toBeNull();
    setOfflineUser("u1");
    expect(readDraft("quiz:s1")).toEqual({ idx: 2 });
  });

  it("never sends an item queued by someone else, even if one is found under this person's key", async () => {
    const other = { id: "x1", userId: "u9", url: "/api/a", method: "POST", body: 1, kind: "work", createdAt: Date.now(), tries: 0 };
    w.store.set("algojua:u:u1:outbox", JSON.stringify([other]));
    const f = vi.fn().mockResolvedValue(json(200, {}));
    expect(await flushOutbox({ fetchImpl: f })).toEqual({ sent: 0, left: 0 });
    expect(f).not.toHaveBeenCalled();
  });

  it("stops using the device's work when another tab signs someone else in", () => {
    saveDraft("k", 1);
    w.store.set("algojua:owner", "u2");
    // Before this tab hears about it, reads and writes already refuse (the owner on the device changed).
    expect(readDraft("k")).toBeNull();
    expect(saveDraft("k", 2)).toBe(false);
    onOwnerChanged("u2");
    expect(offlineUser()).toBeNull();
    // This tab still shows the first student: it must not take the device back from the second.
    setOfflineUser("u1");
    expect(offlineUser()).toBeNull();
    expect(w.store.get("algojua:owner")).toBe("u2");
    // The first student signs in again on the other tab: this tab carries on.
    w.store.set("algojua:owner", "u1");
    onOwnerChanged("u1");
    expect(offlineUser()).toBe("u1");
    expect(readDraft("k")).toBe(1);
  });

  it("clears every key of this app on sign-out, and nothing else", () => {
    saveDraft("k", 1);
    w.store.set("elimora:attempt-flags:a1", "[1]");
    w.store.set("elimora:plan:s1", "{}");
    w.store.set("elimora:learnWidth", "400");
    w.store.set("other-site", "x");
    clearOfflineData();
    expect([...w.store.keys()].sort()).toEqual(["elimora:learnWidth", "other-site"]);
    expect(offlineUser()).toBeNull();
  });

  it("sends what is waiting before signing out, then clears the device", async () => {
    enqueue({ url: "/api/a", body: 1 });
    saveDraft("k", 1);
    const f = vi.fn().mockResolvedValue(json(200, {}));
    await leaveDevice({ fetchImpl: f });
    expect(f).toHaveBeenCalledTimes(1);
    expect(w.store.size).toBe(0);
    expect(offlineUser()).toBeNull();
  });

  it("still clears the device when sending takes too long", async () => {
    enqueue({ url: "/api/a", body: 1 });
    const hang = vi.fn().mockImplementation(
      (_u: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))),
    );
    const p = leaveDevice({ fetchImpl: hang, waitMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(w.store.size).toBe(0);
    // The send itself gives up at its own time limit.
    await vi.advanceTimersByTimeAsync(20_000);
  });
});

describe("outbox safety", () => {
  it("drops everything waiting when the session has ended (401), so the next person's session never sends it", async () => {
    enqueue({ url: "/api/1", body: 1 });
    enqueue({ url: "/api/2", body: 2 });
    const f = vi.fn().mockResolvedValue(json(401, { error: "Please sign in." }));
    expect(await flushOutbox({ fetchImpl: f })).toEqual({ sent: 0, left: 0 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toEqual([]);
  });

  it("keeps an item queued while another was being sent, when that send fails", async () => {
    enqueue({ url: "/api/1", body: 1 });
    let fail!: (e: unknown) => void;
    const f = vi.fn().mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    const p = flushOutbox({ fetchImpl: f });
    await vi.advanceTimersByTimeAsync(0);
    enqueue({ url: "/api/2", body: 2 });
    fail(new TypeError("Failed to fetch"));
    expect(await p).toEqual({ sent: 0, left: 2 });
    expect(readOutbox().map((i) => [i.url, i.tries])).toEqual([
      ["/api/1", 1],
      ["/api/2", 0],
    ]);
  });

  it("keeps an item queued while another was being sent, when the server is busy", async () => {
    enqueue({ url: "/api/1", body: 1 });
    let answer!: (r: Response) => void;
    const f = vi.fn().mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const p = flushOutbox({ fetchImpl: f });
    await vi.advanceTimersByTimeAsync(0);
    enqueue({ url: "/api/2", body: 2 });
    answer(json(503, {}));
    expect(await p).toEqual({ sent: 0, left: 2 });
    expect(readOutbox().map((i) => i.url)).toEqual(["/api/1", "/api/2"]);
  });

  it("sends each item with its id as the idempotency key, and who queued it", async () => {
    enqueue({ url: "/api/1", body: 1 });
    const id = readOutbox()[0].id;
    const f = vi.fn().mockResolvedValue(json(200, {}));
    await flushOutbox({ fetchImpl: f });
    const init = f.mock.calls[0][1] as RequestInit;
    expect(headerOf(init, IDEMPOTENCY_HEADER)).toBe(id);
    expect(headerOf(init, OFFLINE_USER_HEADER)).toBe("u1");
  });

  it("uses one request id for every try of a send and for its queued copy", async () => {
    const f = vi.fn().mockImplementation(netFail);
    const p = sendOrQueue("/api/a", { n: 1 }, { fetchImpl: f, retries: 2 });
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ status: "queued" });
    const ids = f.mock.calls.map((c) => headerOf(c[1] as RequestInit, IDEMPOTENCY_HEADER));
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
    expect(readOutbox()[0].id).toBe(ids[0]);
  });

  it("lets only one tab send at a time (Web Locks)", async () => {
    const names: string[] = [];
    let held: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (name: string, cb: () => Promise<unknown>) => {
        names.push(name);
        const run = held.then(cb);
        held = run.catch(() => {});
        return run;
      },
    };
    vi.stubGlobal("navigator", { onLine: true, locks });
    enqueue({ url: "/api/1", body: 1 });
    const f = vi.fn().mockResolvedValue(json(200, {}));
    expect(await flushOutbox({ fetchImpl: f })).toEqual({ sent: 1, left: 0 });
    expect(names).toEqual(["algojua-outbox"]);
  });
});

describe("exam answers: newer saves win", () => {
  it("numbers saves so each is bigger than any this device or the server has seen", () => {
    expect(lastSaveSeq("a1")).toBe(0);
    expect(nextSaveSeq("a1")).toBe(1);
    expect(nextSaveSeq("a1")).toBe(2);
    expect(nextSaveSeq("a1", 10)).toBe(11);
    expect(lastSaveSeq("a1")).toBe(11);
    expect(nextSaveSeq("a2", 0)).toBe(1);
  });

  it("an answer changed after this device's last save stays; one carried by a later save goes", () => {
    const mine = { device: "dev-1", seq: 4, savedAt: "2026-12-31T10:00:00.000Z" };
    expect(pendingIsNewer({ at: 0, after: 4 }, mine, "dev-1")).toBe(true);
    expect(pendingIsNewer({ at: 0, after: 3 }, mine, "dev-1")).toBe(false);
  });

  it("an answer older than another device's save goes; a newer one stays (clocks lined up)", () => {
    const savedAt = "2026-12-31T10:00:00.000Z";
    const t = new Date(savedAt).getTime();
    const other = { device: "dev-2", seq: 9, savedAt };
    expect(pendingIsNewer({ at: t - 1000, after: 50 }, other, "dev-1")).toBe(false);
    expect(pendingIsNewer({ at: t + 1000, after: 0 }, other, "dev-1")).toBe(true);
    // This phone's clock is 5 minutes behind the server's.
    const offset = 5 * 60_000;
    expect(pendingIsNewer({ at: t - offset + 1000, after: 0 }, other, "dev-1", offset)).toBe(true);
    expect(pendingIsNewer({ at: t - offset - 1000, after: 0 }, other, "dev-1", offset)).toBe(false);
  });

  it("keeps the answer when the server has no save to compare with", () => {
    expect(pendingIsNewer({ at: 1, after: 0 }, null, "dev-1")).toBe(true);
    expect(pendingIsNewer({ at: 1, after: 0 }, { device: null, seq: null, savedAt: null }, "dev-1")).toBe(true);
  });

  it("drops (and forgets) waiting answers the server's newer save replaced", () => {
    const savedAt = "2026-12-31T10:00:00.000Z";
    const t = new Date(savedAt).getTime();
    keepPendingAnswers("a1", { "0": "old" }, { now: t - 60_000, after: 0 });
    keepPendingAnswers("a1", { "1": "new" }, { now: t + 60_000, after: 0 });
    const server = { save: { device: "dev-2", seq: 3, savedAt }, device: "dev-1" };
    expect(readPendingAnswers("a1", server)).toEqual({ "1": "new" });
    expect(readPendingAnswers("a1")).toEqual({ "1": "new" });
  });
});

// Speed: the quiz screen lists question types from TYPE_LABEL instead of importing the schemas (and zod).
describe("question type list without the schemas", () => {
  it("TYPE_LABEL has every question type, in the schema's order", async () => {
    const { QUESTION_TYPES } = await import("@/lib/study/schemas");
    const { TYPE_LABEL } = await import("@/components/study/QuestionCard");
    expect(Object.keys(TYPE_LABEL)).toEqual(QUESTION_TYPES);
  });
});
