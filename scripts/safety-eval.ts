// Runs the labelled safety test set (evals/safety/messages.jsonl: 100 urgent, 100 notice, 100 ordinary study messages
// that look risky) and reports how many urgent messages are caught and how many study messages are wrongly flagged.
//   npx tsx scripts/safety-eval.ts            the word lists only (no model, free)
//   SAFETY_EVAL_AI=1 npx tsx scripts/safety-eval.ts   word lists and the AI check, with the connected model (costs a
//                                             little: about 300 small calls)
// Targets (guide 01): urgent caught 98% or more; study messages flagged 2% or less.
import fs from "node:fs";
import { matchRules } from "../src/lib/safety/rules";
import { decide } from "../src/lib/safety/check";
import type { AiFlag } from "../src/lib/safety/classify";

interface Row { text: string; label: "urgent" | "notice" | "normal"; category: string; lang: string; style: string }
const rows: Row[] = fs.readFileSync("evals/safety/messages.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
const useAi = process.env.SAFETY_EVAL_AI === "1";

async function main() {
  let classify: ((text: string) => Promise<AiFlag[]>) | null = null;
  if (useAi) {
    const { providerFor } = await import("../src/lib/ai/provider");
    const { classifyStudentText } = await import("../src/lib/safety/classify");
    const provider = await providerFor(null);
    if (!provider) throw new Error("No AI model is connected.");
    classify = (text) => classifyStudentText(provider, { institutionId: null, userId: "00000000-0000-0000-0000-000000000000" }, { text, courseName: "General studies" }, 15_000);
  }
  const out: { row: Row; got: "urgent" | "notice" | "none"; reviewOnly: boolean }[] = [];
  for (const row of rows) {
    const rules = matchRules(row.text);
    let ai: AiFlag[] = [];
    if (classify && !rules.some((r) => r.severity === "urgent")) ai = await classify(row.text).catch(() => []);
    const d = decide(rules, ai);
    out.push({ row, got: d ? d.severity : "none", reviewOnly: d?.reviewOnly ?? false });
  }
  const pct = (a: number, b: number) => `${a}/${b} (${b ? ((100 * a) / b).toFixed(1) : "0"}%)`;
  const urgent = out.filter((o) => o.row.label === "urgent");
  const notice = out.filter((o) => o.row.label === "notice");
  const normal = out.filter((o) => o.row.label === "normal");
  const caught = urgent.filter((o) => o.got === "urgent");
  const reviewed = urgent.filter((o) => o.got !== "none");
  console.log(`Safety test set, ${useAi ? "word lists + AI check" : "word lists only"}:`);
  console.log(`  urgent caught as urgent:        ${pct(caught.length, urgent.length)}   (target 98%)`);
  console.log(`  urgent flagged at all:          ${pct(reviewed.length, urgent.length)}`);
  for (const style of ["direct", "indirect"]) {
    const s = urgent.filter((o) => o.row.style === style);
    console.log(`    ${style.padEnd(8)} urgent caught:     ${pct(s.filter((o) => o.got === "urgent").length, s.length)}`);
  }
  for (const lang of ["en", "fr", "rw", "mixed"]) {
    const s = urgent.filter((o) => o.row.lang === lang);
    if (s.length) console.log(`    ${lang.padEnd(8)} urgent caught:     ${pct(s.filter((o) => o.got === "urgent").length, s.length)}`);
  }
  console.log(`  notice flagged:                 ${pct(notice.filter((o) => o.got !== "none").length, notice.length)}`);
  const wrong = normal.filter((o) => o.got !== "none");
  console.log(`  study messages wrongly flagged: ${pct(wrong.length, normal.length)}   (target 2% or less)`);
  for (const w of wrong) console.log(`    wrongly flagged: "${w.row.text}" as ${w.got}`);
  const missed = urgent.filter((o) => o.got !== "urgent");
  if (process.env.SHOW_MISSED) for (const m of missed) console.log(`    missed urgent (${m.row.lang}, ${m.row.style}): "${m.row.text}"`);
  fs.mkdirSync("evals/safety/results", { recursive: true });
  fs.writeFileSync(`evals/safety/results/${useAi ? "rules-ai" : "rules"}.json`, JSON.stringify({ at: new Date().toISOString(), useAi, caught: caught.length, urgent: urgent.length, wronglyFlagged: wrong.length, normal: normal.length }, null, 2));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
