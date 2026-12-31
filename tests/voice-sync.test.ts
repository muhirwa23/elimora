// The server voice in the browser, with a fake audio element: the step starts when the audio really plays, its
// real length is passed on, buffering holds drawing and captions, captions follow the audio's own clock, and a
// browser that wants a tap says so instead of failing silently.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareVoiceAhead, resetVoiceForTests, speakWithVoice, wordAtTime, type VoiceOptions } from "@/lib/client/voice";
import { planTimedWords } from "@/lib/client/speech";

class FakeAudio extends EventTarget {
  static last: FakeAudio | null = null;
  static block = false;
  src = "";
  preload = "";
  currentTime = 0;
  duration = NaN;
  paused = true;
  ended = false;
  readyState = 0;
  playbackRate = 1;
  plays = 0;
  constructor() {
    super();
    FakeAudio.last = this;
  }
  /** Like a real element: play() resolves only once the audio really plays (the "playing" event). */
  play() {
    this.plays++;
    if (FakeAudio.block) return Promise.reject(Object.assign(new Error("needs a tap"), { name: "NotAllowedError" }));
    this.paused = false;
    return new Promise<void>((resolve) => this.addEventListener("playing", () => resolve(), { once: true }));
  }
  pause() {
    this.paused = true;
  }
  fire(name: string) {
    this.dispatchEvent(new Event(name));
  }
  /** The audio's real length is known. */
  meta(seconds: number) {
    this.duration = seconds;
    this.readyState = 4;
    this.fire("loadedmetadata");
    this.fire("durationchange");
  }
}

const TEXT = "Every cell needs energy to stay alive. It gets that energy by respiring.";

function opts(extra: Partial<VoiceOptions> = {}) {
  const log: string[] = [];
  const boundaries: number[] = [];
  const durations: number[] = [];
  const o: VoiceOptions = {
    rate: 1,
    muted: false,
    onBoundary: (c) => boundaries.push(c),
    onStart: () => log.push("start"),
    onEnd: () => log.push("end"),
    onPlaying: () => log.push("playing"),
    onWaiting: () => log.push("waiting"),
    onDuration: (ms) => durations.push(ms),
    ...extra,
  };
  return { o, log, boundaries, durations };
}

describe("server voice and the board stay together", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetVoiceForTests();
    FakeAudio.last = null;
    FakeAudio.block = false;
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("Audio", FakeAudio);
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
    const t = opts(extra);
    const h = speakWithVoice(TEXT, t.o);
    await vi.advanceTimersByTimeAsync(0);
    const a = FakeAudio.last!;
    expect(a.src).toBe("blob:voice");
    return { ...t, h, a };
  }

  it("doesn't start the step until the audio really plays", async () => {
    const { a, log } = await begin();
    expect(a.plays).toBe(1);
    await vi.advanceTimersByTimeAsync(3000); // still loading on a slow phone
    expect(log).toEqual([]);
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["start"]);
  });

  it("passes on the audio's real length as soon as it is known", async () => {
    const { a, durations } = await begin();
    a.meta(9.5);
    expect(durations).toEqual([9500]);
    a.fire("playing");
    a.currentTime = 2;
    a.duration = 10;
    a.fire("durationchange"); // the browser corrected its guess mid-way
    expect(durations[1]).toBe(8000);
  });

  it("holds while the audio buffers and goes on when it plays again", async () => {
    const { a, log } = await begin();
    a.meta(5);
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    a.fire("waiting");
    expect(log).toEqual(["start", "waiting"]);
    a.readyState = 4;
    a.fire("stalled"); // a slow download with enough audio left keeps playing
    expect(log).toEqual(["start", "waiting"]);
    a.readyState = 2;
    a.fire("stalled");
    expect(log).toEqual(["start", "waiting", "waiting"]);
    a.fire("playing");
    expect(log).toEqual(["start", "waiting", "waiting", "playing"]);
    a.ended = true;
    a.fire("ended");
    expect(log.at(-1)).toBe("end");
  });

  it("captions follow the audio's own clock, and stop when it stops", async () => {
    const { a, boundaries } = await begin();
    a.meta(6);
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    const plan = planTimedWords(TEXT, 1);
    const scale = 6000 / plan.total;
    const third = plan.words[3]; // "energy"
    a.currentTime = (third.at * scale + 30) / 1000;
    await vi.advanceTimersByTimeAsync(60);
    expect(boundaries.at(-1)).toBe(third.charIndex);
    // Buffering: the audio's clock stands still, so the captions do too, however long it takes.
    a.fire("waiting");
    await vi.advanceTimersByTimeAsync(4000);
    expect(boundaries.at(-1)).toBe(third.charIndex);
    const seventh = plan.words[7];
    a.currentTime = (seventh.at * scale + 10) / 1000;
    a.fire("timeupdate");
    expect(boundaries.at(-1)).toBe(seventh.charIndex);
  });

  it("asks for a tap when the browser blocks the voice, instead of going on silently", async () => {
    FakeAudio.block = true;
    const blocked = vi.fn();
    const { log } = await begin({ onBlocked: blocked });
    expect(blocked).toHaveBeenCalledTimes(1);
    expect(log).toEqual([]);
  });

  it("stops listening to the audio once cancelled", async () => {
    const { a, log, h, boundaries } = await begin();
    a.meta(5);
    a.fire("playing");
    await vi.advanceTimersByTimeAsync(0);
    h.cancel();
    expect(a.paused).toBe(true);
    const n = boundaries.length;
    a.currentTime = 4;
    a.fire("waiting");
    a.fire("timeupdate");
    a.fire("ended");
    await vi.advanceTimersByTimeAsync(200);
    expect(log).toEqual(["start"]);
    expect(boundaries.length).toBe(n);
  });
});

describe("lesson start", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetVoiceForTests();
  });

  it("asks for the first step alone, and the next steps only once it is in", async () => {
    resetVoiceForTests();
    const asked: string[][] = [];
    let answerFirst: (r: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: { body?: string }) => {
        if (url !== "/api/tts/prepare") return Promise.resolve(new Response(new Blob([new Uint8Array(4)])));
        const texts = (JSON.parse(init?.body ?? "{}") as { texts: string[] }).texts;
        asked.push(texts);
        const reply = () => Response.json({ enabled: true, provider: "gemini", urls: texts.map((_, i) => `/api/tts/audio?${i}`), ready: texts.map(() => true) });
        return asked.length === 1 ? new Promise<Response>((r) => (answerFirst = () => r(reply()))) : Promise.resolve(reply());
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    prepareVoiceAhead(["Step one."]); // before Start
    prepareVoiceAhead(["Step one.", "Step two.", "Step three.", "Step four."]); // Start pressed
    await new Promise((r) => setTimeout(r, 10));
    expect(asked).toEqual([["Step one."]]);
    answerFirst(new Response());
    await new Promise((r) => setTimeout(r, 10));
    expect(asked).toEqual([["Step one."], ["Step two.", "Step three.", "Step four."]]);
  });
});

describe("wordAtTime", () => {
  it("finds the last word that has started", () => {
    const words = [{ at: 0 }, { at: 300 }, { at: 700 }];
    expect(wordAtTime(words, -1)).toBe(-1);
    expect(wordAtTime(words, 0)).toBe(0);
    expect(wordAtTime(words, 299)).toBe(0);
    expect(wordAtTime(words, 300)).toBe(1);
    expect(wordAtTime(words, 5000)).toBe(2);
  });
});
