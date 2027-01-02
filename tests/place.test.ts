import { describe, expect, it } from "vitest";
import { checkPlacement, describeGraphState, graphYRange, compileGraph, placeAnswers, placeProblem, readingText, resolveState, type GraphLike } from "@/lib/study/place";

const quad = (over: Partial<GraphLike> = {}): GraphLike => ({
  functions: [{ expr: "x^2 - 2*x" }],
  params: [],
  xRange: [-2, 4],
  yRange: [-2, 8],
  points: [{ id: "P", x: 0.5, y: 0, move: "onCurve", curve: 0 }],
  task: { place: { kind: "root", point: "P" } },
  ...over,
});

describe("placement checks", () => {
  it("root: right on a root, wrong elsewhere with the exact value", () => {
    const lab = quad();
    expect(checkPlacement(lab, { points: { P: [2, 0] }, params: {} })).toMatchObject({ ok: true, counts: true });
    const wrong = checkPlacement(lab, { points: { P: [1.5, 0] }, params: {} })!;
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toBe("At x = 1.5, f(x) is -0.75, not 0 yet.");
    expect(wrong.work).toBe("P at (1.5, -0.75)");
  });

  it("the server ignores where the browser says a sliding point's y is", () => {
    const lab = quad();
    const r = resolveState(lab, { points: { P: [1.5, 0] }, params: {} });
    expect(r.points.P).toEqual({ x: 1.5, y: -0.75 });
  });

  it("snaps to the grid and accepts a spot within half a step of an irrational root", () => {
    // x^2 - 2 has a root at 1.41421...; the grid step is 6/40 = 0.15, rounded down to 0.1, so 1.4 is the nearest spot.
    const lab = quad({ functions: [{ expr: "x^2 - 2" }] });
    expect(resolveState(lab, { points: { P: [1.43, 0] }, params: {} }).points.P.x).toBe(1.4);
    expect(checkPlacement(lab, { points: { P: [1.43, 0] }, params: {} })!.ok).toBe(true);
    expect(checkPlacement(lab, { points: { P: [1.9, 0] }, params: {} })!.ok).toBe(false);
  });

  it("valueIs uses the target", () => {
    const lab = quad({ task: { place: { kind: "valueIs", point: "P", target: 3 } } });
    expect(checkPlacement(lab, { points: { P: [3, 0] }, params: {} })!.ok).toBe(true);
    expect(checkPlacement(lab, { points: { P: [1, 0] }, params: {} })!.message).toBe("At x = 1, f(x) is -1, not 3 yet.");
  });

  it("a free point must also sit on the curve", () => {
    const lab = quad({ points: [{ id: "P", x: 0, y: 5, move: "free" }] });
    expect(checkPlacement(lab, { points: { P: [2, 5] }, params: {} })!.message).toMatch(/P isn't on the curve/);
    expect(checkPlacement(lab, { points: { P: [2, 0] }, params: {} })!.ok).toBe(true);
  });

  it("slopeIs: right, wrong, vertical and the same spot", () => {
    const lab: GraphLike = {
      functions: [{ expr: "0*x" }], params: [], xRange: [0, 10], yRange: [0, 20],
      points: [{ id: "P", x: 1, y: 1, move: "fixed" }, { id: "Q", x: 2, y: 2, move: "free" }],
      task: { place: { kind: "slopeIs", point: "P", other: "Q", target: 2 } },
    };
    expect(checkPlacement(lab, { points: { Q: [3, 5] }, params: {} })!.ok).toBe(true);
    expect(checkPlacement(lab, { points: { Q: [3, 3] }, params: {} })!.message).toBe("The slope of PQ is 1, not 2 yet.");
    expect(checkPlacement(lab, { points: { Q: [1, 6] }, params: {} })!.message).toMatch(/vertical and has no slope/);
    expect(checkPlacement(lab, { points: { Q: [1, 1] }, params: {} })!.message).toMatch(/same spot/);
  });

  it("through: the slider sets the line through a point", () => {
    const lab: GraphLike = {
      functions: [{ expr: "a*x + 1" }], params: [{ name: "a", min: 0, max: 5, step: 0.5, value: 1 }], xRange: [0, 5], yRange: [0, 20],
      points: [], task: { place: { kind: "through", param: "a", at: [3, 7] } },
    };
    expect(checkPlacement(lab, { points: {}, params: { a: 2 } })!.ok).toBe(true);
    expect(checkPlacement(lab, { points: {}, params: { a: 1 } })!.message).toBe("With a = 1, the graph gives 4 at x = 3, not 7.");
    // A slider value out of range is pulled back in, as the slider itself would.
    expect(resolveState(lab, { points: {}, params: { a: 99 } }).params.a).toBe(5);
  });

  it("intersection of two curves", () => {
    const lab: GraphLike = {
      functions: [{ expr: "x" }, { expr: "6 - x" }], params: [], xRange: [0, 6], yRange: [0, 6],
      points: [{ id: "P", x: 1, y: 1, move: "onCurve", curve: 0 }], task: { place: { kind: "intersection", point: "P" } },
    };
    expect(checkPlacement(lab, { points: { P: [3, 0] }, params: {} })!.ok).toBe(true);
    expect(checkPlacement(lab, { points: { P: [1, 0] }, params: {} })!.message).toBe("At x = 1 the curves are 4 apart: f(x) is 1 and g(x) is 5.");
  });

  it("an undefined spot doesn't count as a try", () => {
    const lab = quad({ functions: [{ expr: "1/x - 1" }], xRange: [-2, 4] });
    const r = checkPlacement(lab, { points: { P: [0, 0] }, params: {} })!;
    expect(r).toMatchObject({ ok: false, counts: false });
    expect(r.message).toMatch(/isn't defined at x = 0/);
  });

  it("y tolerance scales with the graph's height (steep curves)", () => {
    const lab = quad({ functions: [{ expr: "100*x - 150" }], yRange: [-200, 300], xRange: [0, 4] });
    // Grid step 0.1; the root is at 1.5 exactly.
    expect(checkPlacement(lab, { points: { P: [1.5, 0] }, params: {} })!.ok).toBe(true);
    expect(checkPlacement(lab, { points: { P: [1.7, 0] }, params: {} })!.ok).toBe(false);
  });

  it("no place task, no check", () => {
    expect(checkPlacement(quad({ task: null }), null)).toBeNull();
  });
});

describe("readings and the tutor's view", () => {
  const lab: GraphLike = {
    functions: [{ expr: "x^2" }], params: [], xRange: [-3, 3], yRange: [0, 9],
    points: [{ id: "P", x: 1, y: 1, move: "onCurve" }, { id: "Q", x: 2, y: 4, move: "onCurve" }],
    readings: [{ kind: "coords", of: ["P"] }, { kind: "slope", of: ["P", "Q"] }, { kind: "distance", of: ["P", "Q"] }, { kind: "valueAt", of: ["P"], curve: 0 }],
    task: { place: { kind: "valueIs", point: "P", target: 4 } },
  };
  it("shows coordinates, slope, distance and value", () => {
    const r = resolveState(lab, { points: { P: [1, 0], Q: [2, 0] }, params: {} });
    expect(lab.readings!.map((rd) => readingText(lab, rd, r))).toEqual(["P = (1, 1)", "Slope of PQ = 3", "Distance PQ = 3.162", "f(1) = 1"]);
  });
  it("describes the student's points, tries and Algojua's check, and the answers a hint must not give", () => {
    const text = describeGraphState({ ...lab, task: { ...lab.task!, prompt: "Drag P to where f(x) = 4" } } as never, { points: { P: [1, 0], Q: [2, 0] }, params: {} }, [{ points: { P: [0.5, 0] }, params: {} }]);
    expect(text).toContain("Task: Drag P to where f(x) = 4");
    expect(text).toContain("P at (1, 1)");
    expect(text).toContain("Earlier tries: P at (0.5, 0.25)");
    expect(text).toContain("not 4 yet");
    expect(placeAnswers(lab).map((v) => Math.round(v * 1000) / 1000).sort()).toEqual([-2, 2]);
  });
});

describe("lab problems caught when the lesson is made", () => {
  it("rejects a task with no answer inside the graph", () => {
    expect(placeProblem(quad({ functions: [{ expr: "x^2 + 5" }] }))).toBe("no answer inside the graph");
  });
  it("rejects a point with the same letter as a slider, or a fixed point to move", () => {
    expect(placeProblem(quad({ params: [{ name: "P", min: 0, max: 1, value: 0 }] }))).toMatch(/same letter as a slider/);
    expect(placeProblem(quad({ points: [{ id: "P", x: 0, y: 0, move: "fixed" }] }))).toMatch(/missing or fixed/);
  });
  it("accepts a sound task", () => {
    expect(placeProblem(quad())).toBeNull();
  });
  it("draws the same y range the checks use", () => {
    const lab = quad({ yRange: undefined });
    const yr = graphYRange(lab, compileGraph(lab), {});
    expect(yr[0]).toBeLessThan(-1);
    expect(yr[1]).toBeGreaterThan(8);
  });
});

describe("after the browser test", () => {
  it("a slope task may move the second point with the first fixed", () => {
    const lab: GraphLike = {
      functions: [{ expr: "0*x" }], params: [], xRange: [0, 10], yRange: [0, 10],
      points: [{ id: "P", x: 2, y: 1, move: "fixed" }, { id: "Q", x: 6, y: 2, move: "free" }],
      task: { place: { kind: "slopeIs", point: "P", other: "Q", target: 2 } },
    };
    expect(placeProblem(lab)).toBeNull();
    expect(placeProblem({ ...lab, points: lab.points.map((p) => ({ ...p, move: "fixed" as const })) })).toMatch(/missing or fixed/);
  });
});

describe("after the independent review", () => {
  it("the spot beside a root on the grid is wrong", () => {
    const lab = quad({ functions: [{ expr: "x^2 - 4" }], xRange: [-10, 10], yRange: undefined });
    expect(checkPlacement(lab, { points: { P: [1.5, 0] }, params: {} })!.ok).toBe(false);
    expect(checkPlacement(lab, { points: { P: [2, 0] }, params: {} })!.ok).toBe(true);
  });
  it("a jump across a gap isn't a root", () => {
    const lab = quad({ functions: [{ expr: "1/(x - 2)" }], xRange: [0, 4], yRange: [-5, 5] });
    expect(placeProblem(lab)).toBe("no answer inside the graph");
    expect(checkPlacement({ ...lab, task: { place: { kind: "root", point: "P" } } }, { points: { P: [2, 0] }, params: {} })!.ok).toBe(false);
  });
  it("a slope near the target but wrong is wrong", () => {
    const lab: GraphLike = {
      functions: [{ expr: "0*x" }], params: [], xRange: [0, 20], yRange: [0, 20],
      points: [{ id: "P", x: 0, y: 0, move: "fixed" }, { id: "Q", x: 5, y: 5, move: "free" }],
      task: { place: { kind: "slopeIs", point: "P", other: "Q", target: 2 } },
    };
    expect(checkPlacement(lab, { points: { Q: [0.5, 0.5] }, params: {} })!.ok).toBe(false);
    expect(checkPlacement(lab, { points: { Q: [0.5, 1.5] }, params: {} })!.ok).toBe(false);
    expect(checkPlacement(lab, { points: { Q: [1, 2] }, params: {} })!.ok).toBe(true);
  });
  it("moving a slider can't bring the answer to the point, except in a 'through' task", () => {
    const lab: GraphLike = {
      functions: [{ expr: "k*x - 2" }], params: [{ name: "k", min: 0.5, max: 4, step: 0.5, value: 1 }], xRange: [0, 5], yRange: [-3, 5],
      points: [{ id: "P", x: 0.5, y: 0, move: "onCurve" }], task: { place: { kind: "root", point: "P" } },
    };
    // The root with k = 1 is at x = 2. With k = 4 it would be at 0.5, but the check keeps k at the lesson's 1.
    expect(checkPlacement(lab, { points: { P: [0.5, 0] }, params: { k: 4 } })!.ok).toBe(false);
    expect(checkPlacement(lab, { points: { P: [2, 0] }, params: { k: 4 } })!.ok).toBe(true);
  });
});

describe("older lessons keep their graph labs", () => {
  it("a stored lab from before movable points parses and works as before", async () => {
    const { normaliseLab } = await import("@/lib/study/lab");
    const old = { kind: "graph", title: "A straight line", functions: [{ expr: "m*x + c" }], params: [{ name: "m", min: -5, max: 5, value: 2 }, { name: "c", min: -5, max: 5, value: 1 }], xRange: [-5, 5], points: [{ x: 1, y: 3, label: "A" }], task: { prompt: "y at 3?", atX: 3 } };
    const lab = normaliseLab(old)!;
    expect(lab.kind).toBe("graph");
    if (lab.kind !== "graph") return;
    expect(lab.task?.answer).toBe(7);
    expect(lab.points[0]).toMatchObject({ x: 1, y: 3, label: "A", move: "fixed" });
    expect(lab.readings).toEqual([]);
    expect(lab.editable).toBe(true);
  });
  it("fixed points with ids that clash with a slider are left alone (no place task)", async () => {
    const { normaliseLab } = await import("@/lib/study/lab");
    const lab = normaliseLab({ kind: "graph", title: "G", functions: [{ expr: "a*x" }], params: [{ name: "a", min: 0, max: 2, value: 1 }], points: [{ id: "A", x: 1, y: 1 }, { id: "A", x: 2, y: 2 }] });
    expect(lab).not.toBeNull();
  });
});
