import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Every source file the app ships (tests and fixtures excluded). */
function sourceFiles(dir = path.resolve(__dirname, "../src")): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(p) : /\.(tsx?|css)$/.test(e.name) ? [p] : [];
  });
}

describe("no dummy content in the app", () => {
  const files = sourceFiles().map((f) => ({ f: path.relative(process.cwd(), f), text: fs.readFileSync(f, "utf8") }));

  it("ships no test models, sample figures or made-up addresses", () => {
    const banned: [RegExp, string][] = [
      [/localhost:40(10|20)|demo-llm|mock-llm|demo-key/, "a test AI model"],
      [/\blorem ipsum\b|\bdummy\b/i, "placeholder text"],
      [/1,240|1,500|"873"/, "the old sample portal figures"],
      [/algojua\.local|example\.com/, "a made-up address"],
      [/Sample view|sample notes and answers/i, "a sample label"],
    ];
    // An input's placeholder hint ("https://api.example.com/v1") shows the format and is not data.
    const shipped = (text: string) => text.split("\n").filter((l) => !/placeholder=/.test(l)).join("\n");
    const hits = files.flatMap(({ f, text }) => banned.filter(([re]) => re.test(shipped(text))).map(([, why]) => `${f}: ${why}`));
    expect(hits).toEqual([]);
  });

  it("has no landing-page video recorded with the test model", () => {
    expect(fs.existsSync(path.resolve(__dirname, "../public/media/how-it-works.mp4"))).toBe(false);
  });
});

describe("settings instead of hard-coded values", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("counts days in a configurable time zone, Rwanda's by default", async () => {
    expect((await import("../src/lib/timezone")).APP_TIME_ZONE).toBe("Africa/Kigali");
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_APP_TIME_ZONE", "Africa/Nairobi");
    expect((await import("../src/lib/timezone")).APP_TIME_ZONE).toBe("Africa/Nairobi");
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_APP_TIME_ZONE", "Not/AZone");
    expect((await import("../src/lib/timezone")).APP_TIME_ZONE).toBe("Africa/Kigali");
  });

  it("sends mail from MAIL_FROM, or the SMTP sign-in address, never a made-up one", async () => {
    vi.stubEnv("SMTP_URL", "");
    vi.stubEnv("MAIL_FROM", "");
    vi.stubEnv("SMTP_USER", "school@gmail.com");
    const { mailFrom } = await import("../src/lib/mail");
    expect(mailFrom()).toBe("Algojua <school@gmail.com>");
    vi.stubEnv("MAIL_FROM", "Algojua <hello@algojua.rw>");
    expect(mailFrom()).toBe("Algojua <hello@algojua.rw>");
  });

  it("uses the configured or Vercel address for links, localhost only in development", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("DOMAIN", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "algojua.vercel.app");
    const { appBaseUrl } = await import("../src/lib/base-url");
    expect(appBaseUrl()).toBe("https://algojua.vercel.app");
    vi.stubEnv("BETTER_AUTH_URL", "https://learn.school.rw/");
    expect(appBaseUrl()).toBe("https://learn.school.rw");
  });
});
