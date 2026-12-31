import { describe, expect, it, vi } from "vitest";
import { askFailureMessage, AskTimeoutError, ASK_TIMEOUT_MS, postQuestion } from "@/components/study/whiteboard/askRequest";
import { dockInsetFor } from "@/components/study/whiteboard/dockRoom";
import { OfflineError } from "@/lib/client/offline";

const ok = () => new Response(JSON.stringify({ steps: [] }), { status: 200 });
const noSleep = async () => {};

/** A fetch that never answers until it is aborted. */
const hangs = vi.fn(
  (_u: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))),
) as unknown as typeof fetch;

describe("asking the tutor a question", () => {
  it("waits longer than the server's 75-second deadline", () => {
    expect(ASK_TIMEOUT_MS).toBeGreaterThan(75_000);
  });

  it("sends a question once when the server answers, even with an error", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    const res = await postQuestion("/ask", { question: "Why?" }, undefined, { fetchImpl: f, sleep: noSleep });
    expect(res.status).toBe(503);
    expect(f).toHaveBeenCalledTimes(1);
    const [, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ question: "Why?" });
  });

  it("sends it once more after a dropped connection, and says so if that fails too", async () => {
    let n = 0;
    const flaky = vi.fn(async () => {
      if (n++ === 0) throw new TypeError("Failed to fetch");
      return ok();
    }) as unknown as typeof fetch;
    expect((await postQuestion("/ask", {}, undefined, { fetchImpl: flaky, sleep: noSleep })).status).toBe(200);
    expect(flaky).toHaveBeenCalledTimes(2);
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const err = await postQuestion("/ask", {}, undefined, { fetchImpl: down, sleep: noSleep }).catch((e) => e);
    expect(err).toBeInstanceOf(OfflineError);
    expect(down).toHaveBeenCalledTimes(2);
    expect(askFailureMessage(err)).toMatch(/didn't reach the tutor.*Check your connection/);
  });

  it("doesn't send it again after a timeout, and says the answer is slow, not the connection", async () => {
    vi.mocked(hangs).mockClear();
    const err = await postQuestion("/ask", {}, undefined, { fetchImpl: hangs, timeoutMs: 20, sleep: noSleep }).catch((e) => e);
    expect(err).toBeInstanceOf(AskTimeoutError);
    expect(hangs).toHaveBeenCalledTimes(1);
    const msg = askFailureMessage(err);
    expect(msg).toMatch(/taking longer than usual/);
    expect(msg).not.toMatch(/connection/);
  });

  it("stops at once when the lesson cancels the question", async () => {
    const ctrl = new AbortController();
    const p = postQuestion("/ask", {}, ctrl.signal, { fetchImpl: hangs, sleep: noSleep });
    ctrl.abort();
    await expect(p).rejects.toThrow();
    expect(await p.catch((e) => e instanceof AskTimeoutError)).toBe(false);
  });

  it("keeps the server's message for other failures", () => {
    expect(askFailureMessage(new Error("The AI model is busy"))).toBe("Sorry, I couldn't answer that just now (The AI model is busy). Try again or carry on.");
  });
});

describe("room kept under the board for the dock", () => {
  it("takes the dock's height under the board, none beside it, and not a side height after the phone turns upright", () => {
    expect(dockInsetFor({ h: 120, side: false }, false)).toBe(120);
    expect(dockInsetFor({ h: 380, side: true }, true)).toBe(0);
    // Just turned upright: the last measure is the side dock's.
    expect(dockInsetFor({ h: 380, side: true }, false)).toBe(0);
    expect(dockInsetFor({ h: 120, side: false }, true)).toBe(0);
  });
});
