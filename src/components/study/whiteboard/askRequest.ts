// Sending a question to the tutor. The server may take up to about 75 seconds to answer (a slow AI model), so the
// wait here is longer than that, and a question is sent again only when the connection dropped before any answer
// came: asking twice costs a second AI answer, and a slow answer is not a lost one.
import { isNetworkError, isOnline, OfflineError } from "@/lib/client/offline";

/** Longer than the server's own deadline for an answer (75 s), so a slow answer still arrives. */
export const ASK_TIMEOUT_MS = 90_000;
const RETRY_AFTER_MS = 800;

/** The tutor didn't answer in ASK_TIMEOUT_MS: the connection may be fine, the answer is just slow. */
export class AskTimeoutError extends Error {
  constructor() {
    super("The tutor is taking longer than usual to answer.");
    this.name = "AskTimeoutError";
  }
}

export interface AskRequestOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * POSTs to `url` and returns the server's response (ok or not). Tried once more only when fetch fails before the
 * server answers (a dropped connection), never after a timeout or any answer from the server.
 */
export async function postQuestion(url: string, body: unknown, signal?: AbortSignal, opts: AskRequestOptions = {}): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? ASK_TIMEOUT_MS;
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    if (!isOnline()) throw new OfflineError();
    const ctrl = new AbortController();
    const onOuter = () => ctrl.abort(signal?.reason);
    if (signal?.aborted) ctrl.abort(signal.reason);
    signal?.addEventListener("abort", onOuter, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);
    try {
      return await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "same-origin",
        signal: ctrl.signal,
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (timedOut) throw new AskTimeoutError();
      if (attempt >= 1 || !isNetworkError(e)) {
        throw isNetworkError(e) ? new OfflineError(isOnline() ? "We couldn't reach Algojua. Check your connection." : "You're offline.") : e;
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onOuter);
    }
    await sleep(RETRY_AFTER_MS);
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
}

/** The words for a question that failed: still in the box, and why in plain words. */
export function askFailureMessage(e: unknown): string {
  if (e instanceof AskTimeoutError) return "The tutor is taking longer than usual to answer. Your question is still in the box. Ask again in a moment, or carry on.";
  if (isNetworkError(e)) return "Your question didn't reach the tutor. It's still in the box. Check your connection and ask again.";
  const why = e instanceof Error && e.message ? ` (${e.message})` : "";
  return `Sorry, I couldn't answer that just now${why}. Try again or carry on.`;
}
