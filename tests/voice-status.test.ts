import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onVoiceStatus, resetVoiceForTests, speakWithVoice, voiceStatus } from "@/lib/client/voice";

// In Node there is no audio and no speech engine: like a browser with no voices at all.
describe("which voice the tutor uses", () => {
  const sent: unknown[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    resetVoiceForTests();
    sent.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports that no voice can play, and logs that path once without any lesson text", () => {
    const seen: string[] = [];
    const off = onVoiceStatus((s) => seen.push(s.path));
    const h = speakWithVoice("Cells need energy.", { rate: 1, muted: false, onBoundary: () => {}, onStart: () => {}, onEnd: () => {} });
    expect(voiceStatus().path).toBe("none");
    expect(seen).toEqual(["none"]);
    speakWithVoice("Next step.", { rate: 1, muted: false, onBoundary: () => {}, onStart: () => {}, onEnd: () => {} });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toContain("Cells");
    expect(sent[0]).toMatchObject({ path: "none" });
    h.cancel();
    off();
  });

  it("says the voice is off when muted", () => {
    speakWithVoice("Hi.", { rate: 1, muted: true, onBoundary: () => {}, onStart: () => {}, onEnd: () => {} });
    expect(voiceStatus()).toMatchObject({ path: "none", why: "muted" });
  });
});
