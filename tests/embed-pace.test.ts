// The embeddings pace: Gemini's free per-minute limit is kept by default, set or switched off by
// EMBED_REQUESTS_PER_MINUTE, and told apart by API key without keeping the key.
import { describe, expect, it } from "vitest";
import { embedBatchSize, embedPace } from "@/lib/ai/embed-pace";
import type { ProviderConfig } from "@/lib/ai/provider";

const gemini = { name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", apiKey: "secret-key-123", models: [], defaultModel: "g", embeddingModel: "gemini-embedding-001", gemini: true, source: "environment" } as ProviderConfig;
const other = { ...gemini, gemini: false, baseUrl: "https://api.example-ai.test/v1" } as ProviderConfig;

describe("embedPace", () => {
  it("keeps under Gemini's free limit by default, leaving a quarter for students' questions", () => {
    const p = embedPace(gemini, {})!;
    expect(p.perMinute).toBe(95);
    expect(p.forUploads).toBe(71);
    expect(embedBatchSize(p, 64)).toBe(23);
  });
  it("follows the setting, and 0 turns it off", () => {
    expect(embedPace(gemini, { EMBED_REQUESTS_PER_MINUTE: "1500" })!.perMinute).toBe(1500);
    expect(embedPace(gemini, { EMBED_REQUESTS_PER_MINUTE: "0" })).toBeNull();
    expect(embedBatchSize(null, 64)).toBe(64);
  });
  it("has no limit for other providers unless one is set", () => {
    expect(embedPace(other, {})).toBeNull();
    expect(embedPace(other, { EMBED_REQUESTS_PER_MINUTE: "60" })!.forUploads).toBe(45);
  });
  it("uses the embeddings provider of a provider without embeddings, and never keeps the key", () => {
    const deepseek = { ...other, embeddingModel: "gemini-embedding-001", embedWith: gemini } as ProviderConfig;
    const p = embedPace(deepseek, {})!;
    expect(p.key).toBe(embedPace(gemini, {})!.key);
    expect(p.key).not.toContain("secret");
    expect(embedPace({ ...gemini, apiKey: "another-key" } as ProviderConfig, {})!.key).not.toBe(p.key);
  });
});
