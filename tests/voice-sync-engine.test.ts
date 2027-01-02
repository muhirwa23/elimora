// The lesson engine keeps the board's writing with the voice: writing starts when the voice really plays, is fitted
// to the audio's real length, holds while the audio buffers, and the lesson picks up again after leaving the tab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INK_WAIT_MAX_MS, LessonEngine, buildBeats, planBeat, replanRest, type Narrator, type WhiteboardContent } from "../src/components/study/whiteboard/lesson";

const lesson: WhiteboardContent = {
  title: "Respiration",
  sections: [
    {
      title: "Why cells respire",
      steps: [
        {
          say: "Every cell needs energy to stay alive. It gets that energy by respiring.",
          board: [
            { id: "h", type: "heading", text: "Cell respiration" },
            { id: "t", type: "text", text: "Releases energy from glucose, stored as ATP" },
            { id: "n", type: "note", text: "Happens in every living cell" },
          ],
          mark: { target: "t", style: "underline" },
          pages: [],
        },
        { say: "Next step.", board: [{ id: "x", type: "text", text: "More" }], mark: null, pages: [] },
      ],
    },
  ],
};

type Opts = Parameters<Narrator["speak"]>[1];
/** A voice that only starts when the test says so, like audio still loading on a phone. */
function manualNarrator() {
  const calls: { text: string; o: Opts; cancelled: boolean }[] = [];
  const narrator: Narrator = {
    speak(text, o) {
      const call = { text, o, cancelled: false };
      calls.push(call);
      return { cancel: () => (call.cancelled = true) };
    },
    estimate: (text) => text.split(" ").length * 300,
  };
  return { narrator, calls, last: () => calls[calls.length - 1] };
}

describe("writing waits for the voice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("holds the writing until the voice really plays, and times it from then", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    expect(e.getState()).toMatchObject({ status: "playing", inkRunning: false, speaking: false });
    vi.advanceTimersByTime(2500); // the audio takes 2.5 s to arrive
    expect(e.getState().inkRunning).toBe(false);
    n.last().o.onStart();
    expect(e.getState()).toMatchObject({ inkRunning: true, speaking: true });
    const total = e.getState().plan!.total;
    // The voice ends at once: the step still waits for all its writing, counted from when the voice started.
    n.last().o.onEnd();
    vi.advanceTimersByTime(total + 200);
    expect(e.getState().idx).toBe(0);
    vi.advanceTimersByTime(100);
    expect(e.getState().idx).toBe(1);
  });

  it("starts writing at once with the voice off (captions only)", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.setSound(false);
    e.start();
    expect(e.getState().inkRunning).toBe(true);
    expect(n.last().o.muted).toBe(true);
  });

  it("still writes if no voice ever starts", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    vi.advanceTimersByTime(INK_WAIT_MAX_MS - 1);
    expect(e.getState().inkRunning).toBe(false);
    vi.advanceTimersByTime(1);
    expect(e.getState().inkRunning).toBe(true);
  });

  it("ignores a voice that was stopped", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    const old = n.last();
    e.next();
    old.o.onStart();
    old.o.onEnd();
    expect(e.getState()).toMatchObject({ idx: 1, inkRunning: false, speaking: false });
  });
});

describe("fitting the writing to the real audio", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const beat = buildBeats(lesson)[0];

  it("re-plans the whole step when the length is known before writing starts", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    const before = e.getState().plan!;
    n.last().o.onDuration!(12000); // the real voice is much slower than the estimate
    const after = e.getState().plan!;
    expect(after).toEqual(planBeat(beat, 12000));
    expect(after.total).toBeGreaterThan(before.total);
    expect(after.total).toBeLessThanOrEqual(12000 * 0.9);
  });

  it("keeps what is already written and spreads the rest over the speech left", () => {
    const plan = planBeat(beat, 4000);
    const elapsed = plan.elements[1].delay + 50; // the second element is being written
    const next = replanRest(beat, plan, elapsed, 9000);
    expect(next.elements[0]).toEqual(plan.elements[0]);
    expect(next.elements[1]).toEqual(plan.elements[1]);
    expect(next.elements[2].delay).toBeGreaterThanOrEqual(plan.elements[1].delay + plan.elements[1].duration);
    expect(next.elements[2].delay).toBeGreaterThan(elapsed);
    // Writing still ends before the voice does (about 82% of it).
    expect(next.total).toBeLessThanOrEqual(elapsed + 9000);
    expect(next.mark!.delay).toBeGreaterThan(next.elements[2].delay + next.elements[2].duration);
  });

  it("re-plans mid-step in the engine, from the writing clock", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    n.last().o.onStart();
    const first = e.getState().plan!;
    vi.advanceTimersByTime(first.elements[1].delay + 10);
    n.last().o.onDuration!(15000);
    const after = e.getState().plan!;
    expect(after.elements.slice(0, 2)).toEqual(first.elements.slice(0, 2));
    // The third element still follows the second, but is written more slowly to fit the longer voice.
    expect(after.elements[2].delay).toBe(first.elements[2].delay);
    expect(after.elements[2].duration).toBeGreaterThan(first.elements[2].duration);
  });

  it("changes nothing with reduced motion", () => {
    const plan = planBeat(beat, 4000, 1, true);
    expect(replanRest(beat, plan, 500, 9000, 1, true)).toBe(plan);
  });
});

describe("buffering", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pauses the writing (and its clock) while the voice buffers, and goes on when it plays", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    n.last().o.onStart();
    vi.advanceTimersByTime(1000);
    n.last().o.onWaiting!();
    expect(e.getState()).toMatchObject({ inkRunning: false, status: "playing" });
    vi.advanceTimersByTime(5000); // buffering for 5 s
    n.last().o.onPlaying!();
    expect(e.getState().inkRunning).toBe(true);
    const total = e.getState().plan!.total;
    n.last().o.onEnd();
    // 1 s of writing was done before the buffering; the 5 s of buffering doesn't count.
    vi.advanceTimersByTime(total - 1000 + 200);
    expect(e.getState().idx).toBe(0);
    vi.advanceTimersByTime(100);
    expect(e.getState().idx).toBe(1);
  });
});

describe("leaving the tab and coming back", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pauses when hidden and plays on, from the sentence it was in, when shown", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    n.last().o.onStart();
    n.last().o.onBoundary(45); // in the second sentence
    e.hide();
    expect(n.last().cancelled).toBe(true);
    expect(e.getState().status).toBe("paused");
    e.show();
    expect(e.getState().status).toBe("playing");
    expect(n.last().o).toMatchObject({ from: 45, full: lesson.sections[0].steps[0].say });
    expect(e.getState().inkRunning).toBe(false); // waits for the voice again
  });

  it("stays paused if it wasn't playing, or the student paused it", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    e.pause();
    e.hide();
    e.show();
    expect(e.getState().status).toBe("paused");
    e.play();
    e.hide();
    e.pause(); // they paused it themselves on the way back
    e.show();
    expect(e.getState().status).toBe("paused");
  });

  it("shows 'Tap to continue' when the browser wants a tap to play the voice", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    e.hide();
    e.show();
    n.last().o.onBlocked!();
    expect(e.getState()).toMatchObject({ status: "paused", blocked: true, inkRunning: true });
    e.play(); // the tap
    expect(e.getState()).toMatchObject({ status: "playing", blocked: false });
  });
});

describe("a voice that never starts doesn't stop the lesson", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const say = lesson.sections[0].steps[0].say;
  const speakMs = say.split(" ").length * 300; // manualNarrator's estimate

  it("writes after the wait, then moves on after the time the step takes to say and the pause", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    const first = n.last();
    vi.advanceTimersByTime(INK_WAIT_MAX_MS);
    expect(e.getState()).toMatchObject({ idx: 0, inkRunning: true, status: "playing" });
    vi.advanceTimersByTime(speakMs + 600);
    expect(e.getState().idx).toBe(0);
    vi.advanceTimersByTime(800); // speaking time and the gap after it are over
    expect(e.getState().idx).toBe(1);
    expect(first.cancelled).toBe(true);
    // The old voice starting now can't touch the next step.
    first.o.onStart();
    first.o.onEnd();
    expect(e.getState()).toMatchObject({ idx: 1, speaking: false });
  });

  it("a voice that starts late speaks the step, and its end moves on (not the timer)", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    vi.advanceTimersByTime(INK_WAIT_MAX_MS + 1000);
    n.last().o.onStart(); // the device voice took over at last
    vi.advanceTimersByTime(speakMs + 5000);
    expect(e.getState()).toMatchObject({ idx: 0, speaking: true });
    n.last().o.onEnd();
    vi.advanceTimersByTime(5000);
    expect(e.getState().idx).toBe(1);
  });

  it("waits on a lab step instead of skipping it", () => {
    const withLab: WhiteboardContent = {
      title: "T",
      sections: [{ title: "A", steps: [{ say: "Try it on the graph below.", board: [], mark: null, pages: [], lab: { kind: "graph", title: "Line", functions: [{ expr: "2*x+1" }], params: [], xRange: [-5, 5], points: [], readings: [], editable: true, task: { prompt: "y at 3?", atX: 3 } } }, { say: "Next.", board: [], mark: null, pages: [] }] }],
    };
    const n = manualNarrator();
    const e = new LessonEngine(withLab, { narrator: n.narrator });
    e.start();
    vi.advanceTimersByTime(INK_WAIT_MAX_MS + 10_000);
    expect(e.getState()).toMatchObject({ idx: 0, status: "waiting", waiting: { kind: "lab" } });
  });
});

describe("the phone pauses the voice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pauses the lesson and shows 'Tap to continue'; the tap plays on from that sentence", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    n.last().o.onStart();
    n.last().o.onBoundary(45);
    const playing = n.last();
    playing.o.onPaused!();
    expect(playing.cancelled).toBe(true);
    expect(e.getState()).toMatchObject({ status: "paused", blocked: true, speaking: false });
    vi.advanceTimersByTime(30_000);
    expect(e.getState().idx).toBe(0); // nothing moves on by itself
    e.play();
    expect(e.getState()).toMatchObject({ status: "playing", blocked: false });
    expect(n.last().o).toMatchObject({ from: 45 });
  });

  it("ignores a pause from a voice that was already stopped", () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator });
    e.start();
    const old = n.last();
    e.next();
    old.o.onPaused!();
    expect(e.getState()).toMatchObject({ status: "playing", blocked: false, idx: 1 });
  });
});

describe("a quick-question answer that comes while the tab is hidden", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits, and plays when the student comes back", async () => {
    const n = manualNarrator();
    let answer: (v: { steps: { say: string; board: never[]; pages: never[] }[] }) => void = () => undefined;
    const e = new LessonEngine(lesson, { narrator: n.narrator, ask: () => new Promise((r) => (answer = r as typeof answer)) });
    e.start();
    n.last().o.onStart();
    const asked = e.ask("Why do cells need energy?");
    const calls = n.calls.length;
    e.hide();
    answer({ steps: [{ say: "To do work, like moving and growing.", board: [], pages: [] }] });
    expect(await asked).toBe(true);
    expect(e.getState().status).toBe("paused");
    expect(e.getState().beats[e.getState().idx].kind).toBe("answer");
    expect(n.calls.length).toBe(calls); // nothing was said while away
    e.show();
    expect(e.getState().status).toBe("playing");
    expect(n.last().text).toBe("To do work, like moving and growing.");
  });

  it("plays at once when the tab is on screen", async () => {
    const n = manualNarrator();
    const e = new LessonEngine(lesson, { narrator: n.narrator, ask: async () => ({ steps: [{ say: "Answer.", board: [], pages: [] } as never] }) });
    e.start();
    expect(await e.ask("Why?")).toBe(true);
    expect(e.getState().status).toBe("playing");
    expect(n.last().text).toBe("Answer.");
  });
});

describe("a fresh run of the lesson", () => {
  it("tells the view to forget the last run's lab work on Start and Restart", () => {
    const n = manualNarrator();
    const onNewRun = vi.fn();
    const e = new LessonEngine(lesson, { narrator: n.narrator, onNewRun });
    e.start();
    expect(onNewRun).toHaveBeenCalledTimes(1);
    e.next();
    e.restart();
    expect(onNewRun).toHaveBeenCalledTimes(2);
    e.pause();
    e.play(); // carrying on is not a new run
    expect(onNewRun).toHaveBeenCalledTimes(2);
  });
});
