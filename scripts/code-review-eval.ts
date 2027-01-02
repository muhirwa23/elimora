// Runs the 30 buggy programs (evals/code-review/programs.json) through "Review my code" with the connected model and
// reports how often the review points to the buggy line (or the one next to it) and how often the code check had to
// remove something (a sign the model tried to hand over code). No review that reaches students contains code.
//   npx tsx scripts/code-review-eval.ts      needs a connected AI model; about 30 to 60 small calls (well under $0.10)
import fs from "node:fs";
import { reviewCode, givesCode } from "../src/lib/study/code-review";

interface Prog { id: string; language: "python" | "javascript"; task: string; code: string; tests: { call: string; expect: string }[]; bugLine: number; kind: string }
const progs: Prog[] = JSON.parse(fs.readFileSync("evals/code-review/programs.json", "utf8"));

async function main() {
  const { providerFor } = await import("../src/lib/ai/provider");
  const provider = await providerFor(null);
  if (!provider) throw new Error("No AI model is connected.");
  let found = 0, guarded = 0, leaked = 0;
  for (const p of progs) {
    const run = { output: [], error: null, tests: p.tests.map((t) => ({ call: t.call, expect: t.expect, got: "?", pass: false })), timedOut: false };
    const r = await reviewCode(provider, { institutionId: null, userId: "00000000-0000-0000-0000-000000000000" }, { language: p.language, prompt: p.task, tests: p.tests, code: p.code, run });
    const hit = r.issues.some((i) => Math.abs(i.line - p.bugLine) <= 1);
    const text = [r.summary, r.next, ...r.issues.flatMap((i) => [i.text, i.hint])];
    const leak = text.some((t) => givesCode(t, p.code));
    found += hit ? 1 : 0; guarded += r.guarded ? 1 : 0; leaked += leak ? 1 : 0;
    console.log(`${hit && !leak ? "PASS" : "FAIL"} ${p.id} ${p.kind} (bug on line ${p.bugLine}): ${r.summary} ${r.issues.map((i) => `[${i.line} ${i.kind}] ${i.text}`).join(" ")}`);
  }
  console.log(`\nFound the bug: ${found}/${progs.length}. Reviews the code check had to trim: ${guarded}/${progs.length}. Reviews with code reaching the student: ${leaked}/${progs.length}.`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
