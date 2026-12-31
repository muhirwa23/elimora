import { describe, expect, it } from "vitest";
import { embedRetryWait, looksScanned, MIN_TEXT_CHARS, photoTitle } from "@/lib/ingest";
import { parsePdf } from "@/lib/ingest/pdf";
import { chunkPages } from "@/lib/ingest/chunk";
import type { ParsedPage } from "@/lib/ingest/types";
import { bookPages, makePdf } from "./ingest-fixtures";

const page = (pageNo: number, ...texts: string[]): ParsedPage => ({ pageNo, width: 612, height: 792, paragraphs: texts.map((text) => ({ text, heading: false, rects: [] })) });

describe("telling a scan from a PDF with text", () => {
  it("calls a PDF with no text, or only a scanner's stamp on each page, a scan", () => {
    expect(looksScanned([page(1), page(2)])).toBe(true);
    expect(looksScanned(Array.from({ length: 10 }, (_, i) => page(i + 1, "Scanned with CamScanner")))).toBe(true);
    expect(looksScanned([page(1, "x".repeat(MIN_TEXT_CHARS - 1))])).toBe(true);
    expect(looksScanned([])).toBe(false);
  });
  it("leaves a real text PDF alone, even with a few picture-only pages", () => {
    const pages = Array.from({ length: 10 }, (_, i) => (i < 3 ? page(i + 1) : page(i + 1, "A full paragraph of real course text that a student would read. ".repeat(4))));
    expect(looksScanned(pages)).toBe(false);
  });
  it("reads the hand-made fixtures the way a real PDF reads", async () => {
    const text = await parsePdf(makePdf(bookPages(3), "Biology Book"));
    expect(text.title).toBe("Biology Book");
    expect(text.pages).toHaveLength(3);
    expect(text.pages[1].paragraphs[0]).toMatchObject({ heading: true, text: "Chapter 2: respiration" });
    expect(looksScanned(text.pages)).toBe(false);
    expect(chunkPages(text.pages).every((c) => c.rects.length > 0)).toBe(true);
    const scan = await parsePdf(makePdf([null, null, null]));
    expect(scan.pages).toHaveLength(3);
    expect(scan.pages[0]).toMatchObject({ width: 612, height: 792 });
    expect(looksScanned(scan.pages)).toBe(true);
  });
});

describe("reading a PDF leaves its bytes alone", () => {
  it("keeps the caller's bytes (pdf.js takes over the buffer it is given), so a scan can still be sent to the AI", async () => {
    const bytes = makePdf([null, null]);
    const size = bytes.byteLength;
    await parsePdf(bytes);
    expect(bytes.byteLength).toBe(size);
  });
});

describe("a photo's title", () => {
  it("uses the first heading, else the first words of the notes, never a table or a formula", () => {
    expect(photoTitle([{ text: "Osmosis", heading: true }, { text: "Water moves", heading: false }])).toBe("Osmosis");
    expect(photoTitle([{ text: "| a | b |", heading: false }, { text: "Water moves from a dilute solution to a concentrated one across a membrane", heading: false }])).toBe(
      "Water moves from a dilute solution to a…",
    );
    expect(photoTitle([{ text: "$$x$$", heading: false }])).toBeUndefined();
  });
});

describe("waiting for a busy embeddings model", () => {
  const headers = (v: string | null) => ({ get: (k: string) => (k === "retry-after" ? v : null) });
  it("waits as long as a per-minute limit asks, or a minute, and not for a daily limit", () => {
    expect(embedRetryWait({ status: 429, headers: headers("12"), message: "429" })).toBe(12_000);
    expect(embedRetryWait({ status: 429, message: '429 [{"retryDelay":"33s"}]' })).toBe(33_000);
    expect(embedRetryWait({ status: 429, message: "Please retry in 4.2s." })).toBe(4200);
    expect(embedRetryWait({ status: 429, message: "Resource has been exhausted" })).toBe(60_000);
    expect(embedRetryWait({ status: 429, message: "EmbedContentRequestsPerDayPerProject" })).toBeNull();
  });
  it("waits a little for a busy or unreachable model, and never for a refused key", () => {
    expect(embedRetryWait({ status: 503, message: "" })).toBe(3000);
    expect(embedRetryWait(new Error("fetch failed"))).toBe(3000);
    expect(embedRetryWait({ status: 401, message: "bad key" })).toBeNull();
    expect(embedRetryWait({ status: 400, message: "bad input" })).toBeNull();
  });
});
