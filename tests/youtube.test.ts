import { describe, expect, it } from "vitest";
import { chunkPages } from "@/lib/ingest/chunk";
import { clock, parseClock, parseGeminiTranscript, parsePastedTranscript, startFromUrl, transcriptToPages, youTubeId } from "@/lib/ingest/youtube";
import { passageTime, sourcesBlock, toSources } from "@/lib/tutor";

describe("YouTube links", () => {
  it("reads the video id from the usual kinds of link", () => {
    for (const u of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ",
    ])
      expect(youTubeId(u), u).toBe("dQw4w9WgXcQ");
  });

  it("refuses anything else", () => {
    for (const u of ["https://vimeo.com/123", "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=short", "javascript:alert(1)", "https://www.youtube.com/@channel"])
      expect(youTubeId(u), u).toBeNull();
  });

  it("reads a start time from a link", () => {
    expect(startFromUrl("https://youtu.be/dQw4w9WgXcQ?t=90")).toBe(90);
    expect(startFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s")).toBe(90);
  });

  it("reads and writes clock times", () => {
    expect(parseClock("0:07")).toBe(7);
    expect(parseClock("12:05")).toBe(725);
    expect(parseClock("1:02:03")).toBe(3723);
    expect(parseClock("words")).toBeNaN();
    expect(clock(3723)).toBe("1:02:03");
    expect(clock(65)).toBe("1:05");
  });
});

describe("pasted transcripts", () => {
  it("reads YouTube's Show transcript panel, with times on their own lines and screen-reader lengths", () => {
    const pasted = "0:00\n0 seconds\nPlants make food\nfrom light.\n0:12\n12 seconds\nThey take in carbon dioxide.\n1:05\n1 minute, 5 seconds\nChlorophyll is green.";
    expect(parsePastedTranscript(pasted)).toEqual([
      { start: 0, text: "Plants make food from light." },
      { start: 12, text: "They take in carbon dioxide." },
      { start: 65, text: "Chlorophyll is green." },
    ]);
  });

  it("reads times at the start of lines", () => {
    expect(parsePastedTranscript("0:03 hello there\n0:09 next part")).toEqual([
      { start: 3, text: "hello there" },
      { start: 9, text: "next part" },
    ]);
  });

  it("accepts plain text without times", () => {
    expect(parsePastedTranscript("Just some words.\nMore words.")).toEqual([{ start: -1, text: "Just some words. More words." }]);
  });
});

describe("Gemini's transcript", () => {
  it("reads the JSON, in a code fence too, and keeps only well-formed parts", () => {
    const t = parseGeminiTranscript(
      "```json\n" +
        JSON.stringify({
          title: "Photosynthesis",
          summary: "About plants.",
          chapters: [{ start: "01:10", title: "Chloroplasts" }, { start: "00:00", title: "Intro" }, { start: "x", title: "bad" }],
          transcript: [{ start: "00:20", text: "Second." }, { start: "00:00", text: "First." }, { start: "00:30", text: "" }],
        }) +
        "\n```",
    );
    expect(t.title).toBe("Photosynthesis");
    expect(t.chapters.map((c) => c.title)).toEqual(["Intro", "Chloroplasts"]);
    expect(t.segments).toEqual([{ start: 0, text: "First." }, { start: 20, text: "Second." }]);
  });

  it("keeps the complete pieces of an answer cut off at the length limit", () => {
    const cut = '{"title":"T","transcript":[{"start":"00:00","text":"One."},{"start":"00:10","text":"Two \\"quoted\\"."},{"start":"00:2';
    expect(parseGeminiTranscript(cut).segments).toEqual([{ start: 0, text: "One." }, { start: 10, text: 'Two "quoted".' }]);
  });
});

describe("a video as pages and paragraphs", () => {
  const segments = Array.from({ length: 40 }, (_, i) => ({ start: i * 15, text: `Sentence number ${i} about cells and energy in the body.` }));

  it("makes a page per chapter, with the chapter as a heading, and every paragraph keeps its start time", () => {
    const pages = transcriptToPages({ chapters: [{ start: 0, title: "Start" }, { start: 300, title: "Middle" }], segments });
    expect(pages).toHaveLength(2);
    expect(pages[0].paragraphs[0]).toMatchObject({ text: "Start", heading: true });
    expect(pages[1].paragraphs[0]).toMatchObject({ text: "Middle", heading: true });
    const times = pages.flatMap((p) => p.paragraphs.map((x) => x.rects[0]?.t));
    expect(times.every((t) => typeof t === "number")).toBe(true);
    expect(times).toEqual([...times].sort((a, b) => a! - b!));
    expect(pages[1].paragraphs[1].rects[0].t).toBe(300);
  });

  it("without chapters, makes a page about every 5 minutes", () => {
    const pages = transcriptToPages({ chapters: [], segments });
    expect(pages.length).toBe(2); // 40 x 15 s = 10 minutes
  });

  it("times survive chunking and reach citations and the model's sources", () => {
    const pages = transcriptToPages({ chapters: [], segments });
    const chunks = chunkPages(pages);
    const second = chunks[1];
    const t = passageTime(second);
    expect(typeof t).toBe("number");
    const passage = { id: 1, documentId: "d", documentTitle: "Cells video", pageNo: second.pageNo, paraNo: second.paraNo, heading: null, text: second.text, rects: second.rects, score: 1 };
    expect(toSources([passage])[0].time).toBe(t);
    expect(sourcesBlock([passage])).toContain(`(Cells video, video, at ${clock(t!)}`);
    // Material that isn't a video keeps its page.
    expect(sourcesBlock([{ ...passage, rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.1 }] }])).toContain("page ");
    expect(toSources([{ ...passage, rects: [] }])[0].time).toBeUndefined();
  });
});

describe("the embedded player", async () => {
  const { embedSrc, playErrorText } = await import("@/components/workspace/viewer/VideoPlayer");
  it("uses the privacy-enhanced domain, the JS API and our origin, and starts at a moment when asked", () => {
    const u = new URL(embedSrc("dQw4w9WgXcQ", 70.6, true, "https://algojua.vercel.app"));
    expect(u.origin).toBe("https://www.youtube-nocookie.com");
    expect(u.pathname).toBe("/embed/dQw4w9WgXcQ");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ enablejsapi: "1", origin: "https://algojua.vercel.app", start: "70", autoplay: "1", playsinline: "1" });
    expect(new URL(embedSrc("dQw4w9WgXcQ", 0, false, "https://x.example")).searchParams.has("start")).toBe(false);
  });
  it("explains YouTube's refusals in plain words", () => {
    expect(playErrorText(150)).toMatch(/inside other sites/);
    expect(playErrorText(100)).toMatch(/removed or made private/);
    expect(playErrorText(5)).toMatch(/couldn't play/);
  });
});
