import { beforeEach, describe, expect, it, vi } from "vitest";

const complete = vi.fn();
vi.mock("@/lib/ai/provider", () => ({ complete: (...a: unknown[]) => complete(...(a as [])) }));

import { fallbackHint, givesAway, graphHint } from "@/lib/study/graph-hint";
import type { GraphLike } from "@/lib/study/place";

const lab: GraphLike & { task: { prompt: string; place: { kind: "root"; point: string } } } = {
  functions: [{ expr: "x^2 - 2*x" }], params: [], xRange: [-2, 4], yRange: [-2, 8],
  points: [{ id: "P", x: 0.5, y: 0, move: "onCurve", curve: 0 }],
  task: { prompt: "Drag P to where f(x) = 0 (not at the origin)", place: { kind: "root", point: "P" } },
};
const state = { points: { P: [1.5, 0] as [number, number] }, params: {} };
const provider = { defaultModel: "m" } as never;
const meta = { institutionId: null, userId: "u" };

beforeEach(() => complete.mockReset());

describe("does a hint give the answer away?", () => {
  const answers = [0, 2];
  it("catches the answer written as the place to go", () => {
    expect(givesAway("Try x = 2.", lab.task.place, answers)).toBe(true);
    expect(givesAway("Put it at (2, 0).", lab.task.place, answers)).toBe(true);
    expect(givesAway("Move P to 2 on the axis.", lab.task.place, answers)).toBe(true);
    expect(givesAway("The answer is 1.414", { kind: "root", point: "P" }, [1.41421356])).toBe(true);
    expect(givesAway("With a = 2 it works", { kind: "through", param: "a" }, [2])).toBe(true);
  });
  it("lets a real hint through, even with small numbers in it", () => {
    expect(givesAway("At x = 1.5 the curve is still below zero. You've had 2 tries. Which way should P move so f(x) gets closer to zero?", lab.task.place, answers)).toBe(false);
  });
  it("after review: more wordings, square roots, points for a slope, and the student's own numbers", () => {
    expect(givesAway("The right x equals 2.", lab.task.place, [0, 2])).toBe(true);
    expect(givesAway("Try an x value of 2.", lab.task.place, [0, 2])).toBe(true);
    expect(givesAway("Somewhere near 2 works.", lab.task.place, [0, 2])).toBe(true);
    expect(givesAway("It crosses at √2.", lab.task.place, [1.41421356])).toBe(true);
    expect(givesAway("Put Q at (4, 5).", { kind: "slopeIs", point: "P", other: "Q", target: 2 }, [], [2, 1, 6, 3])).toBe(true);
    expect(givesAway("Your Q is at (6, 3), so the slope is 0.5. Should Q go up or down?", { kind: "slopeIs", point: "P", other: "Q", target: 2 }, [], [2, 1, 6, 3])).toBe(false);
    // The student's point at 1.4 is near the root 1.414: naming their own spot is fine.
    expect(givesAway("Your point at x = 1.4 is very close. Is f(1.4) above or below zero?", { kind: "root", point: "P" }, [1.41421356], [1.4, -0.04])).toBe(false);
    // A root at x = 0 that equals the target: "move P to 0" gives it away.
    expect(givesAway("Move P to 0.", lab.task.place, [0, 2])).toBe(true);
  });
});

describe("the hint itself", () => {
  it("sends Algojua's description of the graph, not the student's words, and keeps a good hint", async () => {
    complete.mockResolvedValueOnce("At x = 1.5 the curve is below zero. Which way should P move to make f(x) bigger?");
    const h = await graphHint(provider, meta, lab, state, [], false);
    expect(h).toMatch(/1\.5/);
    const sent = complete.mock.calls[0][2].map((m: { content: string }) => m.content).join("\n");
    expect(sent).toContain("P at (1.5, -0.75)");
    expect(sent).toMatch(/Never give the coordinates/);
  });
  it("asks again when the hint gives the answer away, then falls back to a fixed hint", async () => {
    complete.mockResolvedValueOnce("Move P to x = 2.");
    complete.mockResolvedValueOnce("It's at (2, 0).");
    const h = await graphHint(provider, meta, lab, state, [], false);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(h).toBe(fallbackHint(lab, state));
    expect(h).toContain("At x = 1.5, f(x) is -0.75, not 0 yet.");
    expect(givesAway(h, lab.task.place, [0, 2])).toBe(false);
  });
});

describe("the stuck-state eval set", () => {
  it("has 20 sound states, each one wrong now, so a hint is needed", async () => {
    const fs = await import("node:fs");
    const { checkPlacement, placeProblem } = await import("@/lib/study/place");
    const rows = JSON.parse(fs.readFileSync("evals/graph-hints/states.json", "utf8")) as { name: string; lab: GraphLike; state: { points: Record<string, [number, number]>; params: Record<string, number> } }[];
    expect(rows).toHaveLength(20);
    for (const r of rows) {
      expect(placeProblem(r.lab), r.name).toBeNull();
      const c = checkPlacement(r.lab, r.state);
      expect(c?.ok, r.name).toBe(false);
      expect(c?.counts, r.name).toBe(true);
    }
  });
});
