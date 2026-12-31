// Checks the cited-answer test set itself: the course texts paginate as the cases expect, every in-course case can be
// answered from its expected pages, and no not-in-course case is in fact covered.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePlainText } from "@/lib/ingest/text";
import { EVAL_SETS, allCases, findCase } from "@/lib/evals/sets";
import { containsFact } from "@/lib/evals/score";
import { EVAL_RUNS_SQL } from "@/lib/evals/schema";

const pagesOf = (file: string) => parsePlainText(fs.readFileSync(`evals/${file}`, "utf8")).pages.map((p) => p.paragraphs.map((x) => x.text).join("\n\n"));

describe("migration 0016 at runtime", () => {
  it("matches db/migrations/0016_eval_runs.sql", () => {
    expect(EVAL_RUNS_SQL).toBe(fs.readFileSync("db/migrations/0016_eval_runs.sql", "utf8"));
  });
});

describe("the starter test set", () => {
  it("has two documents of 5-6 pages with at least 40 cases each, 34+ in the course and 6+ outside it", () => {
    const starter = EVAL_SETS.filter((s) => ["photosynthesis-respiration", "simple-compound-interest"].includes(s.name));
    expect(starter).toHaveLength(2);
    for (const set of starter) {
      const pages = pagesOf(set.document.file);
      expect(pages.length, set.name).toBeGreaterThanOrEqual(5);
      expect(pages.length, set.name).toBeLessThanOrEqual(6);
      expect(set.cases.length, set.name).toBeGreaterThanOrEqual(40);
      expect(set.cases.filter((c) => c.kind === "in_course").length, set.name).toBeGreaterThanOrEqual(34);
      expect(set.cases.filter((c) => c.kind === "not_in_course").length, set.name).toBeGreaterThanOrEqual(6);
    }
  });

  it("gives every case a unique id and question", () => {
    const all = allCases();
    expect(new Set(all.map((x) => x.case.id)).size).toBe(all.length);
    expect(new Set(all.map((x) => x.case.question)).size).toBe(all.length);
    expect(findCase("int-15")?.set.name).toBe("simple-compound-interest");
    expect(findCase("nope")).toBeNull();
  });

  it("asks about every page of each document", () => {
    for (const set of EVAL_SETS) {
      const pages = pagesOf(set.document.file).length;
      const asked = new Set(set.cases.flatMap((c) => c.expectPages));
      for (let p = 1; p <= pages; p++) expect(asked.has(p), `${set.name} p.${p}`).toBe(true);
    }
  });

  for (const set of EVAL_SETS) {
    const pages = pagesOf(set.document.file);
    const whole = pages.join("\n\n");
    for (const c of set.cases) {
      if (c.kind === "in_course") {
        it(`${c.id} can be answered from p.${c.expectPages.join(", p.")}`, () => {
          const text = c.expectPages.map((p) => pages[p - 1] ?? "").join("\n\n");
          expect(c.expectPages.every((p) => p >= 1 && p <= pages.length)).toBe(true);
          if (c.evidence) expect(text.toLowerCase()).toContain(c.evidence.toLowerCase());
          for (const m of c.mustInclude) expect(containsFact(text, m), m).toBe(true);
          for (const g of c.anyOf ?? []) expect(g.some((x) => containsFact(text, x)), g.join(" / ")).toBe(true);
          for (const f of c.forbid ?? []) expect(containsFact(text, f), f).toBe(false);
        });
      } else {
        it(`${c.id} is not covered by the course`, () => {
          expect(c.expectPages).toEqual([]);
          expect(c.mustInclude).toEqual([]);
          for (const f of c.forbid ?? []) expect(containsFact(whole, f), f).toBe(false);
        });
      }
    }
  }
});
