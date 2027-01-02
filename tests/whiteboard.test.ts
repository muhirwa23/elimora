import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLUR_MS, HeightHold } from "../src/components/study/whiteboard/steadyHeight";
import { estimateSpeechMs, planTimedWords, scoreVoice, speak, splitForSpeech } from "../src/lib/client/speech";
import { buildBeats, LessonEngine, visibleCheckKeys, planBeat, restOfSpeech, recentBoardText, resolveMarkTarget, sectionStarts, splitWords, wordAt, type Narrator, type WhiteboardContent } from "../src/components/study/whiteboard/lesson";
import { layers, layoutDiagram, MIN_DIAGRAM_SCALE, wrapLabel } from "../src/components/study/whiteboard/diagram";
import { mathFit, MIN_MATH_SCALE } from "../src/components/study/whiteboard/fit";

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
    // The tutor checks the answer landed and waits.
    expect(n.last().text).toBe("Does that make sense?");
    n.last().end();
    expect(e.getState()).toMatchObject({ status: "waiting", waiting: { kind: "confirm", question: "Why are leaves green?" } });
    vi.advanceTimersByTime(20000);
    expect(e.getState().status).toBe("waiting"); // waits as long as it takes
    e.continueLesson();
    // It picks up the sentence the question interrupted, then carries on with the lesson.
    expect(n.last().text).toBe("So, back to where we were. Plants make food from light.");
    n.last().end();
    vi.advanceTimersByTime(5000);
    expect(e.getState().beats[e.getState().idx].key).toBe("s1-0");
  });

  it("resumes from the sentence it was saying when interrupted", async () => {
    const n = fakeNarrator();
    const long: WhiteboardContent = { title: "T", sections: [{ title: "A", steps: [{ say: "First idea here. Second idea now. Third idea last.", board: [], mark: null, pages: [] }, { say: "Next step.", board: [], mark: null, pages: [] }] }] };
    const e = new LessonEngine(long, { narrator: n.narrator, ask: async () => ({ steps: [{ say: "Answer.", board: [], mark: null, pages: [] }] }) });
    e.start();
    n.last().boundary(24); // inside "Second idea now."
    await e.ask("Why?");
    n.last().end(); // answer
    vi.advanceTimersByTime(5000);
    n.last().end(); // does that make sense
    e.continueLesson();
    expect(n.last().text).toBe("So, back to where we were. Second idea now. Third idea last.");
  });

  it("explains again more simply when asked", async () => {
    const n = fakeNarrator();
    const ask = vi.fn(async () => ({ steps: [{ say: "Answer.", board: [], mark: null, pages: [] }] }));
    const e = new LessonEngine(lesson, { narrator: n.narrator, ask });
    e.start();
    await e.ask("What is light?");
    n.last().end();
    vi.advanceTimersByTime(5000);
    n.last().end();
    await e.explainSimpler();
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ question: "Please explain that again more simply: What is light?" }), expect.anything());
    const notes = e.getState().beats.filter((b) => b.kind === "question").map((b) => b.board[0].text);
    expect(notes).toEqual(["What is light?", "Can you explain that more simply?"]);
    n.last().end();
    vi.advanceTimersByTime(5000);
    n.last().end();
    e.continueLesson();
    expect(n.last().text).toBe("So, back to where we were. Let's start."); // still remembers the original place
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

  it("waits for the answer to a check question, then gives feedback and carries on", () => {
    const n = fakeNarrator();
    const quiz: WhiteboardContent = {
      title: "T",
      sections: [{ title: "A", steps: [
        { say: "Which gas do plants take in?", board: [], mark: null, pages: [], check: { prompt: "Which gas?", options: ["Oxygen", "Carbon dioxide"], answer: 1, explain: "They use it to make glucose." } },
        { say: "Good. Next.", board: [], mark: null, pages: [] },
      ] }],
    };
    const e = new LessonEngine(quiz, { narrator: n.narrator });
    e.start();
    n.last().end();
    expect(e.getState()).toMatchObject({ status: "waiting", waiting: { kind: "check", key: "s0-0" } });
    vi.advanceTimersByTime(30000);
    expect(e.getState().idx).toBe(0);
    e.answerCheck(0);
    expect(e.getState().answers).toEqual({ "s0-0": 0 });
    expect(n.last().text).toBe('Not quite. The answer is "Carbon dioxide". They use it to make glucose.');
    expect(e.getState().beats[e.getState().idx].kind).toBe("feedback");
    n.last().end();
    vi.advanceTimersByTime(5000);
    expect(n.last().text).toBe("Good. Next.");
  });

  it("says so when the check answer is right, and comes back to the check after a question", async () => {
    const n = fakeNarrator();
    const quiz: WhiteboardContent = { title: "T", sections: [{ title: "A", steps: [{ say: "Quick question.", board: [], mark: null, pages: [], check: { prompt: "2+2?", options: ["3", "4"], answer: 1, explain: "" } }] }] };
    const e = new LessonEngine(quiz, { narrator: n.narrator, ask: async () => ({ steps: [{ say: "Count on your fingers.", board: [], mark: null, pages: [] }] }) });
    e.start();
    n.last().end();
    expect(e.getState().status).toBe("waiting");
    await e.ask("I don't get it");
    n.last().end();
    vi.advanceTimersByTime(5000);
    n.last().end();
    e.continueLesson();
    expect(n.last().text).toBe("Now, back to my question.");
    n.last().end();
    const st = e.getState();
    expect(st.status).toBe("waiting");
    expect(st.beats[st.idx].check?.prompt).toBe("2+2?");
    e.answerCheck(1);
    expect(n.last().text).toBe("That's right!");
  });

  it("after a question asked while the tutor was saying a quick question, says the rest again and keeps that question answerable", async () => {
    const n = fakeNarrator();
    const quiz: WhiteboardContent = {
      title: "T",
      sections: [{ title: "A", steps: [
        { say: "Plants need light. Which gas do they take in?", board: [], mark: null, pages: [], check: { prompt: "Which gas?", options: ["Oxygen", "Carbon dioxide"], answer: 1, explain: "" } },
        { say: "Next.", board: [], mark: null, pages: [] },
      ] }],
    };
    const e = new LessonEngine(quiz, { narrator: n.narrator, ask: async () => ({ steps: [{ say: "Light gives energy.", board: [], mark: null, pages: [] }] }) });
    e.start();
    n.last().boundary(25); // inside "Which gas do they take in?"
    e.pause(); // raising a hand pauses first
    await e.ask("Why light?");
    n.last().end();
    vi.advanceTimersByTime(5000);
    n.last().end();
    e.continueLesson();
    expect(n.last().text).toBe("So, back to where we were. Which gas do they take in?");
    n.last().end();
    vi.advanceTimersByTime(5000);
    const st = e.getState();
    expect(st).toMatchObject({ status: "waiting", waiting: { kind: "check" } });
    const copy = st.beats[st.idx];
    expect(copy.check?.prompt).toBe("Which gas?");
    expect(copy.checkOf).toBe("s0-0"); // the card that first asked it stays live too
    e.answerCheck(1);
    expect(e.getState().answers).toMatchObject({ "s0-0": 1, [copy.key]: 1 });
    expect(n.last().text).toBe("That's right!");
  });

  it("shows a quick question only once on the board, even when asked again twice", async () => {
    const n = fakeNarrator();
    const quiz: WhiteboardContent = { title: "T", sections: [{ title: "A", steps: [{ say: "Quick question.", board: [], mark: null, pages: [], check: { prompt: "2+2?", options: ["3", "4"], answer: 1, explain: "" } }] }] };
    const e = new LessonEngine(quiz, { narrator: n.narrator, ask: async () => ({ steps: [{ say: "Count.", board: [], mark: null, pages: [] }] }) });
    const shown = () => {
      const st = e.getState();
      const keys = visibleCheckKeys(st.beats.slice(0, st.idx + 1));
      return st.beats.slice(0, st.idx + 1).filter((b) => b.check && keys.has(b.key)).map((b) => b.check!.prompt);
    };
    e.start();
    n.last().end();
    expect(shown()).toEqual(["2+2?"]);
    for (let round = 0; round < 2; round++) {
      await e.ask("I don't get it");
      expect(shown()).toEqual(["2+2?"]); // while the tutor answers
      n.last().end();
      vi.advanceTimersByTime(5000);
      n.last().end();
      e.continueLesson();
      n.last().end();
      expect(e.getState().status).toBe("waiting");
      expect(shown()).toEqual(["2+2?"]); // asked again: still one card, now at the bottom
    }
    const st = e.getState();
    expect(visibleCheckKeys(st.beats).has(st.beats[st.idx].key)).toBe(true);
    e.answerCheck(1);
    expect(Object.values(e.getState().answers).every((v) => v === 1)).toBe(true);
  });

  it("skips a check question with next", () => {
    const n = fakeNarrator();
    const quiz: WhiteboardContent = { title: "T", sections: [{ title: "A", steps: [{ say: "Q.", board: [], mark: null, pages: [], check: { prompt: "?", options: ["a", "b"], answer: 0, explain: "" } }, { say: "After.", board: [], mark: null, pages: [] }] }] };
    const e = new LessonEngine(quiz, { narrator: n.narrator });
    e.start();
    n.last().end();
    e.next();
    expect(e.getState()).toMatchObject({ status: "playing", idx: 1, waiting: null });
  });
});

describe("labs in the lesson", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const labLesson = (): WhiteboardContent => ({
    title: "T",
    sections: [{ title: "Lines", steps: [
      { say: "Try it on the graph.", board: [], mark: null, pages: [], lab: { kind: "graph", title: "Line", functions: [{ expr: "2*x+1" }], params: [], xRange: [-5, 5], points: [], readings: [], editable: true, task: { prompt: "y at 3?", answer: 7, tolerance: 0.01, explain: "2 times 3 plus 1." } } },
      { say: "Next part.", board: [], mark: null, pages: [] },
    ] }],
  });

  it("waits on a lab, says the answer, tells the page, and carries on", () => {
    const n = fakeNarrator();
    const told: unknown[] = [];
    const e = new LessonEngine(labLesson(), { narrator: n.narrator, onLabResult: (r) => told.push(r) });
    e.start();
    n.last().end();
    expect(e.getState()).toMatchObject({ status: "waiting", waiting: { kind: "lab", key: "s0-0" } });
    vi.advanceTimersByTime(60000);
    expect(e.getState().idx).toBe(0);
    e.finishLab({ status: "wrong", value: "8" });
    expect(n.last().text).toBe("Not quite. The answer is 7. 2 times 3 plus 1.");
    expect(e.getState().labs["s0-0"]).toMatchObject({ status: "wrong" });
    expect(told).toEqual([{ step: "s0-0", outcome: { status: "wrong", value: "8" } }]);
    n.last().end();
    vi.advanceTimersByTime(5000);
    expect(n.last().text).toBe("Next part.");
  });

  it("on a phone, goes on past a lab without waiting and tells the page nothing (Dec 31: labs open on bigger screens only)", () => {
    const n = fakeNarrator();
    const told: unknown[] = [];
    const e = new LessonEngine(labLesson(), { narrator: n.narrator, onLabResult: (r) => told.push(r) });
    e.setLabsHere(false);
    e.start();
    n.last().end();
    expect(e.getState().status).not.toBe("waiting");
    expect(e.getState().labs["s0-0"]).toEqual({ status: "skipped", onPhone: true });
    vi.advanceTimersByTime(5000);
    expect(n.last().text).toBe("Next part.");
    expect(told).toEqual([]);
  });

  it("moves on if labs are turned off while the tutor waits on one", () => {
    const n = fakeNarrator();
    const told: unknown[] = [];
    const e = new LessonEngine(labLesson(), { narrator: n.narrator, onLabResult: (r) => told.push(r) });
    e.start();
    n.last().end();
    expect(e.getState()).toMatchObject({ status: "waiting", waiting: { kind: "lab" } });
    e.setLabsHere(false);
    expect(e.getState()).toMatchObject({ status: "playing", waiting: null });
    expect(e.getState().labs["s0-0"]).toEqual({ status: "skipped", onPhone: true });
    expect(n.last().text).toBe("Next part.");
    expect(told).toEqual([]);
  });

  it("moves on quietly when the student skips the lab", () => {
    const n = fakeNarrator();
    const e = new LessonEngine(labLesson(), { narrator: n.narrator });
    e.start();
    n.last().end();
    e.finishLab({ status: "skipped" });
    expect(n.last().text).toBe("Next part.");
  });

  it("goes back to the lab after a question asked while it waited", async () => {
    const n = fakeNarrator();
    const e = new LessonEngine(labLesson(), {
      narrator: n.narrator,
      ask: async () => ({ steps: [{ say: "Slope is how steep it is.", board: [], mark: null, pages: [], check: null }] }),
    });
    e.start();
    n.last().end();
    await e.ask("What is slope?");
    n.last().end(); // the answer
    vi.advanceTimersByTime(5000);
    n.last().end(); // "Does that make sense?"
    expect(e.getState().waiting?.kind).toBe("confirm");
    e.continueLesson();
    expect(n.last().text).toBe("Now, back to the lab.");
    n.last().end();
    expect(e.getState()).toMatchObject({ status: "waiting", waiting: { kind: "lab" } });
    const w = e.getState().waiting!;
    expect(e.getState().beats.find((b) => b.key === w.key)?.labOf).toBe("s0-0");
    e.finishLab({ status: "right", value: "7" });
    expect(e.getState().labs["s0-0"]).toMatchObject({ status: "right" });
    expect(n.last().text).toBe("That's right: 7. 2 times 3 plus 1.");
  });
});

describe("3D models on the board", () => {
  it("keeps library models and turns unknown ones into a note", () => {
    const beats = buildBeats({ title: "T", sections: [{ title: "A", steps: [{ say: "", board: [{ id: "m1", type: "model3d", model: "atom:O" }, { id: "m2", type: "model3d", model: "dragon", text: "A dragon" }], mark: null, pages: [] }] }] });
    expect(beats[0].board[0]).toMatchObject({ type: "model3d", model: "atom:O" });
    expect(beats[0].board[1]).toMatchObject({ type: "note", text: "A dragon" });
  });
});

describe("restOfSpeech", () => {
  it("returns the sentence being spoken and what follows", () => {
    const say = "One. Two three. Four.";
    expect(restOfSpeech(say, 0)).toBe(say);
    expect(restOfSpeech(say, 7)).toBe("Two three. Four.");
    expect(restOfSpeech(say, say.length)).toBe("");
  });
});

describe("fixes from the live canvas test", () => {
  const check = { prompt: "Which cells have the most mitochondria?", options: ["Muscle cells", "Fat cells", "Skin cells"], answer: 0, explain: "they use the most energy", whyNot: ["", "fat cells mostly store energy", ""] };

  it("a wrong answer hears why it is wrong, then the right answer and why", async () => {
    const { checkFeedback, whyNotText } = await import("../src/components/study/whiteboard/lesson");
    expect(checkFeedback(check, 1)).toBe('Not quite. "Fat cells" isn\'t it: fat cells mostly store energy. The answer is "Muscle cells". They use the most energy.');
    // No reason given for that option: still the right answer and why.
    expect(checkFeedback(check, 2)).toBe('Not quite. The answer is "Muscle cells". They use the most energy.');
    expect(checkFeedback(check, 0)).toBe("That's right! They use the most energy.");
    expect(whyNotText(check, 1)).toBe("fat cells mostly store energy");
    expect(whyNotText(check, 0)).toBe("");
  });

  it("keeps a note's words when the model names the field differently", async () => {
    const { boardElementSchema, whiteboardStepSchema } = await import("../src/lib/study/schemas");
    expect(boardElementSchema.parse({ id: "q1", type: "note", content: "No oxygen → lactic acid" }).text).toBe("No oxygen → lactic acid");
    expect(boardElementSchema.parse({ id: "q2", type: "note", body: "Body words" }).text).toBe("Body words");
    expect(boardElementSchema.parse({ id: "q3", type: "text", text: "Kept", content: "Not used" }).text).toBe("Kept");
    const step = whiteboardStepSchema.parse({ say: "Hi", board: [{ id: "a", type: "note", value: "Value words" }], pages: [] });
    expect(step.board[0].text).toBe("Value words");
    expect(step.board[0].type).toBe("note");
  });

  it("leaves empty elements off the board instead of drawing blank cards", () => {
    const content: WhiteboardContent = {
      title: "T",
      sections: [{ title: "S", steps: [{ say: "x", board: [{ id: "e1", type: "note", text: "" }, { id: "e2", type: "text", text: "Kept" }, { id: "e3", type: "list", items: [] }, { id: "e4", type: "list", text: "A list written as a sentence" }, { id: "e5", type: "math" }], mark: null, pages: [] }] }],
    };
    const board = buildBeats(content)[0].board;
    expect(board.map((b) => [b.id, b.type])).toEqual([["e2", "text"], ["e4", "text"]]);
  });
});

describe("whiteboard cut-offs (Dec 31 live test)", () => {
  const long = {
    nodes: [
      { id: "a", label: "Light-dependent reactions (thylakoid membranes)" },
      { id: "b", label: "Light-independent reactions (Calvin cycle in the stroma)" },
      { id: "c", label: "Glucose" },
      { id: "d", label: "Oxygen released through the stomata" },
    ],
    edges: [
      { from: "a", to: "b", label: "ATP and NADPH" },
      { from: "b", to: "c" },
      { from: "a", to: "d" },
      { from: "c", to: "a", label: "used again later" },
    ],
  };

  it("keeps long labels whole instead of cutting them with an ellipsis", () => {
    for (const narrow of [false, true])
      for (const maxWidth of [undefined, 320, 440, 560, 900]) {
        const lay = layoutDiagram(long, { narrow, maxWidth });
        for (const n of lay.nodes) expect(n.lines.join(" ")).toBe(n.label);
      }
  });

  it("fits the column at a readable size when there is room for it", () => {
    for (const maxWidth of [440, 520, 560, 640]) {
      const lay = layoutDiagram(long, { narrow: maxWidth < 560, maxWidth });
      expect(lay.width * MIN_DIAGRAM_SCALE).toBeLessThanOrEqual(maxWidth + 1);
    }
  });

  it("draws side by side on a wide column and stacks on a narrow one", () => {
    const flow = { nodes: [{ id: "a", label: "Sunlight" }, { id: "b", label: "Chlorophyll" }, { id: "c", label: "Glucose" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] };
    expect(layoutDiagram(flow, { narrow: false, maxWidth: 900 }).direction).toBe("LR");
    expect(layoutDiagram(flow, { narrow: false, maxWidth: 400 }).direction).toBe("TB");
  });

  it("leaves room for a loop arrow's label", () => {
    const loop = {
      nodes: [{ id: "p", label: "Principal" }, { id: "i", label: "Interest" }, { id: "b", label: "Bigger balance" }],
      edges: [{ from: "p", to: "i" }, { from: "i", to: "b" }, { from: "b", to: "i", label: "earns more" }],
    };
    for (const maxWidth of [undefined, 400]) {
      const lay = layoutDiagram(loop, { narrow: false, maxWidth });
      const e = lay.edges.find((x) => x.label)!;
      expect(e.labelX + (e.label!.length * 19 * 0.82) / 2 / 1.75).toBeLessThanOrEqual(lay.width);
    }
  });

  it("shrinks an equation only as far as needed, with a floor", () => {
    expect(mathFit(300, 400)).toBe(1);
    expect(mathFit(500, 400)).toBe(0.8);
    expect(mathFit(2000, 400)).toBe(MIN_MATH_SCALE);
    expect(mathFit(0, 400)).toBe(1);
  });
});

describe("the board's height while a student types in a lab", () => {
  // A phone 390 x 844; the keyboard takes 300 px. `screen` is what the visual viewport and window report.
  const setup = () => {
    const screen = { visible: 844, inner: 844 };
    const taken: number[] = [];
    const hold = new HeightHold({ take: (h) => taken.push(h), viewport: () => screen });
    hold.measured(700, 390);
    return { screen, taken, hold, last: () => taken[taken.length - 1] };
  };

  it("holds the height while the keyboard is up (resizes-content), and lets go when the field is left", () => {
    vi.useFakeTimers();
    const { screen, hold, last } = setup();
    hold.hold();
    Object.assign(screen, { visible: 544, inner: 544 });
    hold.viewportChanged();
    hold.measured(400, 390);
    expect(last()).toBe(700);
    hold.focusOut(() => false);
    vi.advanceTimersByTime(BLUR_MS);
    expect(last()).toBe(400);
    vi.useRealTimers();
  });

  it("lets go when Android's Back closes the keyboard with the field still focused", () => {
    const { screen, hold, last } = setup();
    hold.hold();
    Object.assign(screen, { visible: 544, inner: 544 });
    hold.viewportChanged();
    hold.measured(400, 390);
    Object.assign(screen, { visible: 844, inner: 844 });
    hold.viewportChanged();
    hold.measured(700, 390);
    expect(hold.held).toBe(false);
    expect(last()).toBe(700);
    // Turned after that: the board takes the landscape height.
    hold.measured(300, 844);
    expect(last()).toBe(300);
  });

  it("lets go the same way where only the visual viewport shrinks (Chrome's resizes-visual)", () => {
    const { screen, hold } = setup();
    hold.hold();
    screen.visible = 544;
    hold.viewportChanged();
    expect(hold.held).toBe(true);
    screen.visible = 840;
    hold.viewportChanged();
    expect(hold.held).toBe(false);
  });

  it("doesn't let go before the keyboard has come up", () => {
    const { hold } = setup();
    hold.hold();
    hold.viewportChanged(); // the screen hasn't changed yet
    expect(hold.held).toBe(true);
  });

  it("takes the new height when the phone is turned, even mid-typing", () => {
    const { screen, hold, last } = setup();
    hold.hold();
    Object.assign(screen, { visible: 544, inner: 544 });
    hold.viewportChanged();
    hold.measured(400, 390);
    expect(last()).toBe(700);
    hold.measured(250, 844); // landscape
    expect(last()).toBe(250);
  });
});
