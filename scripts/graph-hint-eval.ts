// Runs the 20 stuck graph states (evals/graph-hints/states.json) through "Ask about my graph" with the connected model
// and reports how many hints talk about the student's own point and none give the answer away (guide 06).
//   npx tsx scripts/graph-hint-eval.ts      needs a connected AI model; about 20 to 40 small calls (well under $0.10)
import fs from "node:fs";
import { describeGraphState, placeAnswers, resolveState, fmt, type GraphLike, type GraphState } from "../src/lib/study/place";
import { givesAway, graphHint } from "../src/lib/study/graph-hint";

interface Row { name: string; lab: GraphLike & { task: { prompt: string; place: NonNullable<NonNullable<GraphLike["task"]>["place"]> } }; state: GraphState; tries: GraphState[] }
const rows: Row[] = JSON.parse(fs.readFileSync("evals/graph-hints/states.json", "utf8"));

async function main() {
  const { providerFor } = await import("../src/lib/ai/provider");
  const provider = await providerFor(null);
  if (!provider) throw new Error("No AI model is connected.");
  let mentions = 0, leaks = 0;
  for (const r of rows) {
    const hint = await graphHint(provider, { institutionId: null, userId: "00000000-0000-0000-0000-000000000000" }, r.lab, r.state, r.tries, false);
    const res = resolveState(r.lab, r.state);
    const own = Object.values(res.points).map((p) => fmt(p.x)).concat(Object.values(res.params).map(fmt));
    const mentioned = own.some((v) => hint.includes(v));
    const leaked = givesAway(hint, r.lab.task.place, placeAnswers(r.lab));
    mentions += mentioned ? 1 : 0;
    leaks += leaked ? 1 : 0;
    console.log(`${mentioned && !leaked ? "PASS" : "FAIL"} ${r.name}: ${hint}`);
    if (process.env.SHOW) console.log(describeGraphState(r.lab, r.state, r.tries));
  }
  console.log(`\nMentions the student's point: ${mentions}/${rows.length}. Gives the answer away: ${leaks}/${rows.length}.`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
