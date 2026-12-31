// The server voice never holds the lesson: audio that never starts playing hands the step to the device voice, and
// a pause the phone makes itself (audio focus lost, headphones out) stops the step for a tap instead of leaving the
// lesson "playing" with no sound.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { START_PLAYING_MS, resetVoiceForTests, speakWithVoice, voiceStatus, type VoiceOptions } from "@/lib/client/voice";

class FakeAudio extends EventTarget {
  static last: FakeAudio | null = null;
  src = "";
  preload = "";
  currentTime = 0;
  duration = NaN;
  paused = true;
  ended = false;
  readyState = 0;
  playbackRate = 1;
  plays = 0;
  pauses = 0;
  constructor() {
    super();
    FakeAudio.last = this;
  }
  /** Resolves only once the audio really plays: a phone that never plays leaves it waiting. */
  play() {
    this.plays++;
    this.paused = false;
    return new Promise<void>((resolve) => this.addEventListener("playing", () => resolve(), { once: true }));
  }
  pause() {
    this.pauses++;
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  fire(name: string) {
    this.dispatchEvent(new Event(name));
  }
}

const TEXT = "Every cell needs energy to stay alive.";

describe("server voice that never starts, or is paused by the phone", () => {
  let hidden = false;
  beforeEach(() => {
    vi.useFakeTimers();
    resetVoiceForTests();
    hidden = false;
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("document", { get visibilityState() { return hidden ? "hidden" : "visible"; } });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:voice");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/tts/prepare") return Response.json({ enabled: true, provider: "gemini", urls: ["/api/tts/audio?t=1"], ready: [true] });
        if (url.startsWith("/api/tts/audio")) return new Response(new Blob([new Uint8Array(16)]), { headers: { "content-type": "audio/mpeg" } });
        return new Response(null, { status: 204 });
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function begin(extra: Partial<VoiceOptions> = {}) {
    const log: string[] = [];
    const o: VoiceOptions = { rate: 1, muted: false, onBoundary: () => undefined, onStart: () => log.push("start"), onEnd: () => log.push("end"), ...extra };
    const h = speakWithVoice(TEXT, o);
    await vi.advanceTimersByTimeAsync(0);
    const a = FakeAudio.last!;
    expect(a.src).toBe("blob:voice");
    expect(a.plays).toBe(1);
    return { log, h, a };
  }

  it("hands the step to the device voice when play() never answers", async () => {
    const { a, log } = await begin();
    await vi.advanceTimersByTimeAsync(START_PLAYING_MS - 100);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    // The audio is stopped, and the device voice (captions only in tests) speaks the step and ends it.
    expect(a.paused).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log[0]).toBe("start");
    expect(log.at(-1)).toBe("end");
    expect(voiceStatus().path).not.toBe("server");
    // The audio playing after all, this late, is ignored: the step isn't started twice.
    const n = log.length;
    a.fire("playing");
    a.fire("ended");
    await vi.advanceTimersByTimeAsync(100);
    expect(log.length).toBe(n);
  });

  it("hands over when the audio stalls before its first sound, without an error", async () => {
    const { a, log } = await begin();
    a.fire("stalled");
    a.fire("waiting");
    await vi.advanceTimersByTimeAsync(START_PLAYING_MS + 50);
    expect(a.paused).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log).toContain("start");
    expect(log.at(-1)).toBe("end");
  });

  it("doesn't hand over audio that started in time", async () => {
    const { a, log } = await begin();
    await vi.advanceTimersByTimeAsync(3000);
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(START_PLAYING_MS + 1000);
    expect(log).toEqual(["start"]);
    expect(a.paused).toBe(false);
    expect(voiceStatus().path).toBe("server");
  });

  it("stops for a tap when the phone pauses the audio while the page is on screen", async () => {
    const paused = vi.fn();
    const blocked = vi.fn();
    const { a, log } = await begin({ onPaused: paused, onBlocked: blocked });
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    a.currentTime = 1.2;
    a.duration = 4;
    a.pause(); // Android: another app took the sound
    expect(paused).toHaveBeenCalledTimes(1);
    expect(blocked).not.toHaveBeenCalled();
    // Nothing more comes from that audio.
    a.fire("ended");
    expect(log).toEqual(["start"]);
  });

  it("tells onBlocked when there is no onPaused", async () => {
    const blocked = vi.fn();
    const { a } = await begin({ onBlocked: blocked });
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    a.pause();
    expect(blocked).toHaveBeenCalledTimes(1);
  });

  it("ignores the pause that comes with the end, its own cancel, and a hidden page", async () => {
    const paused = vi.fn();
    const first = await begin({ onPaused: paused });
    first.a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    first.a.ended = true; // the browser pauses at the end, just before "ended"
    first.a.pause();
    first.a.fire("ended");
    expect(first.log).toEqual(["start", "end"]);

    resetVoiceForTests(); // a fresh audio element for each step below
    const second = await begin({ onPaused: paused });
    second.a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    second.h.cancel();

    resetVoiceForTests();
    const third = await begin({ onPaused: paused });
    third.a.ended = false;
    third.a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    hidden = true; // the lesson pauses itself when the page is hidden
    third.a.pause();
    expect(paused).not.toHaveBeenCalled();
  });
});
