import { describe, expect, it } from "vitest";
import { Client, registerVerified } from "./helpers";

async function myLibrary(c: Client): Promise<string> {
  const spaces = (await c.get("/api/spaces")).body.spaces as { id: string; kind: string }[];
  return spaces.find((s) => s.kind === "personal")!.id;
}

async function waitReady(c: Client, id: string) {
  for (let i = 0; i < 120; i++) {
    const d = (await c.get(`/api/documents/${id}`)).body.document;
    if (d.status === "ready" || d.status === "failed") return d;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("not ready");
}

const PASTED = [
  "0:00", "Plants make their own food through photosynthesis, using the energy in sunlight.",
  "0:20", "They take in carbon dioxide from the air through tiny holes in their leaves called stomata.",
  "0:45", "Water travels up from the roots through the xylem to the leaves.",
  "1:10", "Inside the chloroplasts, chlorophyll absorbs red and blue light and reflects green light.",
].join("\n");

describe("YouTube videos as material", { timeout: 120_000 }, () => {
  it("refuses links that aren't YouTube videos", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const lib = await myLibrary(c);
    const r = await c.post(`/api/spaces/${lib}/documents`, { kind: "video", url: "https://vimeo.com/12345678901" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/YouTube video link/);
  });

  it("with a pasted transcript: keeps the words with their times, plays from YouTube, and cites the moment", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const lib = await myLibrary(c);
    const r = await c.post(`/api/spaces/${lib}/documents`, { kind: "video", url: "https://youtu.be/dQw4w9WgXcQ?si=x", transcript: PASTED });
    expect(r.status).toBe(200);
    const doc = await waitReady(c, r.body.id);
    expect(doc).toMatchObject({ status: "ready", kind: "video", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    const pages = (await c.get(`/api/documents/${r.body.id}/pages`)).body;
    const times = pages.chunks.map((ch: { rects: { t?: number }[] }) => Math.min(...ch.rects.map((x) => x.t ?? Infinity)));
    expect(times.every((t: number) => Number.isFinite(t))).toBe(true);
    expect(pages.chunks.map((ch: { text: string }) => ch.text).join(" ")).toContain("stomata");
    // The kept transcript says where it came from; the video itself is never stored.
    const meta = (await c.get(`/api/documents/${r.body.id}/file`)).body;
    expect(meta).toMatchObject({ videoId: "dQw4w9WgXcQ", source: "pasted" });
    expect(meta.segments).toHaveLength(4);
  });

  it("keeps a title someone typed", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const lib = await myLibrary(c);
    const r = await c.post(`/api/spaces/${lib}/documents`, { kind: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Photosynthesis lecture", transcript: PASTED });
    expect((await waitReady(c, r.body.id)).title).toBe("Photosynthesis lecture");
  });

  // EXPECT_AI=1: a server with GEMINI_API_KEY (the demo model stands in for Gemini watching the video).
  it.runIf(!!process.env.EXPECT_AI)("with only a link: the AI watches the video and writes the transcript, chapters and summary", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const lib = await myLibrary(c);
    const r = await c.post(`/api/spaces/${lib}/documents`, { kind: "video", url: "https://www.youtube.com/watch?v=abcdefghijk" });
    expect(r.status).toBe(200);
    const doc = await waitReady(c, r.body.id);
    expect(doc.status).toBe("ready");
    const pages = (await c.get(`/api/documents/${r.body.id}/pages`)).body;
    expect(pages.chunks.filter((ch: { heading: string | null; text: string }) => ch.heading === ch.text).map((ch: { text: string }) => ch.text)).toEqual([
      "What photosynthesis is",
      "Inside the chloroplast",
      "The equation",
    ]);
    const meta = (await c.get(`/api/documents/${r.body.id}/file`)).body;
    expect(meta).toMatchObject({ source: "gemini", summary: expect.stringMatching(/photosynthesis/) });
    // A cited answer about the video points at the moment in it.
    const chat = (await c.post("/api/chats", { spaceId: lib, documentId: r.body.id })).body.chat;
    const res = await c.post(`/api/chats/${chat.id}/messages`, { content: "Where does photosynthesis happen?" });
    const lines = String(res.body).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const sources = lines.find((l) => l.type === "sources")?.sources ?? [];
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((s: { time?: number }) => typeof s.time === "number")).toBe(true);
  });

  it.skipIf(!!process.env.EXPECT_AI)("without an AI model that can watch videos, asks for the transcript", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const lib = await myLibrary(c);
    const r = await c.post(`/api/spaces/${lib}/documents`, { kind: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/transcript/);
  });
});
