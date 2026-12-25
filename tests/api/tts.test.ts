import { describe, expect, it } from "vitest";
import { BASE, Client, registerVerified } from "./helpers";

// The test server runs without a voice key, so it must say so and leave the device voice in charge.
describe("tutor voice endpoints", () => {
  it("preparing the voice needs a signed-in user", async () => {
    const r = await new Client().post("/api/tts/prepare", { texts: ["Hello."] });
    expect(r.status).toBe(401);
  });

  it.skipIf(!!process.env.EXPECT_AI)("says when no server voice is set up", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const r = await c.post("/api/tts/prepare", { texts: ["Cells make ATP."] });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ enabled: false });
  });

  // EXPECT_AI=1: against a server with a voice (the demo model stands in for Gemini).
  it.runIf(!!process.env.EXPECT_AI)("makes several steps in one go and serves each as small, cacheable MP3", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const texts = [`Step one ${Date.now()}: cells need energy.`, "Step two: mitochondria release it from glucose.", "Step three: that is respiration."];
    const r = await c.post("/api/tts/prepare", { texts });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: true, ready: [true, true, true] });
    for (const u of r.body.urls) {
      const res = await fetch(new URL(u, BASE));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("audio/mpeg");
      expect(res.headers.get("cache-control")).toMatch(/immutable/);
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(500);
      expect(bytes[0]).toBe(0xff);
    }
    // Asking again is answered from what is kept: ready at once.
    const again = await c.post("/api/tts/prepare", { texts });
    expect(again.body.ready).toEqual([true, true, true]);
  });

  it("refuses audio for text it didn't sign", async () => {
    const r = await new Client().get(`/api/tts/audio?v=gemini:x:Iapetus:1&t=${encodeURIComponent("Say anything")}&s=forged`);
    expect(r.status).toBe(403);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

describe("AI health check", () => {
  it("needs a signed-in user", async () => {
    expect((await new Client().get("/api/health/ai")).status).toBe(401);
  });

  // EXPECT_AI=1 runs against a server that has GEMINI_API_KEY (e.g. the demo model); otherwise it must say what's missing.
  it("tests the server's text model, embeddings and voice, and reports no secrets", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const r = await c.get("/api/health/ai");
    expect(r.headers.get("cache-control")).toBe("no-store");
    const raw = JSON.stringify(r.body);
    expect(raw).not.toMatch(/AIza|demo-key|api[_-]?key"/i);
    if (process.env.EXPECT_AI) {
      expect(r.status).toBe(200);
      expect(r.body.text).toMatchObject({ ok: true });
      expect(r.body.voice).toMatchObject({ ok: true });
      expect(r.body.embedding).toMatchObject({ ok: true });
      expect(typeof r.body.voice.ms).toBe("number");
    } else {
      expect(r.status).toBe(503);
      expect(r.body.text.ok).toBe(false);
      expect(r.body.voice.detail).toMatch(/device voice/);
    }
  });
});
