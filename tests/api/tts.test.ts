import { describe, expect, it } from "vitest";
import { Client, registerVerified } from "./helpers";

// The test server runs without a voice key, so it must say so and leave the device voice in charge.
describe("tutor voice endpoints", () => {
  it("signing needs a signed-in user", async () => {
    const r = await new Client().post("/api/tts/sign", { texts: ["Hello."] });
    expect(r.status).toBe(401);
  });

  it("says when no server voice is set up", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    const r = await c.post("/api/tts/sign", { texts: ["Cells make ATP."] });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ enabled: false });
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
