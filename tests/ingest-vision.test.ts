import { describe, expect, it, vi } from "vitest";
import {
  askVision,
  envVisionTarget,
  imageMimeOf,
  mapLimit,
  markdownParagraphs,
  pageParts,
  PAGES_PER_PART,
  scanPrompt,
  splitByPageMarkers,
  transcribePhoto,
  transcribeScan,
  VisionReadError,
  visionTargetFor,
  type VisionTarget,
} from "@/lib/ingest/vision";
import type { ProviderConfig } from "@/lib/ai/provider";
import type { ParsedPage } from "@/lib/ingest/types";
import { makePdf, TINY_JPEG } from "./ingest-fixtures";
import { openPdfPages } from "@/lib/ingest/pdf-split";
import { pageRuns, SCAN_PARTLY_READ } from "@/lib/ingest/vision";

const gemini: VisionTarget = { transport: "gemini", name: "Google Gemini", baseUrl: "http://vision.test/v1beta", apiKey: "k-123456789", model: "gemini-test" };
const meta = { institutionId: null, purpose: "read_scan" };
const noSleep = async () => {};

function geminiReply(text: string, finishReason = "STOP") {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const pagesOf = (n: number): ParsedPage[] => Array.from({ length: n }, (_, i) => ({ pageNo: i + 1, width: 612, height: 792, paragraphs: [] }));

/** A fake Gemini that answers each "pages A to B" request with one marked page each, minus `skip`. */
function scanner(skip: Set<number> = new Set(), calls: { from: number; to: number; body: Record<string, unknown> }[] = []) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const prompt: string = body.contents[0].parts[1].text;
    const [, a, b] = /pages (\d+) to (\d+)/.exec(prompt)!;
    calls.push({ from: Number(a), to: Number(b), body });
    let text = "";
    for (let n = Number(a); n <= Number(b); n++) if (!skip.has(n)) text += `=== Page ${n} ===\n# Topic ${n}\nThe words on page ${n} are about cells and energy.\n\n`;
    return geminiReply(text);
  }) as unknown as typeof fetch;
}

describe("photo types", () => {
  it("knows JPEG, PNG and WebP by their first bytes, and nothing else", () => {
    expect(imageMimeOf(TINY_JPEG)).toBe("image/jpeg");
    expect(imageMimeOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(imageMimeOf(new Uint8Array(Buffer.from("RIFF\x10\x00\x00\x00WEBPVP8 ", "latin1")))).toBe("image/webp");
    expect(imageMimeOf(new Uint8Array(Buffer.from("%PDF-1.4")))).toBeNull();
    expect(imageMimeOf(new Uint8Array(Buffer.from("RIFF\x10\x00\x00\x00WAVEfmt ", "latin1")))).toBeNull();
    expect(imageMimeOf(new Uint8Array([0xff]))).toBeNull();
  });
});

describe("page markers", () => {
  it("splits a transcription by page and drops what comes before the first marker", () => {
    const pages = splitByPageMarkers("Here you go:\n=== Page 1 ===\nFirst page.\n\n=== Page 2 ===\n\nSecond page.\n=== Page 3 ===\n[blank page]");
    expect([...pages.entries()]).toEqual([
      [1, "First page."],
      [2, "Second page."],
      [3, "[blank page]"],
    ]);
  });
  it("copes with fences and other marker styles, and keeps the longer reading of a repeated page", () => {
    const pages = splitByPageMarkers("```markdown\n## Page 4\nshort\n**Page 5**\nfive\n=== Page 4 ===\nthe longer reading\n```");
    expect(pages.get(4)).toBe("the longer reading");
    expect(pages.get(5)).toBe("five");
  });
  it("leaves a line that only mentions a page inside a sentence alone", () => {
    expect(splitByPageMarkers("=== Page 1 ===\nSee Page 7 for more.").get(1)).toBe("See Page 7 for more.");
  });
  it("asks for an exact range, every page marked, by its place in the file", () => {
    const p = scanPrompt(16, 30, 45);
    expect(p).toContain("pages 16 to 30");
    expect(p).toContain('"=== Page N ==="');
    expect(p).toMatch(/markdown table/);
    expect(p).toMatch(/LaTeX/);
    expect(p).toMatch(/Never guess/);
  });
});

describe("markdown to paragraphs", () => {
  it("keeps headings, tables and formula blocks, and drops blank-page notes", () => {
    const paras = markdownParagraphs(
      "# Cells\n\nAll living things\nare made of cells.\n\n| Part | Job |\n|---|---|\n| Nucleus | Holds DNA |\n\n$$\nE = mc^2\n$$\n\n- one\n- two\n\n[blank page]",
    );
    expect(paras.map((p) => [p.heading, p.text])).toEqual([
      [true, "Cells"],
      [false, "All living things are made of cells."],
      [false, "| Part | Job |\n|---|---|\n| Nucleus | Holds DNA |"],
      [false, "$$\nE = mc^2\n$$"],
      [false, "- one"],
      [false, "- two"],
    ]);
    expect(paras.every((p) => p.rects.length === 0)).toBe(true);
  });
  it("splits a long table into parts that each repeat its header", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `| Row ${i} | some words in this cell for the row number ${i} |`);
    const paras = markdownParagraphs(["| Item | Notes |", "|---|---|", ...rows].join("\n"));
    expect(paras.length).toBeGreaterThan(1);
    for (const p of paras) expect(p.text.startsWith("| Item | Notes |\n|---|---|\n| Row")).toBe(true);
    expect(paras.map((p) => p.text.split("\n").length - 2).reduce((a, b) => a + b, 0)).toBe(40);
  });
  it("keeps a one-line $$ formula", () => {
    expect(markdownParagraphs("$$a^2 + b^2 = c^2$$")).toEqual([{ text: "$$a^2 + b^2 = c^2$$", heading: false, rects: [] }]);
  });
});

describe("which model reads pictures", () => {
  const inst = (over: Partial<ProviderConfig>): ProviderConfig => ({
    source: "institution",
    name: "Own",
    baseUrl: "https://api.example.org/v1",
    apiKey: "key-abcdefgh",
    models: [],
    defaultModel: "m1",
    embeddingModel: null,
    ...over,
  });
  it("uses the server's Gemini from its settings", () => {
    expect(envVisionTarget({})).toBeNull();
    expect(envVisionTarget({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gem-a, gem-b" })).toMatchObject({ transport: "gemini", model: "gem-a", baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
    expect(envVisionTarget({ GEMINI_API_KEY: "g", GEMINI_VISION_MODEL: "gem-v", GEMINI_TTS_BASE_URL: "http://localhost:4020/v1beta/" })).toMatchObject({ model: "gem-v", baseUrl: "http://localhost:4020/v1beta" });
  });
  it("keeps an institution's files with its own provider, and never sends them to DeepSeek", () => {
    expect(visionTargetFor(inst({}), { GEMINI_API_KEY: "server" })).toMatchObject({ transport: "openai", model: "m1" });
    expect(visionTargetFor(inst({ baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", defaultModel: "gemini-x" }), {})).toMatchObject({ transport: "gemini", apiKey: "key-abcdefgh", model: "gemini-x" });
    expect(visionTargetFor(inst({ baseUrl: "https://api.deepseek.com" }), { GEMINI_API_KEY: "server" })).toBeNull();
  });
  it("on the server default (DeepSeek for text) reads pictures with Gemini, and with nothing that can see says so", () => {
    const deepseek = { ...inst({ baseUrl: "https://api.deepseek.com" }), source: "environment" as const, deepseek: true };
    expect(visionTargetFor(deepseek, { GEMINI_API_KEY: "server" })).toMatchObject({ transport: "gemini", apiKey: "server" });
    expect(visionTargetFor(deepseek, {})).toBeNull();
    expect(visionTargetFor(null, {})).toBeNull();
  });
});

describe("asking the model", () => {
  it("sends the file inline to Gemini's generateContent and counts the tokens", async () => {
    const f = vi.fn(async () => geminiReply("# Notes\n\nHello")) as unknown as typeof fetch;
    const log = vi.fn(async () => {});
    const a = await askVision(gemini, meta, { mime: "image/png", bytes: new Uint8Array([1, 2, 3]) }, "prompt", { deadline: Date.now() + 60_000, fetch: f, logUsage: log });
    expect(a).toMatchObject({ text: "# Notes\n\nHello", truncated: false, promptTokens: 1000, completionTokens: 200 });
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe("http://vision.test/v1beta/models/gemini-test:generateContent");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k-123456789");
    const body = JSON.parse(String(init.body));
    expect(body.contents[0].parts[0]).toEqual({ inline_data: { mime_type: "image/png", data: "AQID" } });
    expect(log).toHaveBeenCalledWith(meta, expect.objectContaining({ provider: "Google Gemini", model: "gemini-test", ok: true, usage: { prompt_tokens: 1000, completion_tokens: 200 } }));
  });
  it("waits as long as a per-minute limit asks, then tries again", async () => {
    let n = 0;
    const f = vi.fn(async () =>
      n++ === 0
        ? new Response(JSON.stringify({ error: { details: [{ retryDelay: "7s" }] } }), { status: 429 })
        : geminiReply("ok"),
    ) as unknown as typeof fetch;
    const sleep = vi.fn(async (_ms: number) => {});
    const log = vi.fn(async (_m: unknown, _r: { ok: boolean }) => {});
    const a = await askVision(gemini, meta, { mime: "image/jpeg", bytes: TINY_JPEG }, "p", { deadline: Date.now() + 60_000, fetch: f, sleep, logUsage: log });
    expect(a.text).toBe("ok");
    expect(sleep).toHaveBeenCalledWith(7000);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][1]).toMatchObject({ ok: false });
  });
  it("gives up at once on a daily limit or a refused key, with a final plain message", async () => {
    const daily = vi.fn(async () => new Response('{"error":{"details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}', { status: 429 })) as unknown as typeof fetch;
    await expect(askVision(gemini, meta, { mime: "image/jpeg", bytes: TINY_JPEG }, "p", { deadline: Date.now() + 60_000, fetch: daily, sleep: noSleep })).rejects.toThrow(/daily limit/);
    const refused = vi.fn(async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
    const err = await askVision(gemini, meta, { mime: "image/jpeg", bytes: TINY_JPEG }, "p", { deadline: Date.now() + 60_000, fetch: refused, sleep: noSleep }).catch((e) => e);
    expect(err).toBeInstanceOf(VisionReadError);
    expect(err.message).not.toContain("k-123456789");
    expect(refused).toHaveBeenCalledTimes(1);
  });
  it("tries a busy model three times, then fails in a way the job retries later", async () => {
    const busy = vi.fn(async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    const err = await askVision(gemini, meta, { mime: "image/jpeg", bytes: TINY_JPEG }, "p", { deadline: Date.now() + 60_000, fetch: busy, sleep: noSleep }).catch((e) => e);
    expect(busy).toHaveBeenCalledTimes(3);
    expect(err).not.toBeInstanceOf(VisionReadError);
    expect(err.message).toMatch(/try again/);
  });
});

describe("photos", () => {
  it("reads one photo into paragraphs, a table and a formula kept", async () => {
    const f = vi.fn(async () => geminiReply("```\n# Osmosis\n\nWater moves across a membrane.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n$$\\pi = iMRT$$\n```")) as unknown as typeof fetch;
    const paras = await transcribePhoto(gemini, meta, { mime: "image/jpeg", bytes: TINY_JPEG }, { fetch: f });
    expect(paras.map((p) => p.text)).toEqual(["Osmosis", "Water moves across a membrane.", "| A | B |\n|---|---|\n| 1 | 2 |", "$$\\pi = iMRT$$"]);
    expect(JSON.parse(String((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body)).contents[0].parts[1].text).toMatch(/Never guess/);
  });
  it("refuses a photo too big to send", async () => {
    await expect(transcribePhoto(gemini, meta, { mime: "image/jpeg", bytes: new Uint8Array(15 * 1024 * 1024) })).rejects.toBeInstanceOf(VisionReadError);
  });
});

describe("scanned PDFs", () => {
  it("reads in parts of PAGES_PER_PART pages and keeps every page's number", async () => {
    const calls: { from: number; to: number; body: Record<string, unknown> }[] = [];
    const pages = await transcribeScan(gemini, meta, new Uint8Array([0x25, 0x50, 0x44, 0x46]), pagesOf(40), { fetch: scanner(new Set(), calls) });
    expect(pageParts(40)).toEqual([[1, 15], [16, 30], [31, 40]]);
    expect(calls.map((c) => [c.from, c.to]).sort((a, b) => a[0] - b[0])).toEqual(pageParts(40));
    expect(pages).toHaveLength(40);
    for (const p of pages) {
      expect(p.width).toBe(612);
      expect(p.paragraphs[0]).toMatchObject({ heading: true, text: `Topic ${p.pageNo}` });
      expect(p.paragraphs[1].text).toContain(`page ${p.pageNo}`);
    }
    expect((calls[0].body as { contents: { parts: { inline_data?: { mime_type: string } }[] }[] }).contents[0].parts[0].inline_data?.mime_type).toBe("application/pdf");
  });
  it("asks once more for pages a part left out", async () => {
    const calls: { from: number; to: number; body: Record<string, unknown> }[] = [];
    let first = true;
    const skip = new Set([14, 15]);
    const base = scanner(skip, calls);
    const f = vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
      const r = await (base as unknown as (u: string | URL | Request, i?: RequestInit) => Promise<Response>)(u, init);
      if (first && calls.length >= 2) {
        first = false;
        skip.clear();
      }
      return r;
    }) as unknown as typeof fetch;
    const pages = await transcribeScan(gemini, meta, new Uint8Array(4), pagesOf(PAGES_PER_PART + 5), { fetch: f });
    expect(calls.some((c) => c.from === 14 && c.to === 15)).toBe(true);
    expect(pages[13].paragraphs.length).toBeGreaterThan(0);
    expect(pages[14].paragraphs.length).toBeGreaterThan(0);
  });
  it("says plainly when a scan is too long or no words were found", async () => {
    await expect(transcribeScan(gemini, meta, new Uint8Array(4), pagesOf(301))).rejects.toThrow(/up to 300 pages/);
    const empty = vi.fn(async () => geminiReply("I can't see any text.")) as unknown as typeof fetch;
    await expect(transcribeScan(gemini, meta, new Uint8Array(4), pagesOf(2), { fetch: empty })).rejects.toBeInstanceOf(VisionReadError);
  });
});

/** A scan whose pages say which page they are, so a test can tell which pages a request carried. */
const numberedScan = (n: number) => makePdf(Array.from({ length: n }, (_, i) => [`Scan page ${i + 1}`]));

/**
 * A fake Gemini that reads the pages it was sent out of the PDF in the request and answers each by its place in
 * that PDF (as asked). `fail` may answer a request instead, by the page numbers it carried.
 */
function partScanner(fail: (pages: number[], call: number) => Response | null = () => null) {
  const sent: number[][] = [];
  const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const pdf = Buffer.from(body.contents[0].parts[0].inline_data.data, "base64");
    const carried = [...pdf.toString("latin1").matchAll(/\(Scan page (\d+)\)/g)].map((m) => Number(m[1]));
    expect(openPdfPages(new Uint8Array(pdf))!.pageCount).toBe(carried.length);
    sent.push(carried);
    const failed = fail(carried, sent.length);
    if (failed) return failed;
    return geminiReply(carried.map((n, i) => `=== Page ${i + 1} ===\nThe words of scan page ${n}.\n\n`).join(""));
  }) as unknown as typeof fetch;
  return { f, sent };
}

const status = (code: number) => new Response("{}", { status: code, headers: { "content-type": "application/json" } });

describe("scanned PDFs sent part by part", () => {
  it("sends each request only its own pages and puts every answer on the right page", async () => {
    const { f, sent } = partScanner();
    const pages = await transcribeScan(gemini, meta, numberedScan(40), pagesOf(40), { fetch: f, sleep: noSleep });
    expect(sent.map((s) => s.length).sort((a, b) => b - a)).toEqual([15, 15, 10]);
    expect(sent.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    for (const p of pages) expect(p.paragraphs[0].text).toBe(`The words of scan page ${p.pageNo}.`);
  });

  it("keeps the other parts when one fails, and reads that part's pages again in smaller parts", async () => {
    let failedOnce = false;
    const { f, sent } = partScanner((carried) => {
      if (carried.includes(20) && !failedOnce) {
        failedOnce = true;
        return status(400);
      }
      return null;
    });
    const pages = await transcribeScan(gemini, meta, numberedScan(40), pagesOf(40), { fetch: f, sleep: noSleep });
    expect(pages.every((p) => p.paragraphs.length === 1)).toBe(true);
    // 3 first parts, then pages 16-30 again in parts of at most 8.
    expect(sent.slice(3).map((s) => [s[0], s[s.length - 1]])).toEqual([
      [16, 23],
      [24, 30],
    ]);
  });

  it("stops every request when one says nothing else can be read (a refused key)", async () => {
    const { f, sent } = partScanner(() => status(401));
    await expect(transcribeScan(gemini, meta, numberedScan(300), pagesOf(300), { fetch: f, sleep: noSleep })).rejects.toThrow(/refused its key/);
    // 20 parts of 15, 7 at a time: the first answers stop the rest from being sent.
    expect(sent.length).toBeLessThanOrEqual(7);
  });

  it("doesn't ask again for pages read on an earlier try, and hands over each part's pages to keep", async () => {
    const { f, sent } = partScanner();
    const kept: Record<string, string> = {};
    for (let n = 1; n <= 15; n++) kept[n] = `Kept page ${n}.`;
    const saved: Record<string, string> = {};
    const pages = await transcribeScan(gemini, meta, numberedScan(20), pagesOf(20), { fetch: f, sleep: noSleep, kept, onPages: (p) => void Object.assign(saved, p) });
    expect(sent).toEqual([[16, 17, 18, 19, 20]]);
    expect(pages[0].paragraphs[0].text).toBe("Kept page 1.");
    expect(pages[19].paragraphs[0].text).toBe("The words of scan page 20.");
    expect(Object.keys(saved).map(Number).sort((a, b) => a - b)).toEqual([16, 17, 18, 19, 20]);
  });

  it("leaves pages that keep failing to a later try of the job, or blank on its last try", async () => {
    const busyFor = (n: number) => (carried: number[]) => (carried.includes(n) ? status(503) : null);
    await expect(transcribeScan(gemini, meta, numberedScan(20), pagesOf(20), { fetch: partScanner(busyFor(18)).f, sleep: noSleep })).rejects.toThrow(SCAN_PARTLY_READ);
    const pages = await transcribeScan(gemini, meta, numberedScan(20), pagesOf(20), { fetch: partScanner(busyFor(18)).f, sleep: noSleep, lastTry: true });
    expect(pages[17].paragraphs).toEqual([]);
    expect(pages[0].paragraphs[0].text).toBe("The words of scan page 1.");
  });

  it("sends nothing once the job runner's time is nearly up", async () => {
    const { f, sent } = partScanner();
    await expect(transcribeScan(gemini, meta, numberedScan(5), pagesOf(5), { fetch: f, deadline: Date.now() + 2000 })).rejects.toThrow(/took too long/);
    expect(sent).toEqual([]);
  });

  it("groups page numbers into runs", () => {
    expect(pageRuns([9, 3, 4, 5], 2)).toEqual([
      [3, 4],
      [5, 5],
      [9, 9],
    ]);
    expect(pageRuns([], 15)).toEqual([]);
  });
});

describe("mapLimit", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0;
    let most = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, x));
      running--;
      return x * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });
});
