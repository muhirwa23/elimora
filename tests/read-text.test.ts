// Text read from a photo is drawn as markdown: tables and $$ formulas get their own blocks even where the document
// splitter joined them to the text around them with a single line break.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ReadText, readTextMarkdown } from "@/components/workspace/viewer/ReadText";

describe("readTextMarkdown", () => {
  it("separates a table from the text joined after it", () => {
    const md = readTextMarkdown("| Cell | Job |\n| --- | --- |\n| Nucleus | Control |\nThe nucleus is the control centre.");
    expect(md).toBe("| Cell | Job |\n| --- | --- |\n| Nucleus | Control |\n\nThe nucleus is the control centre.");
  });
  it("puts a one-line $$ formula on its own lines so it is drawn centred", () => {
    expect(readTextMarkdown("$$E = mc^2$$\nEnergy and mass.")).toBe("$$\nE = mc^2\n$$\n\nEnergy and mass.");
  });
  it("keeps a $$ block whole on its own", () => {
    expect(readTextMarkdown("Area of a circle:\n$$\nA = \\pi r^2\n$$\nso it grows fast.")).toBe("Area of a circle:\n\n$$\nA = \\pi r^2\n$$\n\nso it grows fast.");
  });
});

describe("ReadText", () => {
  it("draws tables, formulas and symbols instead of their code", () => {
    const html = renderToStaticMarkup(createElement(ReadText, { text: "Speed is $v = \\frac{d}{t}$, and $3 \\times 4 = 12$.\n| Name | Mark |\n| --- | --- |\n| Ana | 12 |" }));
    expect(html).toContain("<table>");
    expect(html).toContain("<td>Ana</td>");
    expect(html).toContain('class="katex"');
    expect(html).toContain("×");
    // The TeX source stays only in the hidden annotation that screen readers and copying use.
    expect(html.replace(/<annotation[^>]*>.*?<\/annotation>/g, "")).not.toContain("\\times");
    expect(html).not.toMatch(/\|\s*Ana/);
  });
  it("shows a money sign written as \\$ as a plain dollar", () => {
    const html = renderToStaticMarkup(createElement(ReadText, { text: "It costs \\$5 and \\$10." }));
    expect(html).toContain("$5 and $10");
    expect(html).not.toContain('class="katex"');
  });
  it("never passes through HTML from the photo", () => {
    const html = renderToStaticMarkup(createElement(ReadText, { text: 'Note <img src=x onerror="alert(1)"> here' }));
    expect(html).not.toContain("<img");
  });
});

describe("plainSnippet", () => {
  it("turns a table and a formula into one plain line for a tooltip", async () => {
    const { plainSnippet } = await import("@/components/workspace/lib");
    expect(plainSnippet("$$6CO_2 + 6H_2O$$\n| Factor | Effect |\n|---|---|\n| Light | Faster |")).toBe("6CO_2 + 6H_2O Factor · Effect Light · Faster");
    expect(plainSnippet("Plain words stay as they are.")).toBe("Plain words stay as they are.");
  });
});
