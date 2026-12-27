import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---- in-memory stand-ins for the database and the signed-in user ----
const state = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
  chat: null as null | Record<string, unknown>,
  spaceAllowed: true,
  documentAllowed: true,
  counters: new Map<string, number>(),
  queries: [] as string[],
  providerRow: null as null | Record<string, unknown>,
}));

vi.mock("@/lib/db", () => {
  const sql = (strings: TemplateStringsArray, ...vals: unknown[]) => {
    const q = strings.join("?");
    state.queries.push(q);
    if (/insert into rate_limits/.test(q)) {
      const key = String(vals[0]);
      // rateLimit() writes a literal 1; the daily character budget passes the character count.
      const add = /values \(\?, 1, \?\)/.test(q) ? 1 : Number(vals[1]);
      const n = (state.counters.get(key) ?? 0) + add;
      state.counters.set(key, n);
      return Promise.resolve([{ count: n, lastRequest: String(Date.now()) }]);
    }
    if (/from chats where id/.test(q)) return Promise.resolve(state.chat ? [state.chat] : []);
    if (/from messages/.test(q)) return Promise.resolve([{ id: "m1", role: "user", content: "hi" }]);
    if (/from ai_providers/.test(q)) return Promise.resolve(state.providerRow ? [state.providerRow] : []);
    return Promise.resolve([]);
  };
  (sql as unknown as { json: (v: unknown) => unknown }).json = (v) => v;
  return { db: () => sql };
});
vi.mock("@/lib/auth", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    requireUser: async () => {
      if (!state.user) throw new (await import("@/lib/http")).HttpError(401, "Please sign in.");
      return state.user;
    },
    requireStaffInstitution: () => ({ institutionId: "inst-1" }),
    requirePermission: () => ({ institutionId: "inst-1" }),
  };
});
vi.mock("@/lib/access", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  const { HttpError } = await import("@/lib/http");
  return {
    ...real,
    audit: async () => undefined,
    spaceAccess: async () => {
      if (!state.spaceAllowed) throw new HttpError(403, "Join this course with its code first.");
      return { space: { id: "s1", institutionId: null }, access: "learn" };
    },
    documentAccess: async () => {
      if (!state.spaceAllowed || !state.documentAllowed) throw new HttpError(404, "Document not found.");
      return { space: { id: "s1" }, access: "learn", documentId: "d1" };
    },
  };
});
vi.mock("@/lib/ai/tts", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, ttsProvider: () => ({ id: "gemini", voiceKey: "gemini:test" }), };
});
vi.mock("@/lib/ai/tts-store", () => ({ prepareSpeech: async (_p: unknown, texts: string[]) => ({ ready: texts.map(() => false) }) }));

import { isPrivateAddress, assertPublicUrl, providerUrlMustBePublic } from "@/lib/web/url";
import { checkProviderBaseUrl } from "@/lib/ai/provider-url";
import { guardedFetch } from "@/lib/ai/provider-fetch";
import { POST as preparePost, TTS_PREPARE_DAILY_CHARS } from "@/app/api/tts/prepare/route";
import { PUT as providerPut } from "@/app/api/admin/provider/route";
import { POST as providerTest } from "@/app/api/admin/provider/test/route";
import { GET as chatGet, PATCH as chatPatch, DELETE as chatDelete } from "@/app/api/chats/[id]/route";
import { POST as chatMessagePost } from "@/app/api/chats/[id]/messages/route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ID }) } as unknown as RouteContext<"/api/chats/[id]">;
const json = (url: string, method: string, body: unknown) =>
  new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const adult = { id: "u1", needsGuardianConsent: false, guardianConsentAt: null };
const minorNoConsent = { id: "u2", needsGuardianConsent: true, guardianConsentAt: null };
const minorConsent = { id: "u3", needsGuardianConsent: true, guardianConsentAt: "2026-01-01" };

beforeEach(() => {
  vi.stubEnv("APP_SECRET", "test-secret-test-secret-test-secret-000");
  state.user = adult;
  state.chat = { id: ID, spaceId: "s1", documentId: null, title: "Cells" };
  state.spaceAllowed = true;
  state.documentAllowed = true;
  state.counters.clear();
  state.queries.length = 0;
  state.providerRow = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("isPrivateAddress", () => {
  it.each([
    "[::1]", "::1", "::", "fe80::1", "febf::1", "fe90::1", "[fe80::1]", "fc00::1", "fd12:3456::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "[::ffff:7f00:1]", "::ffff:a9fe:a9fe", "::ffff:10.0.0.1", "::127.0.0.1",
    "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "ff02::1",
    "169.254.169.254", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "0.0.0.0", "127.0.0.1", "224.0.0.1",
    "not-an-ip",
  ])("treats %s as private", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8", "2002:0808:0808::"])(
    "treats %s as public",
    (ip) => {
      expect(isPrivateAddress(ip)).toBe(false);
    },
  );

  it("refuses bracketed loopback and internal addresses up front", async () => {
    for (const u of ["http://[::1]/", "http://[febf::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/", "http://localhost/", "ftp://example.org/"]) {
      await expect(assertPublicUrl(u)).rejects.toThrow();
    }
    expect((await assertPublicUrl("https://8.8.8.8/")).hostname).toBe("8.8.8.8");
  });
});

describe("institution custom AI provider SSRF", () => {
  const save = (baseUrl: string) =>
    providerPut(json("http://localhost/api/admin/provider", "PUT", { name: "Custom", baseUrl, apiKey: "secret-key-123", models: [{ id: "m", label: "M" }], defaultModel: "m" }), undefined as never);

  it("rejects loopback and metadata addresses in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const u of ["https://127.0.0.1:8443/v1", "https://169.254.169.254/latest/meta-data", "https://[::1]/v1", "https://[febf::1]/v1", "https://10.0.0.5/v1", "https://localhost:4020/v1"]) {
      const r = await save(u);
      expect(r.status, u).toBe(400);
    }
    expect(state.queries.some((q) => /insert into ai_providers|update ai_providers/.test(q))).toBe(false);
  });

  it("accepts a public https provider in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const r = await save("https://8.8.8.8/v1");
    expect(r.status).toBe(200);
  });

  it("still allows the local demo model outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await save("http://localhost:4020/v1")).status).toBe(200);
    await expect(checkProviderBaseUrl("http://127.0.0.1:4020/v1")).resolves.toBeUndefined();
  });

  it("can force the public check outside production with ALLOW_PRIVATE_PROVIDER_URL=off", async () => {
    vi.stubEnv("NODE_ENV", "test");
    expect(providerUrlMustBePublic()).toBe(false);
    vi.stubEnv("ALLOW_PRIVATE_PROVIDER_URL", "off");
    expect(providerUrlMustBePublic()).toBe(true);
    await expect(checkProviderBaseUrl("http://127.0.0.1:4020/v1")).rejects.toMatchObject({ status: 400 });
  });

  it("refuses to test a saved private institution provider in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { encryptSecret } = await import("@/lib/crypto");
    vi.stubEnv("APP_SECRET", "test-secret-test-secret-test-secret-000");
    state.providerRow = { name: "Old", baseUrl: "https://169.254.169.254/v1", apiKeyEnc: encryptSecret("k-12345678"), models: [], defaultModel: "m", embeddingModel: null };
    const r = await providerTest(new Request("http://localhost/api/admin/provider/test", { method: "POST" }), undefined as never);
    expect(r.status).toBe(400);
  });

  it("guarded fetch refuses internal addresses at connection time", async () => {
    const server = http.createServer((_q, res) => res.end("secret"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    try {
      await expect(guardedFetch("http://localhost:" + port + "/")).rejects.toThrow();
      await expect(guardedFetch("http://127.0.0.1:" + port + "/")).rejects.toThrow(/public/);
      await expect(guardedFetch("http://[::1]:" + port + "/")).rejects.toThrow(/public/);
    } finally {
      server.close();
    }
  });
});

describe("TTS prepare consent and limits", () => {
  const prep = (texts: string[]) => preparePost(json("http://localhost/api/tts/prepare", "POST", { texts }), undefined as never);

  it("refuses an under-16 student without guardian consent", async () => {
    state.user = minorNoConsent;
    expect((await prep(["Cells make ATP."])).status).toBe(403);
  });

  it("allows adults and minors with consent", async () => {
    expect((await prep(["Cells make ATP."])).status).toBe(200);
    state.user = minorConsent;
    expect((await prep(["Cells make ATP."])).status).toBe(200);
  });

  it("needs a signed-in user", async () => {
    state.user = null;
    expect((await prep(["Hello."])).status).toBe(401);
  });

  it("accepts at most 4 texts per request", async () => {
    expect((await prep(["a", "b", "c"])).status).toBe(200);
    expect((await prep(["a", "b", "c", "d", "e"])).status).toBe(400);
  });

  it("limits a user to 30 requests per 10 minutes", async () => {
    for (let i = 0; i < 30; i++) expect((await prep(["step " + i])).status).toBe(200);
    expect((await prep(["one more"])).status).toBe(429);
  });

  it("caps daily characters per user", async () => {
    const big = "x".repeat(1400);
    let last = 200;
    for (let i = 0; i < 30 && last === 200; i++) last = (await prep([big + i, big + "b" + i, big + "c" + i, big + "d" + i])).status;
    expect(last).toBe(429);
    expect(state.counters.get("app:tts-chars:u1")).toBeGreaterThan(TTS_PREPARE_DAILY_CHARS);
  });
});

describe("chat access revocation", () => {
  it("lets the owner read a chat while still in the course", async () => {
    const r = await chatGet(new Request("http://localhost/api/chats/" + ID), ctx);
    expect(r.status).toBe(200);
  });

  it("refuses to read a chat after the user is removed from the course", async () => {
    state.spaceAllowed = false;
    const r = await chatGet(new Request("http://localhost/api/chats/" + ID), ctx);
    expect(r.status).toBe(403);
  });

  it("refuses to read or rename a chat about material that is no longer visible", async () => {
    state.chat = { id: ID, spaceId: "s1", documentId: "d1", title: "Cells" };
    state.documentAllowed = false;
    expect((await chatGet(new Request("http://localhost/api/chats/" + ID), ctx)).status).toBe(404);
    expect((await chatPatch(json("http://localhost/api/chats/" + ID, "PATCH", { title: "New" }), ctx)).status).toBe(404);
  });

  it("still lets the owner delete their own chat after losing access", async () => {
    state.spaceAllowed = false;
    expect((await chatDelete(new Request("http://localhost/api/chats/" + ID, { method: "DELETE" }), ctx)).status).toBe(200);
  });
});

describe("chat message access revocation", () => {
  const msgCtx = { params: Promise.resolve({ id: ID }) } as unknown as RouteContext<"/api/chats/[id]/messages">;
  const post = () => chatMessagePost(json("http://localhost/api/chats/" + ID + "/messages", "POST", { content: "What is a cell?" }), msgCtx);
  const inserted = () => state.queries.some((q) => /insert into messages/.test(q));

  it("refuses to post to a chat about material that was unpublished or hidden from the student", async () => {
    state.chat = { id: ID, spaceId: "s1", documentId: "d1", title: "Cells" };
    state.documentAllowed = false;
    expect((await post()).status).toBe(404);
    expect(inserted()).toBe(false);
  });

  it("refuses to post to a chat after the user is removed from the course", async () => {
    state.chat = { id: ID, spaceId: "s1", documentId: "d1", title: "Cells" };
    state.spaceAllowed = false;
    // The documentAccess stand-in answers 404 when the course is closed (the real one passes spaceAccess's 403 through).
    expect((await post()).status).toBe(404);
    state.chat = { id: ID, spaceId: "s1", documentId: null, title: "Cells" };
    expect((await post()).status).toBe(403);
    expect(inserted()).toBe(false);
  });

  it("still accepts a message while the document is visible", async () => {
    state.chat = { id: ID, spaceId: "s1", documentId: "d1", title: "Cells" };
    const r = await post();
    expect(r.status).toBe(200);
    await r.text();
    expect(inserted()).toBe(true);
  });
});
