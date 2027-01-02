import { describe, expect, it } from "vitest";
import { continuationEnabled, continueToken, continueTokenValid, CONTINUE_TOKEN_TTL_MS } from "@/lib/continue-run";

describe("continuing background work on a serverless host", () => {
  it("is on for Vercel, off for the Docker set-up unless asked, and can be switched off", () => {
    expect(continuationEnabled({ VERCEL: "1" })).toBe(true);
    expect(continuationEnabled({})).toBe(false);
    expect(continuationEnabled({ ELIMORA_SELF_CONTINUE: "1" })).toBe(true);
    expect(continuationEnabled({ VERCEL: "1", ELIMORA_SELF_CONTINUE: "off" })).toBe(false);
    expect(continuationEnabled({ VERCEL: "1", ELIMORA_INLINE_JOBS: "off" })).toBe(false);
  });
  it("accepts only a fresh token signed with the app's secret", () => {
    const now = 1_800_000_000_000;
    const t = continueToken(now);
    expect(continueTokenValid(t, now + 1000)).toBe(true);
    expect(continueTokenValid(t, now + CONTINUE_TOKEN_TTL_MS + 1)).toBe(false);
    expect(continueTokenValid(t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), now)).toBe(false);
    expect(continueTokenValid(`${now + 10}.${t.split(".")[1]}`, now)).toBe(false);
    expect(continueTokenValid("nonsense", now)).toBe(false);
    expect(continueTokenValid(undefined, now)).toBe(false);
  });
});
