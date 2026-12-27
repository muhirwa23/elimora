import { describe, expect, it } from "vitest";
import { classifyOmniboxInput, documentHandoffHref, firstNameOf, learnGreeting, readDocumentHandoff, stripHandoffParams, titleFromText } from "../src/lib/client/omnibox";

describe("classifyOmniboxInput", () => {
  it("treats blank input as empty", () => {
    expect(classifyOmniboxInput("   \n ")).toEqual({ kind: "empty" });
  });

  it("recognises YouTube links in every common form", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=share",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "youtu.be/dQw4w9WgXcQ",
      "www.youtube.com/watch?v=dQw4w9WgXcQ",
    ]) {
      const r = classifyOmniboxInput(url);
      expect(r.kind, url).toBe("youtube");
      if (r.kind === "youtube") expect(r.url.startsWith("https://")).toBe(true);
    }
  });

  it("recognises other web addresses", () => {
    expect(classifyOmniboxInput("https://en.wikipedia.org/wiki/Photosynthesis")).toEqual({ kind: "web", url: "https://en.wikipedia.org/wiki/Photosynthesis" });
    expect(classifyOmniboxInput("  http://example.org/notes ")).toEqual({ kind: "web", url: "http://example.org/notes" });
    const bare = classifyOmniboxInput("en.wikipedia.org/wiki/Cell");
    expect(bare.kind).toBe("web");
  });

  it("keeps questions, topics and notes as text, even when they mention a link", () => {
    for (const text of ["Explain photosynthesis", "What is osmosis?", "Photosynthesis.", "Summarise https://example.org/notes for me", "notes\nhttps://example.org"]) {
      const r = classifyOmniboxInput(text);
      expect(r.kind, text).toBe("text");
    }
  });

  it("does not treat other schemes as web links", () => {
    expect(classifyOmniboxInput("javascript:alert(1)").kind).toBe("text");
  });
});

describe("titleFromText", () => {
  it("uses the first line and trims markdown markers", () => {
    expect(titleFromText("# Week 3 notes\nCells divide by mitosis.")).toBe("Week 3 notes");
  });
  it("shortens long prompts at a word boundary", () => {
    const t = titleFromText("Explain how the light dependent reactions of photosynthesis produce ATP and NADPH in the thylakoid");
    expect(t.length).toBeLessThanOrEqual(61);
    expect(t.endsWith("…")).toBe(true);
    expect(t).not.toMatch(/\s…$/);
  });
  it("falls back when there is nothing usable", () => {
    expect(titleFromText("###")).toBe("My notes");
  });
});

describe("learnGreeting", () => {
  it("uses the first name only", () => {
    expect(learnGreeting("Keza Uwase")).toBe("Time to learn, Keza");
    expect(firstNameOf("  Jean   Bosco ")).toBe("Jean");
  });
  it("falls back when no name is present", () => {
    expect(learnGreeting("")).toBe("Time to learn");
    expect(learnGreeting(null)).toBe("Time to learn");
    expect(learnGreeting("   ")).toBe("Time to learn");
    expect(learnGreeting("someone@example.org")).toBe("Time to learn");
  });
});

describe("documentHandoffHref", () => {
  const params = (href: string) => new URL(href, "https://algojua.example").searchParams;

  it("opens a quick-action tool with the typed text as its focus, never as a chat question", () => {
    const href = documentHandoffHref("doc1", { tool: "quiz", text: "  light reactions & ATP  " });
    const q = params(href);
    expect(href.startsWith("/app/docs/doc1?")).toBe(true);
    expect(q.get("tool")).toBe("quiz");
    expect(q.get("focus")).toBe("light reactions & ATP");
    expect(q.has("ask")).toBe(false);
  });

  it("never puts both tool and ask in the address, for every tool", () => {
    for (const tool of ["summary", "quiz", "flashcards", "whiteboard"] as const) {
      const q = params(documentHandoffHref("doc1", { tool, text: "What is osmosis?" }));
      expect(q.get("tool")).toBe(tool);
      expect(q.has("ask")).toBe(false);
    }
  });

  it("opens just the tool when nothing was typed", () => {
    expect(documentHandoffHref("doc1", { tool: "flashcards", text: "   " })).toBe("/app/docs/doc1?tool=flashcards");
    expect(documentHandoffHref("doc1", { tool: "summary" })).toBe("/app/docs/doc1?tool=summary");
  });

  it("sends a direct submit without a tool to the chat as ?ask=", () => {
    const q = params(documentHandoffHref("doc1", { text: "Explain photosynthesis" }));
    expect(q.get("ask")).toBe("Explain photosynthesis");
    expect(q.has("tool")).toBe(false);
    expect(q.has("focus")).toBe(false);
    expect(documentHandoffHref("doc1", {})).toBe("/app/docs/doc1");
  });

  it("limits focus to what the study-set API accepts and ask to 500 characters", () => {
    const long = "a".repeat(800);
    expect(params(documentHandoffHref("d", { tool: "quiz", text: long })).get("focus")).toHaveLength(200);
    expect(params(documentHandoffHref("d", { text: long })).get("ask")).toHaveLength(500);
  });
});

describe("readDocumentHandoff", () => {
  it("reads a tool and its focus", () => {
    expect(readDocumentHandoff(new URLSearchParams("tool=quiz&focus=cells"))).toEqual({ tool: "quiz", ask: null, focus: "cells", present: true });
  });
  it("lets a tool win over ?ask= so no background chat answer starts", () => {
    const h = readDocumentHandoff(new URLSearchParams("tool=summary&ask=hello"));
    expect(h.tool).toBe("summary");
    expect(h.ask).toBeNull();
  });
  it("keeps ?ask= for a direct question", () => {
    expect(readDocumentHandoff(new URLSearchParams("ask=Why%3F")).ask).toBe("Why?");
  });
  it("ignores unknown tools and a focus without a tool", () => {
    const h = readDocumentHandoff(new URLSearchParams("tool=evil&focus=x&ask=Q"));
    expect(h).toEqual({ tool: null, ask: "Q", focus: null, present: true });
    expect(readDocumentHandoff(new URLSearchParams("page=2")).present).toBe(false);
  });
});

describe("stripHandoffParams", () => {
  it("removes tool, ask and focus and keeps other parameters", () => {
    expect(stripHandoffParams("?page=3&tool=quiz&focus=cells&ask=hi&chunk=9")).toBe("page=3&chunk=9");
    expect(stripHandoffParams("tool=summary&focus=x")).toBe("");
    expect(stripHandoffParams("?ask=hello")).toBe("");
  });
});
