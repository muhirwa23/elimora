// How the whiteboard fills its space: columns top to bottom, then left to right, and a new board only when full.
import { describe, expect, it } from "vitest";
import { columnsFor, lastSlot, placeBlocks, SECTION_ROOM, type Block } from "../src/components/study/whiteboard/boardLayout";

const b = (key: string, height: number, startsSection = false): Block => ({ key, height, startsSection });

describe("placeBlocks", () => {
  it("fills a column, then the next column, then a new board", () => {
    const out = placeBlocks([b("a", 300), b("b", 250), b("c", 300), b("d", 400), b("e", 100)], new Map(), 2, 600);
    expect(Object.fromEntries(out)).toEqual({
      a: { sheet: 0, col: 0 },
      b: { sheet: 0, col: 0 },
      c: { sheet: 0, col: 1 },
      d: { sheet: 1, col: 0 },
      e: { sheet: 1, col: 0 },
    });
  });

  it("keeps a new part of the lesson on the same board when there is room for it", () => {
    const out = placeBlocks([b("a", 200), b("b", 200, true)], new Map(), 1, 600);
    expect(out.get("b")).toEqual({ sheet: 0, col: 0 });
  });

  it("moves a new part to the next column instead of squeezing its title in at the bottom", () => {
    const low = 600 * SECTION_ROOM - 10;
    const out = placeBlocks([b("a", 600 - low), b("b", 100, true)], new Map(), 2, 600);
    expect(out.get("b")).toEqual({ sheet: 0, col: 1 });
  });

  it("gives a step taller than a column a column of its own, and carries on after it", () => {
    const out = placeBlocks([b("a", 100), b("lab", 900), b("c", 100)], new Map(), 2, 600);
    expect(out.get("lab")).toEqual({ sheet: 0, col: 1 });
    expect(out.get("c")).toEqual({ sheet: 1, col: 0 });
  });

  it("never moves a step that already has a place, even if it has grown since", () => {
    const first = placeBlocks([b("a", 200), b("b", 200)], new Map(), 1, 600);
    const later = placeBlocks([b("a", 500), b("b", 200), b("c", 50)], first, 1, 600);
    expect(later.get("a")).toEqual({ sheet: 0, col: 0 });
    expect(later.get("b")).toEqual({ sheet: 0, col: 0 });
    // The column is now over-full, so the new step goes on.
    expect(later.get("c")).toEqual({ sheet: 1, col: 0 });
  });

  it("uses space freed by something that went away (the Thinking line), after the last step", () => {
    const first = placeBlocks([b("a", 200), b("thinking", 50)], new Map(), 1, 600);
    const later = placeBlocks([b("a", 200), b("answer", 350)], first, 1, 600);
    expect(later.get("answer")).toEqual({ sheet: 0, col: 0 });
  });
});

describe("lastSlot and columnsFor", () => {
  it("draws a new step after the last placed one until it is measured", () => {
    const placed = new Map([["a", { sheet: 0, col: 0 }], ["b", { sheet: 1, col: 1 }]]);
    expect(lastSlot(["a", "b", "c"], placed)).toEqual({ sheet: 1, col: 1 });
    expect(lastSlot(["x"], new Map())).toEqual({ sheet: 0, col: 0 });
  });

  it("one column on phones and tablets in portrait, two on laptops, three on very wide screens", () => {
    expect(columnsFor(390)).toBe(1);
    expect(columnsFor(900)).toBe(1);
    expect(columnsFor(1184)).toBe(2);
    expect(columnsFor(1344)).toBe(2);
    expect(columnsFor(1824)).toBe(3);
  });
});
