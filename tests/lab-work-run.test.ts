import { describe, expect, it } from "vitest";
import { followRun, forgetLabWork, keep, kept, labGeneration, runningFor, sameLesson, startRun } from "@/components/study/labs/labWork";
import { downloadAll } from "@/components/study/labs/runCode";

describe("lab runs outlive a redraw of the lab (Dec 31)", () => {
  it("keeps the result in the store when the run ends, and lets a lab drawn again pick the run up", async () => {
    let finish!: (v: string) => void;
    const job = () => new Promise<string>((r) => (finish = r));
    const p = startRun("lab-a::run", "lab-a::result", job);
    // A lab drawn again while the run goes on finds it.
    const again = runningFor<string>("lab-a::run");
    expect(again).toBe(p);
    finish("16");
    await expect(again).resolves.toBe("16");
    // Once it has ended there is no run to pick up.
    await Promise.resolve();
    expect(runningFor("lab-a::run")).toBeNull();
  });

  it("a newer run replaces the older one, and the older one ending doesn't remove the newer", async () => {
    let endFirst!: (v: string) => void;
    const first = startRun("lab-b::run", "lab-b::result", () => new Promise<string>((r) => (endFirst = r)));
    const second = startRun("lab-b::run", "lab-b::result", () => new Promise<string>(() => {}));
    endFirst("old");
    await first;
    await Promise.resolve();
    expect(runningFor("lab-b::run")).toBe(second);
  });

  it("a failed run is forgotten too", async () => {
    const p = startRun("lab-c::run", "lab-c::result", () => Promise.reject(new Error("no")));
    await expect(p).rejects.toThrow("no");
    await Promise.resolve();
    expect(runningFor("lab-c::run")).toBeNull();
    keep("lab-c::result", null);
  });
});

describe("Restart lesson during a run", () => {
  it("forgets the run: its result isn't kept, a lab drawn again doesn't pick it up, and a follower isn't told", async () => {
    let finish!: (v: string) => void;
    const p = startRun("lab-d::run", "lab-d::result", () => new Promise<string>((r) => (finish = r)));
    const told: string[] = [];
    let settled = 0;
    const stop = followRun<string>("lab-d::run", (r) => told.push(r), () => settled++);
    expect(stop).not.toBeNull();
    const gen = labGeneration();
    forgetLabWork();
    expect(sameLesson(gen)).toBe(false);
    expect(runningFor("lab-d::run")).toBeNull();
    expect(followRun("lab-d::run", () => {}, () => {})).toBeNull();
    finish("old result");
    await p;
    await new Promise((r) => setTimeout(r, 0));
    expect(told).toEqual([]);
    expect(settled).toBe(1); // the spinner still stops
    // The store has no result for the lab: drawn again, it starts empty.
    expect(kept("lab-d::result")).toBeUndefined();
  });

  it("a lab drawn again during a run gets its result, to show and to report", async () => {
    let finish!: (v: string) => void;
    startRun("lab-e::run", "lab-e::result", () => new Promise<string>((r) => (finish = r)));
    const told: string[] = [];
    followRun<string>("lab-e::run", (r) => told.push(r), () => {});
    // A drawing that went away stops following and hears nothing.
    const gone: string[] = [];
    followRun<string>("lab-e::run", (r) => gone.push(r), () => {})!();
    finish("4 of 4 passed");
    await new Promise((r) => setTimeout(r, 0));
    expect(told).toEqual(["4 of 4 passed"]);
    expect(gone).toEqual([]);
    expect(kept("lab-e::result")).toBe("4 of 4 passed");
  });
});

describe("downloading Python", () => {
  it("stops the other files at the first failure and counts no more progress after it", async () => {
    const counted: number[] = [];
    const signals: AbortSignal[] = [];
    const progress: Record<string, (n: number) => void> = {};
    let failA!: (e: Error) => void;
    const p = downloadAll(
      ["a", "b"],
      (name, onBytes, signal) => {
        signals.push(signal);
        progress[name] = onBytes;
        return new Promise<ArrayBuffer>((_, reject) => {
          if (name === "a") failA = reject;
          signal.addEventListener("abort", () => reject(new Error("stopped")));
        });
      },
      (n) => counted.push(n),
      () => true,
    );
    progress.b(100);
    failA(new Error("a failed"));
    await expect(p).rejects.toThrow("a failed");
    expect(signals.every((s) => s.aborted)).toBe(true);
    progress.b(200); // a late piece from the stopped download
    expect(counted).toEqual([100]);
  });

  it("counts nothing once Python has been started again", async () => {
    const counted: number[] = [];
    let live = true;
    await downloadAll(
      ["a"],
      async (_n, onBytes) => {
        onBytes(5);
        live = false;
        onBytes(6);
        return new ArrayBuffer(0);
      },
      (n) => counted.push(n),
      () => live,
    );
    expect(counted).toEqual([5]);
  });
});
