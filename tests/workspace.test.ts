import { describe, expect, it } from "vitest";
import {
  answerForClipboard,
  citationNumbers,
  clampLearnWidth,
  currentPageFrom,
  groupRectsByPage,
  linkCitations,
  mergeRanges,
  mergeRects,
  normalizeRects,
  parseTabs,
  resolveCitation,
  splitFollowups,
  suggestedQuestions,
  textHighlightRange,
  visibleStreamText,
  type Citation,
} from "../src/components/workspace/lib";

const cites: Citation[] = [
  { n: 1, chunkId: 10, documentId: "d1", pageNo: 3 },
  { n: 3, chunkId: 12, documentId: "d1", pageNo: 7 },
];

describe("follow-up stripping", () => {
  it("hides everything from the marker while streaming", () => {
    expect(visibleStreamText('Cells divide.\n<<<next>>>\n["Why?"]')).toBe("Cells divide.");
    expect(visibleStreamText("Cells divide.\n<<<nex")).toBe("Cells divide.\n");
    expect(visibleStreamText("Cells divide <")).toBe("Cells divide ");
    expect(visibleStreamText("a < b")).toBe("a < b");
    expect(visibleStreamText("plain")).toBe("plain");
  });
  it("splits answer and follow-ups", () => {
    expect(splitFollowups('Answer [1]\n<<<next>>>\n```json\n["One","Two"]\n```')).toEqual({ answer: "Answer [1]", followups: ["One", "Two"] });
    expect(splitFollowups("No marker")).toEqual({ answer: "No marker", followups: [] });
    expect(splitFollowups("Bad <<<next>>> [oops").followups).toEqual([]);
  });
});

describe("citations", () => {
  it("resolves by n, not by position", () => {
    expect(resolveCitation(3, cites)?.pageNo).toBe(7);
    expect(resolveCitation(2, cites)).toBeNull();
    expect(resolveCitation(1, [])).toBeNull();
  });
  it("turns markers into links but leaves code and real links alone", () => {
    expect(linkCitations("Mitochondria make energy [1][3].")).toBe("Mitochondria make energy [1](#cite-1)[3](#cite-3).");
    expect(linkCitations("Both [1, 3] agree")).toBe("Both [1](#cite-1)[3](#cite-3) agree");
    expect(linkCitations("code `a[1]` and\n```\nx[2]\n```\nok [1]")).toBe("code `a[1]` and\n```\nx[2]\n```\nok [1](#cite-1)");
    expect(linkCitations("[1](http://x)")).toBe("[1](http://x)");
  });
  it("draws one chip for markers side by side that point to the same page", () => {
    const place = (n: number) => ({ 1: "d#1", 2: "d#1", 3: "d#4" })[n] ?? null;
    expect(linkCitations("It is 105,000 RWF [1][2].", place)).toBe("It is 105,000 RWF [1](#cite-1).");
    expect(linkCitations("Both [1, 2, 3]", place)).toBe("Both [1](#cite-1)[3](#cite-3)");
    expect(linkCitations("Seen [1] [2] here", place)).toBe("Seen [1](#cite-1) here");
    // Apart in the text, each keeps its chip.
    expect(linkCitations("A [1]. B [2].", place)).toBe("A [1](#cite-1). B [2](#cite-2).");
    // Without places, only a repeated number is dropped.
    expect(linkCitations("x [1][1][2]")).toBe("x [1](#cite-1)[2](#cite-2)");
  });
  it("lists citation numbers in order", () => {
    expect(citationNumbers("a [3] b [1] c [3] [1, 2]")).toEqual([3, 1, 2]);
  });
  it("makes a clean clipboard copy", () => {
    expect(answerForClipboard("Energy [1][3]. More [2].", cites)).toBe("Energy (p. 3)(p. 7). More .");
    expect(answerForClipboard("Both [1, 3]", cites)).toBe("Both (p. 3, 7)");
  });
});

describe("selection rects", () => {
  const page = { left: 100, top: 200, width: 500, height: 1000 };
  it("normalizes client rects to the page", () => {
    const r = normalizeRects([{ left: 150, top: 300, width: 100, height: 20 }], page);
    expect(r).toHaveLength(1);
    expect(r[0].x).toBeCloseTo(0.1);
    expect(r[0].y).toBeCloseTo(0.1);
    expect(r[0].w).toBeCloseTo(0.2);
    expect(r[0].h).toBeCloseTo(0.02);
  });
  it("clamps and drops empty or outside rects", () => {
    expect(normalizeRects([{ left: 0, top: 0, width: 0, height: 10 }], page)).toEqual([]);
    expect(normalizeRects([{ left: 0, top: 0, width: 50, height: 50 }], page)).toEqual([]);
    const r = normalizeRects([{ left: 550, top: 300, width: 200, height: 20 }], page);
    expect(r[0].x + r[0].w).toBeCloseTo(1);
  });
  it("merges pieces of one line", () => {
    const m = mergeRects([
      { x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
      { x: 0.2, y: 0.1005, w: 0.1, h: 0.02 },
      { x: 0.1, y: 0.2, w: 0.3, h: 0.02 },
    ]);
    expect(m).toHaveLength(2);
    expect(m[0].w).toBeCloseTo(0.2);
  });
  it("groups rects by page", () => {
    const pages = [
      { pageNo: 1, box: { left: 0, top: 0, width: 500, height: 700 } },
      { pageNo: 2, box: { left: 0, top: 720, width: 500, height: 700 } },
    ];
    const g = groupRectsByPage(
      [
        { left: 50, top: 650, width: 100, height: 14 },
        { left: 50, top: 740, width: 100, height: 14 },
        { left: 50, top: 708, width: 100, height: 4 },
      ],
      pages,
    );
    expect(g.map((x) => x.pageNo)).toEqual([1, 2]);
    expect(g[1].rects[0].y).toBeCloseTo(20 / 700);
  });
});

describe("text highlights", () => {
  const para = "The mitochondria is the powerhouse of the cell. It makes ATP.";
  it("finds a highlight inside a paragraph", () => {
    expect(textHighlightRange(para, "powerhouse  of the cell")).toEqual([para.indexOf("powerhouse"), para.indexOf("powerhouse") + "powerhouse of the cell".length]);
  });
  it("handles highlights spanning paragraphs", () => {
    expect(textHighlightRange(para, `Intro text. ${para} Next paragraph`)).toEqual([0, para.length]);
    const r = textHighlightRange(para, "It makes ATP. Then glucose is used");
    expect(r).toEqual([para.indexOf("It makes"), para.length]);
    const r2 = textHighlightRange(para, "earlier words. The mitochondria is");
    expect(r2).toEqual([0, "The mitochondria is".length]);
    expect(textHighlightRange(para, "nothing like this here")).toBeNull();
  });
  it("merges overlapping ranges", () => {
    expect(mergeRanges([[5, 10], [0, 3], [8, 12]])).toEqual([[0, 3], [5, 12]]);
  });
});

describe("suggestions and layout", () => {
  it("builds starter questions from headings", () => {
    const q = suggestedQuestions("Cell biology.pdf", ["Cell biology", "Page 2", "The cell membrane", "The cell membrane", null, "Mitosis"]);
    expect(q[0]).toBe("What are the main ideas in Cell biology?");
    expect(q[1]).toContain("The cell membrane");
    expect(q[2]).toContain("Mitosis");
    expect(q.length).toBeGreaterThanOrEqual(3);
    expect(q.length).toBeLessThanOrEqual(4);
    expect(suggestedQuestions("Notes", []).length).toBe(3);
  });
  it("clamps the panel width", () => {
    expect(clampLearnWidth("90")).toBe(68);
    expect(clampLearnWidth(10)).toBe(28);
    expect(clampLearnWidth("x")).toBe(45);
  });
  it("finds the current page", () => {
    const pages = [
      { pageNo: 1, top: -900, bottom: -10 },
      { pageNo: 2, top: 0, bottom: 900 },
      { pageNo: 3, top: 910, bottom: 1800 },
    ];
    expect(currentPageFrom(pages, 0, 800)).toBe(2);
    expect(currentPageFrom([], 0, 800)).toBeNull();
  });
  it("reads saved tabs safely", () => {
    expect(parseTabs(null)).toEqual({ tabs: [], active: null });
    expect(parseTabs("{bad")).toEqual({ tabs: [], active: null });
    const raw = JSON.stringify({
      tabs: [{ type: "chat", key: "a", chatId: null, title: "New chat" }, { type: "set", key: "b", setId: "s1", kind: "quiz", title: "Quiz" }, { type: "weird", key: "c" }],
      active: "zzz",
    });
    const t = parseTabs(raw);
    expect(t.tabs.map((x) => x.key)).toEqual(["a", "b"]);
    expect(t.active).toBe("a");
  });
});
