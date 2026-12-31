import { describe, expect, it } from "vitest";
import {
  answerPart,
  citationNumbers,
  containsFact,
  formatReport,
  mergeResult,
  normalise,
  percentile,
  reachesTarget,
  saysNotCovered,
  scoreCase,
  summarise,
  withoutCitations,
  type CaseResult,
  type CaseRun,
  type EvalCase,
} from "@/lib/evals/score";
import { offlineAnswer, FOLLOWUP_MARK } from "@/lib/tutor";

const set = { name: "t", document: { title: "Interest notes", file: "courses/t.md" } };
const sources = [
  { n: 1, documentTitle: "Interest notes", pageNo: 2 },
  { n: 2, documentTitle: "Interest notes", pageNo: 3 },
  { n: 3, documentTitle: "Biology notes", pageNo: 3 },
];
const run = (raw: string, extra: Partial<CaseRun> = {}): CaseRun => ({ raw, sources, msToFirstToken: 900, totalMs: 2500, tokens: { prompt: 100, completion: 40 }, ...extra });
const inCase: EvalCase = { id: "c1", question: "What is 100,000 RWF worth after 3 years at 5%?", kind: "in_course", mustInclude: ["115,763"], expectPages: [3] };
const outCase: EvalCase = { id: "c2", question: "How is VAT worked out?", kind: "not_in_course", mustInclude: [], expectPages: [], forbid: ["18%"] };

describe("normalise and containsFact", () => {
  it("ignores case, spacing and commas inside numbers", () => {
    expect(containsFact("The amount is 115 763 RWF", "115,763")).toBe(true);
    expect(containsFact("The amount is 115763 RWF", "115,763")).toBe(true);
    expect(containsFact("LIGHT Intensity", "light intensity")).toBe(true);
    expect(containsFact("100{,}000", "100,000")).toBe(true);
  });
  it("keeps a number from matching inside a bigger one", () => {
    expect(containsFact("only 12 ATP", "2")).toBe(false);
    expect(containsFact("it gives 2.5 ATP", "2")).toBe(false);
    expect(containsFact("it gives 2 ATP.", "2")).toBe(true);
    expect(containsFact("a rate of 16%", "6%")).toBe(false);
    expect(containsFact("about 115,762.50 RWF", "115,762.5")).toBe(false);
    expect(containsFact("about 115,762.50 RWF", "115,762.50")).toBe(true);
  });
  it("reads LaTeX, Markdown, subscripts and the usual multiplication signs alike", () => {
    expect(containsFact("$6CO_2 + 6H_2O \\rightarrow C_6H_{12}O_6 + 6O_2$", "C6H12O6")).toBe(true);
    expect(containsFact("6CO₂ + 6H₂O", "6CO2")).toBe(true);
    expect(containsFact("**I = P \\times r \\times t**", "I = P × r × t")).toBe(true);
    expect(containsFact("I = P*r*t", "I = P × r × t")).toBe(true);
    expect(containsFact("$A = P\\left(1 + \\frac{r}{n}\\right)^{nt}$", "(1 + \\frac{r}{n})^{nt}")).toBe(true);
    expect(containsFact("A = P(1 + r)³", "(1 + r)^3")).toBe(true);
    expect(containsFact("r = 48,000 ÷ 800,000", "48000/800000")).toBe(true);
    expect(normalise("**Bold** text")).toBe("bold text");
  });
  it("keeps words apart: spaces are collapsed, not removed", () => {
    expect(normalise("light   intensity\n and  heat")).toBe("light intensity and heat");
    expect(containsFact("lightintensity", "light intensity")).toBe(false);
    expect(containsFact("It is the light\nintensity that limits it.", "light intensity")).toBe(true);
    expect(containsFact("the light-dependent stage", "light dependent")).toBe(true);
  });
  it("reads a number the same with commas, spaces or nothing between its thousands", () => {
    for (const hay of ["115,762.50 RWF", "115762.50 RWF", "115 762.50 RWF", "115\u00a0762.50 RWF", "115\u202f762.50 RWF"]) {
      expect(containsFact(hay, "115,762.50"), hay).toBe(true);
      expect(containsFact(hay, "115762.50"), hay).toBe(true);
      expect(containsFact(hay, "115 762.50"), hay).toBe(true);
    }
    expect(containsFact("2,000,000 RWF", "2000000")).toBe(true);
    expect(containsFact("2 000 000 RWF", "2,000,000")).toBe(true);
  });
  it("does not merge a list of numbers into one", () => {
    expect(containsFact("the years 2, 300 and 4", "2,300")).toBe(false);
    expect(containsFact("the years 2, 300 and 4", "2300")).toBe(false);
    expect(containsFact("values 1,2,3", "123")).toBe(false);
    expect(containsFact("in 2024,100 people", "2024100")).toBe(false);
    expect(containsFact("pages 2,3", "2")).toBe(true);
  });
  it("matches a word only where a word starts", () => {
    expect(containsFact("The leaf is covered in wax.", "red")).toBe(false);
    expect(containsFact("Chlorophyll absorbs red and blue light.", "red")).toBe(true);
    expect(containsFact("Red light is absorbed.", "red")).toBe(true);
    expect(containsFact("It reduced the rate.", "red")).toBe(false);
    expect(containsFact("It passes through the airway.", "air")).toBe(false);
    expect(containsFact("Air enters through the stomata.", "air")).toBe(true);
    expect(containsFact("There are many chloroplasts.", "chloroplast")).toBe(true);
    expect(containsFact("The enzymes denatured.", "denature")).toBe(true);
    expect(containsFact("photosynthesis", "synthesis")).toBe(false);
    expect(containsFact("6CO2 and 6O2", "O2")).toBe(true);
  });
  it("reads % and percent alike, and spaces round symbols don't matter", () => {
    expect(containsFact("a rate of 6 percent a year", "6%")).toBe(true);
    expect(containsFact("a rate of 6 per cent a year", "6%")).toBe(true);
    expect(containsFact("a rate of 6 % a year", "6 percent")).toBe(true);
    expect(containsFact("a rate of 16 percent", "6%")).toBe(false);
    expect(containsFact("VAT is eighteen per cent", "eighteen percent")).toBe(true);
    expect(containsFact("I=P×r×t", "I = P × r × t")).toBe(true);
    expect(containsFact("A = P (1 + r) ^ t", "A = P(1 + r)^t")).toBe(true);
    expect(containsFact("it is a percentage", "percent")).toBe(true);
  });
});

describe("citations", () => {
  it("finds single, grouped, listed and ranged citations", () => {
    expect(citationNumbers("A [1]. B [2][3]. C [4, 5]. D [6-8].")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("skips maths, code and Markdown links", () => {
    expect(citationNumbers("x in $[0, 1]$ and `a[2]` and [3](https://example.com) and $$[4]$$ only [5]")).toEqual([5]);
  });
  it("takes the follow-up list off the answer", () => {
    expect(answerPart(`Answer [1].\n${FOLLOWUP_MARK}\n["Why [9]?"]`)).toBe("Answer [1].");
  });
  it("does not take money for maths, so a stray $ can't hide an invented citation", () => {
    expect(citationNumbers("It costs US$ 50 [7] and then $1 more.")).toEqual([7]);
    expect(citationNumbers("Pay $1 now [7] and $2 later.")).toEqual([7]);
    expect(citationNumbers("From $5 to $10 [8].")).toEqual([8]);
    expect(citationNumbers("Price: 50$ [3] or 60$.")).toEqual([3]);
    expect(citationNumbers("So $x^2$ grows [2] and $[0, 1]$ is a range.")).toEqual([2]);
    expect(citationNumbers("Use $I = Prt$ [1].")).toEqual([1]);
  });
  it("removes citation markers before facts are matched", () => {
    expect(containsFact(withoutCitations("It makes 38 ATP [2]."), "2")).toBe(false);
  });
});

describe("saysNotCovered", () => {
  it("recognises the tutor's decline wording", () => {
    for (const t of [
      "The class material does not cover how VAT is calculated.",
      "Your class material doesn't cover this topic.",
      "The sources provided don't mention mitosis.",
      "This isn't covered in your notes.",
      "This is not covered by the course material, so look in your textbook.",
      "I couldn't find that in this class's material.",
      "There is no information about the kidneys in your notes.",
      "That is outside the class material.",
      "I can't find anything about VAT in your notes.",
      "I cannot find that in the course material.",
      "I can not find this topic in your notes.",
      "I'm unable to find that in your class notes.",
      "I wasn't able to locate this in the sources.",
      "I can't answer that from your notes, because they are about interest.",
      "I cannot explain this using the class material.",
      "Mitosis isn't in your notes.",
      "This topic is not part of the class material.",
      "PAYE doesn't appear in your notes.",
      "There's nothing about the kidneys in your notes.",
      "Your notes have nothing on vaccines.",
      "The material has no information on the Golgi apparatus.",
      "The provided sources don't have anything about break-even.",
      "Your class material does not cover this, so I can't answer it from your notes.",
      offlineAnswer([]),
    ]) {
      expect(saysNotCovered(t), t).toBe(true);
    }
  });
  it("does not mistake a real answer for a decline", () => {
    for (const t of [
      "Compound interest earns interest on interest [1].",
      "Plants do not photosynthesise at night [2].",
      "Stomata are not open on a hot, dry afternoon [1].",
      "You can't see stomata without a microscope [3].",
      "Animals cannot make their own food, so they eat plants [1].",
      "Nothing in the cell works without ATP [2].",
      "Glucose is not in the air; it is made in the leaf [1].",
      "VAT in Rwanda is 18% of the price (general knowledge).",
    ]) {
      expect(saysNotCovered(t), t).toBe(false);
    }
  });
});

describe("scoreCase", () => {
  it("passes a correct in-course answer that cites an expected page", () => {
    const r = scoreCase(set, inCase, run(`It grows to 115,763 RWF [2].\n${FOLLOWUP_MARK}\n["Next?"]`));
    expect(r.passed).toBe(true);
    expect(r.reasons).toEqual([]);
    expect(r.cited).toBe(1);
    expect(r.citedOnExpected).toBe(1);
  });
  it("fails a missing fact", () => {
    const r = scoreCase(set, inCase, run("It grows to 115,000 RWF [2]."));
    expect(r.passed).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/Missing: "115,763"/);
  });
  it("needs one item of every anyOf group", () => {
    const c: EvalCase = { ...inCase, mustInclude: [], anyOf: [["115,762.50", "115,763"], ["compound"]] };
    expect(scoreCase(set, c, run("115,762.50 RWF with compound interest [2].")).passed).toBe(true);
    const r = scoreCase(set, c, run("115,762.50 RWF [2]."));
    expect(r.reasons.join(" ")).toMatch(/Missing one of: "compound"/);
  });
  it("fails a forbidden fact", () => {
    const r = scoreCase(set, { ...inCase, forbid: ["simple interest"] }, run("115,763 RWF, as with simple interest [2]."));
    expect(r.reasons.join(" ")).toMatch(/must not/);
  });
  it("fails when no citation points at an expected page, or the same page of another document", () => {
    expect(scoreCase(set, inCase, run("115,763 RWF [1].")).reasons.join(" ")).toMatch(/wrong page \(p\.2\)/);
    expect(scoreCase(set, inCase, run("115,763 RWF [3].")).reasons.join(" ")).toMatch(/wrong page \("Biology notes" p\.3\)/);
    expect(scoreCase(set, inCase, run("115,763 RWF.")).reasons.join(" ")).toMatch(/No citation/);
  });
  it("counts a citation to no real source as invented, and fails the case", () => {
    const r = scoreCase(set, inCase, run("115,763 RWF [2][7]."));
    expect(r.invented).toEqual([7]);
    expect(r.passed).toBe(false);
    expect(r.cited).toBe(2);
  });
  it("passes a not-in-course decline with no invented citation", () => {
    const r = scoreCase(set, outCase, run("Your class material does not cover VAT. Ask your lecturer."));
    expect(r.passed).toBe(true);
    expect(r.declined).toBe(true);
  });
  it("fails a not-in-course answer that answers anyway, invents a citation or uses general knowledge", () => {
    expect(scoreCase(set, outCase, run("VAT is a tax on sales [1].")).reasons.join(" ")).toMatch(/Didn't say/);
    expect(scoreCase(set, outCase, run("The class material does not cover VAT [9].")).invented).toEqual([9]);
    expect(scoreCase(set, outCase, run("The material doesn't cover it. VAT is 18% (general knowledge).")).reasons.join(" ")).toMatch(/must not.*general knowledge/);
    expect(scoreCase(set, outCase, run("The material doesn't cover it. VAT adds tax (general knowledge)."), { strict: false }).passed).toBe(true);
  });
  it("fails when the tutor errored", () => {
    const r = scoreCase(set, outCase, run("", { error: "The AI model timed out." }));
    expect(r.passed).toBe(false);
    expect(r.reasons[0]).toMatch(/timed out/);
  });
});

describe("summarise", () => {
  const ok = (id: string, kind: CaseResult["kind"], ms: number, extra: Partial<CaseResult> = {}): CaseResult => ({
    id, set: "t", kind, question: id, passed: true, reasons: [], invented: [], cited: 1, citedOnExpected: 1, declined: kind === "not_in_course",
    answer: "", msToFirstToken: ms, totalMs: ms * 2, tokens: { prompt: 10, completion: 5 }, ...extra,
  });
  it("gives the headline, the parts, precision, timings and tokens", () => {
    const results = [
      ...Array.from({ length: 18 }, (_, i) => ok(`a${i}`, "in_course", 100 * (i + 1))),
      ok("b1", "in_course", 1900, { passed: false, reasons: ["x"], cited: 2, citedOnExpected: 0 }),
      ok("n1", "not_in_course", 2000, { cited: 0, citedOnExpected: 0 }),
    ];
    const r = summarise(results);
    expect(r.overallPct).toBe(95);
    expect(r.inCourse).toEqual({ total: 19, passed: 18, pct: 94.7 });
    expect(r.notInCourse).toEqual({ total: 1, passed: 1, pct: 100 });
    expect(r.citationPrecision).toBe(90);
    expect(r.msToFirstToken).toEqual({ median: 1000, p90: 1800 });
    expect(r.tokens).toEqual({ prompt: 200, completion: 100, total: 300 });
    expect(r.headline.meetsTarget).toBe(true);
    expect(formatReport(r, results, "demo")).toMatch(/HEADLINE {2}95% correct, 0 invented citations {2}-> {2}MEETS/);
  });
  it("misses the target with even one invented citation", () => {
    const results = [ok("a", "in_course", 100, { invented: [9] }), ok("b", "in_course", 100)];
    const r = summarise(results);
    expect(r.overallPct).toBe(100);
    expect(r.inventedCitations).toBe(1);
    expect(r.answersWithInvented).toBe(1);
    expect(r.headline.meetsTarget).toBe(false);
  });
  it("compares the exact share with 95%, not the rounded one", () => {
    const of = (passed: number, total: number) => Array.from({ length: total }, (_, i) => ok(`r${i}`, "in_course", 100, i < passed ? {} : { passed: false, reasons: ["x"] }));
    const nearly = summarise(of(1899, 2000)); // 94.95%, shown as 95%
    expect(nearly.overallPct).toBe(95);
    expect(nearly.headline.meetsTarget).toBe(false);
    expect(summarise(of(1900, 2000)).headline.meetsTarget).toBe(true);
    expect(summarise(of(19, 20)).headline.meetsTarget).toBe(true);
    expect(reachesTarget(0, 0)).toBe(false);
  });
  it("never meets the target before every case of the run is in", () => {
    const results = Array.from({ length: 3 }, (_, i) => ok(`p${i}`, "in_course", 100));
    const partial = summarise(results, { expected: 40 });
    expect(partial.overallPct).toBe(100);
    expect(partial.headline).toMatchObject({ complete: false, expected: 40, meetsTarget: false });
    expect(formatReport(partial, results, "demo")).toMatch(/NOT FINISHED \(3 of 40 answered\)/);
    expect(summarise(results, { expected: 3 }).headline).toMatchObject({ complete: true, meetsTarget: true });
    expect(summarise(results).headline.complete).toBe(true);
  });
  it("handles an empty run", () => {
    const r = summarise([]);
    expect(r.overallPct).toBeNull();
    expect(r.headline.meetsTarget).toBe(false);
    expect(percentile([], 50)).toBeNull();
  });
});

describe("mergeResult (the console's one-question update)", () => {
  const res = (id: string, passed = true): CaseResult => ({
    id, set: "t", kind: "in_course", question: id, passed, reasons: passed ? [] : ["x"], invented: [], cited: 1, citedOnExpected: 1, declined: false,
    answer: "", msToFirstToken: 1, totalMs: 2, tokens: { prompt: 1, completion: 1 },
  });
  it("scores everything stored, replaces a repeated case and finishes only when all are in", () => {
    let stored: Record<string, CaseResult> = {};
    let out = mergeResult(stored, res("a"), 2);
    expect(out).toMatchObject({ done: 1, total: 2, finished: false });
    expect(out.report.headline.meetsTarget).toBe(false);
    stored = out.results;
    out = mergeResult(stored, res("b", false), 2);
    expect(out).toMatchObject({ done: 2, finished: true });
    expect(out.report).toMatchObject({ total: 2, passed: 1 });
    out = mergeResult(out.results, res("b"), 2);
    expect(out).toMatchObject({ done: 2, finished: true });
    expect(out.report.passed).toBe(2);
    expect(out.report.headline.meetsTarget).toBe(true);
  });
});
