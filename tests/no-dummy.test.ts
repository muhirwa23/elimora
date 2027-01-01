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

  it("shows no made-up scores, percentages, counts or lab results on the landing page, and describes its illustrations as such", () => {
    const page = fs.readFileSync(path.resolve(__dirname, "../src/app/page.tsx"), "utf8");
    // Only what a visitor reads: drop class names, inline styles and SVG drawing numbers.
    const shown = page
      .replace(/className=("[^"]*"|\{`[^`]*`\})/g, "")
      .replace(/style=\{[^}]*\}\}?/g, "")
      .replace(/<svg[\s\S]*?<\/svg>/g, "");
    const fakes: [RegExp, string][] = [
      [/>\s*\d+\s*<span[^>]*>\s*\/\s*\d+/, "a score like 39/50"],
      [/\d+\s*%\s*</, "a percentage"],
      [/\{\s*\w+\s*\}%/, "a percentage from a list of example values"],
      [/\[\s*"[^"]+",\s*\d+\s*\]/, "an example figure in a list"],
      [/\d{1,3},\d{3}/, "a count like 1,240"],
    ];
    expect(fakes.filter(([re]) => re.test(shown)).map(([, why]) => why)).toEqual([]);
    // Muhirwa, Jan 1: no example lab results with ticks, and no "Illustration" tag on the pictures. The pictures'
    // alt text still says they are illustrations, not screenshots of the app.
    expect(shown).not.toMatch(/✓|sample_mean|=SUM\(/);
    expect(shown).not.toMatch(/>\s*Illustration\s*</);
    const alts = [...page.matchAll(/<img[\s\S]*?alt="([^"]*)"/g)].map((m) => m[1]);
    expect(alts.length).toBeGreaterThanOrEqual(5);
    for (const alt of alts.filter((a) => a !== "")) expect(alt).toMatch(/^Illustration of|Algojua/);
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
