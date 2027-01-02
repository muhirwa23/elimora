import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { privacyContact } from "../src/app/privacy/contact";

const root = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const exists = (p: string) => fs.existsSync(path.join(root, p));
const page = read("src/app/privacy/page.tsx");

/** All app source (tsx), to check that a feature the notice names has a screen that calls it. */
function tsxFiles(dir = path.join(root, "src")): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? tsxFiles(p) : e.name.endsWith(".tsx") ? [p] : [];
  });
}
const screens = tsxFiles().map((f) => fs.readFileSync(f, "utf8"));
const someScreenCalls = (endpoint: string) => screens.some((t) => t.includes(endpoint));

describe("privacy notice", () => {
  it("names the AI providers and their countries plainly", () => {
    expect(page).toContain("DeepSeek");
    expect(page).toMatch(/DeepSeek<\/strong>, a company in China/);
    expect(page).toContain("Google");
    expect(page).toMatch(/United States/);
    expect(page).toContain("Frankfurt, Germany");
  });

  it("says at the top that it is a draft for a lawyer to review", () => {
    expect(page).toContain("Draft for review by a lawyer before the pilot.");
    const h1 = page.indexOf("<h1");
    expect(page.indexOf("Draft for review by a lawyer")).toBeGreaterThan(-1);
    expect(page.indexOf("Draft for review by a lawyer")).toBeLessThan(h1);
  });

  it("holds no email address of its own: a contact comes only from PRIVACY_CONTACT_EMAIL", () => {
    const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
    expect(page).not.toMatch(email);
    expect(read("src/app/privacy/contact.ts")).not.toMatch(email);
    expect(page).toContain("privacyContact()");
    expect(page).toContain("ask your school or write to the Algojua team");
  });

  it("only names features that exist in the code", () => {
    const claims: { phrase: RegExp; files: string[]; screen?: string }[] = [
      { phrase: /Download my data/, files: ["src/app/api/me/export/route.ts", "src/lib/privacy/rights.ts"], screen: "/api/me/export" },
      { phrase: /Delete my account/, files: ["src/app/api/me/account/delete/route.ts", "src/lib/privacy/rights.ts"], screen: "/api/me/account/delete" },
      { phrase: /delete what the tutor remembers/, files: ["src/app/api/memory/route.ts", "src/app/app/memory/page.tsx"], screen: "/api/memory?" },
      { phrase: /pause memory/, files: ["src/app/api/memory/route.ts"], screen: "setProfile({ paused" },
      { phrase: /Delete a chat/, files: ["src/app/api/chats/[id]/route.ts"], screen: "/api/chats/${id}`, { method: \"DELETE\" }" },
      { phrase: /written in your school&apos;s activity log/, files: ["src/lib/privacy/access-log.ts"] },
      { phrase: /takes out email\s+addresses, phone numbers/, files: ["src/lib/ai/redact.ts"] },
      { phrase: /text of account emails: cleared after 30 days/, files: ["src/lib/privacy/retention.ts"] },
      { phrase: /Sign-in records: deleted when they expire/, files: ["src/lib/privacy/retention.ts"] },
      { phrase: /Safety checks on messages to the tutor/, files: ["src/lib/safety/check.ts", "src/lib/safety/rules.ts", "src/app/api/chats/[id]/messages/route.ts"], screen: "safety-note" },
      { phrase: /student can appeal once/, files: ["src/app/api/me/safety/appeal/route.ts"], screen: "/api/me/safety/appeal" },
      { phrase: /Writing tasks and the writing coach/, files: ["src/lib/writing/coach.ts", "src/app/api/writing/[taskId]/coach/route.ts"], screen: "/coach`" },
      { phrase: /a copy is kept on their own device/, files: ["src/components/writing/useAutosave.ts"], screen: "loadRestore(initial)" },
      { phrase: /never\s+the pasted text itself/, files: ["src/lib/writing/store.ts"] },
      { phrase: /not an AI-detection score/, files: ["src/components/writing/ProcessRecord.tsx"] },
      { phrase: /Debate practice\./, files: ["src/lib/debate/ai.ts", "src/app/api/debate/[sessionId]/turn/route.ts"], screen: "/turn`" },
      { phrase: /Debate practice: 12 months/, files: ["src/lib/debate/store.ts"] },
    ];
    for (const c of claims) {
      if (!c.phrase.test(page)) continue;
      for (const f of c.files) expect(exists(f), `${c.phrase} needs ${f}`).toBe(true);
      if (c.screen) expect(someScreenCalls(c.screen), `${c.phrase} needs a screen calling ${c.screen}`).toBe(true);
    }
    // The memory-delete claim must be on the page: it is the oldest built right.
    expect(page).toMatch(/delete what the tutor remembers/);
  });

  it("lists only staff views that the code really logs", () => {
    const logged: { phrase: RegExp; file: string; what: string }[] = [
      { phrase: /student&apos;s record/, file: "src/app/api/institution/students/[userId]/route.ts", what: "student profile" },
      { phrase: /written test answers/, file: "src/app/api/attempts/[id]/mark/route.ts", what: "exam answers" },
      { phrase: /handed-in writing/, file: "src/app/api/writing/work/[workId]/route.ts", what: "writing submission" },
      { phrase: /class list and questions/, file: "src/app/api/spaces/[id]/dashboard/route.ts", what: "course questions" },
      { phrase: /next steps/, file: "src/app/api/spaces/[id]/adaptive/route.ts", what: "student next steps" },
      { phrase: /common\s+mistakes/, file: "src/app/api/spaces/[id]/memory/route.ts", what: "class mistakes" },
      { phrase: /test&apos;s results/, file: "src/app/api/exams/[id]/route.ts", what: "test results" },
      { phrase: /course&apos;s results/, file: "src/app/api/institution/courses/[id]/route.ts", what: "course results" },
    ];
    const section = page.slice(page.indexOf("Some staff views are written"), page.indexOf("</p>", page.indexOf("Some staff views are written")));
    expect(section.length).toBeGreaterThan(0);
    for (const l of logged) {
      if (!l.phrase.test(section)) continue;
      const src = read(l.file);
      expect(src, l.file).toContain("logStudentView");
      expect(src, l.file).toContain(`what: "${l.what}"`);
    }
    if (/downloading the student list/.test(section)) expect(read("src/app/api/institution/export/route.ts")).toContain('"report.export"');
    // The notice must not claim that every view is logged.
    expect(page).not.toMatch(/When staff open students&apos; work or progress, this is written/);
  });

  it("keeps the paste text out of the writing record, as the page says", () => {
    const store = read("src/lib/writing/store.ts");
    expect(store).toMatch(/kind: "paste", detail: \{ words: p\.words, preview: String\(p\.preview \?\? ""\)\.slice\(0, 100\), fromOwn/);
    expect(store).not.toMatch(/detail: \{[^}]*text: p\.text/);
    expect(read("src/lib/privacy/rights.ts")).toContain("writing_work w");
  });

  it("says how long safety flags are kept, as the daily clean-up does", () => {
    if (/Flags are kept for 12 months/.test(page)) {
      expect(read("src/lib/safety/upkeep.ts")).toMatch(/FLAG_KEEP_DAYS = 365/);
      expect(read("src/lib/background.ts")).toContain("purgeSafety");
    }
  });

  it("claims only clean-ups that really run", () => {
    expect(read("src/lib/memory/index.ts")).toMatch(/interval '365 days'[\s\S]*interval '180 days'/);
    if (/cleared after 30 days|deleted when they expire/.test(page)) {
      expect(read("src/lib/privacy/retention.ts")).toMatch(/MAIL_KEEP_DAYS = 30/);
      expect(read("src/lib/background.ts")).toContain("purgePersonalData");
    }
    if (/takes out email/.test(page)) {
      const provider = read("src/lib/ai/provider.ts");
      expect(provider).toMatch(/redactMessages\(messages\)/);
      expect(provider).toMatch(/texts\.map\(redactPersonal\)/);
    }
  });

  it("is public and needs no client code of its own", () => {
    expect(page).not.toMatch(/^\s*["']use client["']/m);
    expect(page).not.toMatch(/\buse(State|Effect|Ref)\b|onClick=/);
    expect(read("src/proxy.ts")).not.toMatch(/["']\/privacy/);
  });

  it("is linked from the landing page and the sign-in frame", () => {
    expect(read("src/app/page.tsx")).toContain('href="/privacy"');
    expect(read("src/components/AuthShell.tsx")).toContain('href="/privacy"');
  });
});

describe("privacy contact setting", () => {
  it("shows a configured address and nothing otherwise", () => {
    expect(privacyContact({})).toBeNull();
    expect(privacyContact({ PRIVACY_CONTACT_EMAIL: "  " })).toBeNull();
    expect(privacyContact({ PRIVACY_CONTACT_EMAIL: "not an address" })).toBeNull();
    expect(privacyContact({ PRIVACY_CONTACT_EMAIL: "Team <a@b.rw>" })).toBeNull();
    expect(privacyContact({ PRIVACY_CONTACT_EMAIL: " privacy@school.rw " })).toBe("privacy@school.rw");
  });
});
