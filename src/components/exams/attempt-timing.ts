// Small timing rules for the test page, kept pure so they can be tested without a browser.

/**
 * How far the phone's clock is from the server's, in ms (add it to Date.now() to get server time). Measured against
 * the moment the response arrived, not when the page drew it, so a cached response can't shift the timer.
 */
export function clockOffset(serverNow: string | undefined | null, receivedAt: number): number {
  if (!serverNow) return 0;
  const t = new Date(serverNow).getTime();
  return Number.isFinite(t) ? t - receivedAt : 0;
}

/** True when the response was fetched after the page opened, so its answers and clock are current. */
export function isFreshFetch(receivedAt: number | undefined, mountedAt: number): boolean {
  return typeof receivedAt === "number" && receivedAt >= mountedAt;
}

/** Waits before the next automatic hand-in after `failures` failed tries: 5, 10, 20, then every 30 seconds. */
export const HAND_IN_BACKOFF_MS = [5_000, 10_000, 20_000, 30_000] as const;
export function handInRetryDelay(failures: number): number {
  if (failures <= 0) return 0;
  return HAND_IN_BACKOFF_MS[Math.min(failures, HAND_IN_BACKOFF_MS.length) - 1];
}

/** Tracks failed automatic hand-ins: ready() says whether the next try may go now, failed() starts the next wait. */
export function createHandInBackoff(clock: () => number = Date.now) {
  let failures = 0;
  let nextAt = 0;
  return {
    ready: () => clock() >= nextAt,
    failed: () => {
      failures += 1;
      nextAt = clock() + handInRetryDelay(failures);
    },
    get failures() {
      return failures;
    },
  };
}

export const AUTO_HAND_IN_RETRY_MESSAGE =
  "Time is up. We couldn't hand in your test yet, so we'll keep trying. Your saved answers are safe. You can also press Hand in.";
