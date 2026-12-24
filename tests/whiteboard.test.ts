import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { estimateSpeechMs, planTimedWords, scoreVoice, speak, splitForSpeech } from "../src/lib/client/speech";
import { buildBeats, LessonEngine, planBeat, recentBoardText, resolveMarkTarget, sectionStarts, splitWords, wordAt, type Narrator, type WhiteboardContent } from "../src/components/study/whiteboard/lesson";
import { layers, layoutDiagram, wrapLabel } from "../src/components/study/whiteboard/diagram";

describe("splitForSpeech", () => {
  it("keeps offsets into the original text", () => {
    const text = "Cells are small.  They make energy! Do plants have them?  Yes.";
    const chunks = splitForSpeech(text);
    expect(chunks.map((c) => c.text)).toEqual(["Cells are small.", "They make energy!", "Do plants have them?", "Yes."]);
    for (const c of chunks) expect(text.slice(c.start, c.start + c.text.length)).toBe(c.text);
  });

  it("does not split decimals or web addresses", () => {
    const chunks = splitForSpeech("Pi is about 3.14 and the site is www.reb.rw today. Next.");
    expect(chunks[0].text).toBe("Pi is about 3.14 and the site is www.reb.rw today.");
    expect(chunks).toHaveLength(2);
  });

  it("breaks very long sentences into short pieces", () => {
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ") + ", and then some more words to finish the thought.";
    const chunks = splitForSpeech(long, 120);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(120);
      expect(long.slice(c.start, c.start + c.text.length)).toBe(c.text);
    }
    expect(chunks.map((c) => c.text).join(" ").replace(/\s+/g, " ")).toBe(long);
  });

  it("handles empty text", () => {
    expect(splitForSpeech("   ")).toEqual([]);
  });
});

describe("timing", () => {
  it("reads about 170 words a minute and scales with rate", () => {
    const text = Array.from({ length: 170 }, () => "teacher").join(" ");
    const t1 = estimateSpeechMs(text, 1);
    expect(t1).toBeGreaterThan(50_000);
    expect(t1).toBeLessThan(70_000);
    expect(estimateSpeechMs(text, 1.5)).toBeLessThan(t1 * 0.7);
  });

  it("gives every word a start time in order", () => {
    const text = "One, two. Three four";
    const { words, total } = planTimedWords(text, 1);
    expect(words.map((w) => w.charIndex)).toEqual([0, 5, 10, 16]);
    for (let i = 1; i < words.length; i++) expect(words[i].at).toBeGreaterThan(words[i - 1].at);
    expect(total).toBeGreaterThan(words[words.length - 1].at);
  });
});

describe("scoreVoice", () => {
  const v = (name: string, lang = "en-US") => ({ name, lang, localService: true, default: false });
  it("prefers natural voices and skips novelty ones and other languages", () => {
    expect(scoreVoice(v("Microsoft Aria Online (Natural) - English (United States)"))).toBeGreaterThan(scoreVoice(v("Microsoft David - English (United States)")));
    expect(scoreVoice(v("Google UK English Female", "en-GB"))).toBeGreaterThan(scoreVoice(v("eSpeak English")));
    expect(scoreVoice(v("Zarvox"))).toBeLessThan(scoreVoice(v("Samantha")));
    expect(scoreVoice(v("Thomas", "fr-FR"))).toBeLessThan(-50);
  });
});

describe("speak() without a speech engine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("falls back to a timer that fires every word and the end", () => {
    const seen: number[] = [];
    const onEnd = vi.fn();
    const onStart = vi.fn();
    const text = "Plants make food. They use light.";
    speak(text, { onBoundary: (c) => seen.push(c), onEnd, onStart });
    vi.advanceTimersByTime(estimateSpeechMs(text) + 2000);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0, 7, 12, 18, 23, 27]);
  });

  it("can be paused and resumed", () => {
    const onEnd = vi.fn();
    const h = speak("one two three four five six", { onEnd });
    vi.advanceTimersByTime(500);
    h.pause();
    vi.advanceTimersByTime(60_000);
    expect(onEnd).not.toHaveBeenCalled();
    h.resume();
    vi.advanceTimersByTime(10_000);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("cancel stops without onEnd", () => {
    const onEnd = vi.fn();
    const h = speak("one two three", { onEnd });
    h.cancel();
    vi.advanceTimersByTime(10_000);
    expect(onEnd).not.toHaveBeenCalled();
  });
});

const lesson: WhiteboardContent = {
  title: "Photosynthesis",
  sections: [
    {
      title: "Why it matters",
      steps: [
        { say: "Let's start.", board: [{ id: "e1", type: "heading", text: "Photosynthesis" }], mark: null, pages: [1] },
        { say: "Plants make food from light.", board: [{ id: "e2", type: "text", text: "Plants make food" }], mark: { target: "e1", style: "underline" }, pages: [2] },
      ],
    },
    {
      title: "The equation",
      steps: [
        { say: "Here is the equation.", board: [{ id: "e3", type: "math", latex: "6CO_2 + 6H_2O \\to C_6H_{12}O_6 + 6O_2" }, { id: "e3", type: "list", items: ["light", "water"] }], mark: null, pages: [3] },
      ],
    },
  ],
};

describe("lesson helpers", () => {
  it("builds beats with unique element keys", () => {
    const beats = buildBeats(lesson);
    expect(beats).toHaveLength(3);
    const keys = beats.flatMap((b) => b.board.map((e) => e.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(sectionStarts(beats, 2)).toEqual([0, 2]);
  });

  it("finds the element a mark points at", () => {
    const beats = buildBeats(lesson);
    expect(resolveMarkTarget(beats, 1, "e1")).toBe("s0-0/e1");
    expect(resolveMarkTarget(beats, 1, "nope")).toBeNull();
    expect(resolveMarkTarget(beats, 0, "e2")).toBeNull(); // not written yet
  });

  it("writes elements one after another, within the narration", () => {
    const beats = buildBeats(lesson);
    const b = beats[2];
    const narration = 4000;
    const plan = planBeat(b, narration);
    expect(plan.elements).toHaveLength(2);
    expect(plan.elements[1].delay).toBeGreaterThanOrEqual(plan.elements[0].delay + plan.elements[0].duration);
    expect(plan.total).toBeLessThanOrEqual(narration * 1.1);
    const withMark = planBeat(beats[1], 3000);
    expect(withMark.mark!.delay).toBeGreaterThan(withMark.elements[0].delay + withMark.elements[0].duration);
    expect(planBeat(b, narration, 1, true).total).toBe(0);
  });

  it("collects recent board text for questions", () => {
    const beats = buildBeats(lesson);
    const text = recentBoardText(beats, 2);
    expect(text).toContain("Photosynthesis");
    expect(text).toContain("- light");
    expect(text).toContain("6CO_2");
  });

  it("finds the word being spoken", () => {
    const words = splitWords("Plants make food");
    expect(wordAt(words, 0)).toBe(0);
    expect(wordAt(words, 8)).toBe(1);
    expect(wordAt(words, 99)).toBe(2);
  });
});

describe("diagram layout", () => {
  it("layers a chain and survives cycles", () => {
    const l = layers({ nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }] });
    expect(l.get("a")).toBe(0);
    expect(l.get("b")).toBe(1);
    expect(l.get("c")).toBe(2);
  });

  it("places boxes without overlaps, in both directions", () => {
    const input = {
      nodes: ["Sunlight", "Chlorophyll in leaves", "Glucose", "Oxygen", "Water from roots"].map((label, i) => ({ id: `n${i}`, label })),
      edges: [
        { from: "n0", to: "n1" },
        { from: "n4", to: "n1" },
        { from: "n1", to: "n2", label: "makes" },
        { from: "n1", to: "n3" },
      ],
    };
    for (const narrow of [false, true]) {
      const lay = layoutDiagram(input, { narrow });
      expect(lay.nodes).toHaveLength(5);
      expect(lay.edges).toHaveLength(4);
      for (const a of lay.nodes)
        for (const b of lay.nodes) {
          if (a === b) continue;
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
          expect(apart).toBe(true);
        }
      for (const n of lay.nodes) {
        expect(n.x).toBeGreaterThanOrEqual(0);
        expect(n.x + n.w).toBeLessThanOrEqual(lay.width);
        expect(n.y + n.h).toBeLessThanOrEqual(lay.height);
      }
    }
  });

  it("wraps labels", () => {
    expect(wrapLabel("The light dependent reactions", 12)).toEqual(["The light", "dependent", "reactions"]);
    expect(wrapLabel("a b c d e f g h", 1, 3)).toHaveLength(3);
  });
});

/* ---------------- engine flow ---------------- */

function fakeNarrator() {
  const calls: { text: string; end: () => void; boundary: (c: number) => void; cancelled: boolean; muted: boolean }[] = [];
  const narrator: Narrator = {
    speak(text, o) {
      const call = { text, end: o.onEnd, boundary: o.onBoundary, cancelled: false, muted: o.muted };
      calls.push(call);
      o.onStart();
      return { cancel: () => (call.cancelled = true) };
    },
    estimate: (text) => text.split(" ").length * 300,
  };
  return { narrator, calls, last: () => calls[calls.length - 1] };
}

describe("LessonEngine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("plays steps in order and finishes", () => {
    const n = fakeNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    expect(e.getState().status).toBe("intro");
    e.start();
    expect(e.getState()).toMatchObject({ status: "playing", idx: 0, animIdx: 0, speaking: true });
    expect(n.last().text).toBe("Let's start.");
    n.last().end();
    expect(e.getState().idx).toBe(0); // short pause first
    vi.advanceTimersByTime(5000);
    expect(e.getState().idx).toBe(1);
    expect(n.last().text).toBe("Plants make food from light.");
    n.last().end();
    vi.advanceTimersByTime(5000);
    n.last().end();
    vi.advanceTimersByTime(5000);
    expect(e.getState().status).toBe("done");
  });

  it("pauses and resumes from the word it reached", () => {
    const n = fakeNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    e.next();
    n.last().boundary(7); // "make"
    e.pause();
    expect(n.last().cancelled).toBe(true);
    expect(e.getState().status).toBe("paused");
    e.play();
    expect(n.last().text).toBe("make food from light.");
    n.last().boundary(5);
    expect(e.getState().charIndex).toBe(12);
  });

  it("moves without writing animations while paused", () => {
    const n = fakeNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    e.pause();
    const count = n.calls.length;
    e.next();
    expect(e.getState()).toMatchObject({ idx: 1, animIdx: -1, status: "paused" });
    expect(n.calls.length).toBe(count);
    e.play();
    expect(n.last().text).toBe("Plants make food from light.");
  });

  it("restarts narration silently when sound is turned off", () => {
    const n = fakeNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    e.setSound(false);
    expect(n.last().muted).toBe(true);
  });

  it("answers a question in the middle of the lesson, then carries on", async () => {
    const n = fakeNarrator();
    const ask = vi.fn(async () => ({ steps: [{ say: "Chlorophyll is green.", board: [{ id: "q1", type: "text" as const, text: "Chlorophyll = green" }], mark: null, pages: [4] }] }));
    const e = new LessonEngine(lesson, { narrator: n.narrator, ask });
    e.start();
    e.next(); // idx 1
    const p = e.ask("Why are leaves green?");
    expect(e.getState().status).toBe("asking");
    expect(e.getState().beats[2]).toMatchObject({ kind: "question" });
    expect(e.getState().idx).toBe(2);
    await p;
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ question: "Why are leaves green?", sectionTitle: "Why it matters" }), expect.anything());
    const s = e.getState();
    expect(s.status).toBe("playing");
    expect(s.idx).toBe(3);
    expect(s.beats[3].kind).toBe("answer");
    expect(n.last().text).toBe("Chlorophyll is green.");
    n.last().end();
    vi.advanceTimersByTime(5000);
    expect(e.getState().beats[e.getState().idx].key).toBe("s1-0"); // back to the lesson
  });

  it("takes the question off the board when asking fails", async () => {
    const n = fakeNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator, ask: async () => Promise.reject(new Error("offline")) });
    e.start();
    await expect(e.ask("What is light?")).rejects.toThrow("offline");
    const s = e.getState();
    expect(s.beats).toHaveLength(3);
    expect(s.status).toBe("paused");
    expect(s.idx).toBe(0);
  });

  it("can cancel a question", () => {
    const n = fakeNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator, ask: () => new Promise(() => {}) });
    e.start();
    void e.ask("Hmm?");
    e.cancelAsk();
    expect(e.getState()).toMatchObject({ status: "paused", idx: 0 });
    expect(e.getState().beats).toHaveLength(3);
  });
});
