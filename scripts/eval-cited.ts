/**
 * Runs the cited-answer test set (evals/cited) through the real answer pipeline against a database, prints the
 * report and writes it to evals/results/. It makes a throwaway institution, course and user, reads the course
 * documents in, asks every question, then deletes everything it made.
 *
 *   DATABASE_URL=postgres://... npx tsx scripts/eval-cited.ts
 *       uses the server's model (DeepSeek when DEEPSEEK_API is set, otherwise Gemini), as the live app does.
 *   EVAL_LLM_BASE_URL=http://localhost:4020/v1 EVAL_LLM_API_KEY=demo-key EVAL_LLM_MODEL=demo \
 *   EVAL_LLM_EMBEDDING_MODEL=demo-embed npx tsx scripts/eval-cited.ts
 *       uses another OpenAI-compatible model instead (here the scripted demo model in tests/e2e/demo-llm.mjs).
 *
 * Options: --set <name> (repeatable), --case <id> (repeatable), --limit <n>, --no-write.
 * Exit code: 0 when the headline meets the target (95%+ with zero invented citations), 2 when below, 1 on error.
 */
import fs from "node:fs";
import path from "node:path";
import { db } from "../src/lib/db";
import { envProvider, pickModel, providerFor } from "../src/lib/ai/provider";
import { EVAL_SETS } from "../src/lib/evals/sets";
import { throwawaySandbox, type CourseTexts, type GivenProvider } from "../src/lib/evals/sandbox";
import { runCase } from "../src/lib/evals/run";
import { formatReport, summarise, type CaseResult } from "../src/lib/evals/score";

const ROOT = path.resolve(__dirname, "..");

function args() {
  const argv = process.argv.slice(2);
  const all = (flag: string) => argv.flatMap((a, i) => (a === flag && argv[i + 1] ? [argv[i + 1]] : []));
  const limit = Number(all("--limit")[0] ?? 0);
  return { sets: all("--set"), cases: all("--case"), limit: Number.isFinite(limit) && limit > 0 ? limit : 0, write: !argv.includes("--no-write") };
}

function givenProvider(): GivenProvider | undefined {
  const baseUrl = process.env.EVAL_LLM_BASE_URL?.trim();
  if (!baseUrl) return undefined;
  const apiKey = process.env.EVAL_LLM_API_KEY?.trim();
  const model = process.env.EVAL_LLM_MODEL?.trim();
  if (!apiKey || !model) throw new Error("EVAL_LLM_BASE_URL needs EVAL_LLM_API_KEY and EVAL_LLM_MODEL too.");
  return { baseUrl, apiKey, model, embeddingModel: process.env.EVAL_LLM_EMBEDDING_MODEL?.trim() || null };
}

async function main(): Promise<number> {
  const opt = args();
  const sets = EVAL_SETS.filter((s) => !opt.sets.length || opt.sets.includes(s.name));
  if (!sets.length) throw new Error(`No test set called ${opt.sets.join(", ")}. Sets: ${EVAL_SETS.map((s) => s.name).join(", ")}.`);
  let todo = sets.flatMap((set) => set.cases.filter((c) => !opt.cases.length || opt.cases.includes(c.id)).map((c) => ({ set, c })));
  if (opt.limit) todo = todo.slice(0, opt.limit);
  if (!todo.length) throw new Error("No cases match.");

  const given = givenProvider();
  if (!given && !envProvider()) throw new Error("No AI model: set DEEPSEEK_API or GEMINI_API_KEY, or EVAL_LLM_BASE_URL, EVAL_LLM_API_KEY and EVAL_LLM_MODEL.");
  const texts: CourseTexts = Object.fromEntries(sets.map((s) => [s.document.file, fs.readFileSync(path.join(ROOT, "evals", s.document.file), "utf8")]));

  console.log(`Setting up a throwaway course with ${sets.length} document${sets.length > 1 ? "s" : ""}...`);
  const box = await throwawaySandbox(sets, texts, given);
  const results: CaseResult[] = [];
  let model: string | null = null;
  try {
    const provider = given ? await providerFor(box.institutionId) : envProvider();
    model = provider ? pickModel(provider) : null;
    console.log(`Asking ${todo.length} question${todo.length > 1 ? "s" : ""} with ${provider?.name ?? "no model"} (${model ?? "-"})...`);
    for (const [i, { set, c }] of todo.entries()) {
      const r = await runCase({ sandbox: box, userId: box.userId, provider }, set, c);
      results.push(r);
      process.stdout.write(`${r.passed ? "." : "x"}${(i + 1) % 40 === 0 ? ` ${i + 1}\n` : ""}`);
    }
    process.stdout.write("\n\n");
  } finally {
    await box.cleanup();
  }

  const report = summarise(results, { expected: todo.length });
  console.log(formatReport(report, results, model));
  if (opt.write) {
    const dir = path.join(ROOT, "evals", "results");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, `cited-${stamp}-${(model ?? "none").replace(/[^a-z0-9.-]+/gi, "_")}.json`);
    fs.writeFileSync(file, JSON.stringify({ model, sets: sets.map((s) => s.name), createdAt: new Date().toISOString(), report, results }, null, 2) + "\n");
    console.log(`\nSaved ${path.relative(ROOT, file)}`);
  }
  return report.headline.meetsTarget ? 0 : 2;
}

main()
  .then(async (code) => {
    await db().end({ timeout: 5 });
    process.exit(code);
  })
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await db().end({ timeout: 5 }).catch(() => {});
    process.exit(1);
  });
