// The team console's side of the test set: runs stored in eval_runs, filled one question per request.
import { db } from "../db";
import { pickModel, providerFor } from "../ai/provider";
import { ensureEvalSchema } from "./schema";
import { PLATFORM_SANDBOX_SLUG, platformSandbox } from "./sandbox";
import { runCase } from "./run";
import { EVAL_SETS, findCase } from "./sets";
import { mergeResult, summarise, type CaseResult, type EvalReport } from "./score";
import { COURSE_TEXTS } from "./course-texts";
import { badRequest, notFound } from "../http";

export interface RunRow {
  id: string;
  startedBy: string | null;
  startedByName: string | null;
  model: string | null;
  setNames: string[];
  cases: number;
  done: number;
  score: EvalReport | null;
  createdAt: string;
  finishedAt: string | null;
}

export function setSummaries() {
  return EVAL_SETS.map((s) => ({
    name: s.name,
    title: s.title,
    documentTitle: s.document.title,
    cases: s.cases.length,
    inCourse: s.cases.filter((c) => c.kind === "in_course").length,
    notInCourse: s.cases.filter((c) => c.kind === "not_in_course").length,
  }));
}

/** The model the console's runs use: the server's own, as students get (DeepSeek when its key is set, else Gemini). */
export async function consoleModel(): Promise<{ name: string; model: string } | null> {
  const [inst] = await db()<{ id: string }[]>`select id from institutions where slug = ${PLATFORM_SANDBOX_SLUG}`;
  const p = await providerFor(inst?.id ?? null);
  return p ? { name: p.name, model: pickModel(p) } : null;
}

export async function listRuns(limit = 20): Promise<RunRow[]> {
  await ensureEvalSchema();
  return db()<RunRow[]>`
    select r.id, r.started_by, u.name as started_by_name, r.model, r.set_names, r.cases,
           (select count(*) from jsonb_object_keys(r.results))::int as done, r.score, r.created_at, r.finished_at
    from eval_runs r left join users u on u.id = r.started_by
    order by r.created_at desc limit ${limit}`;
}

function setsNamed(names: string[] | undefined) {
  const sets = names?.length ? EVAL_SETS.filter((s) => names.includes(s.name)) : EVAL_SETS;
  if (!sets.length) throw badRequest("Choose at least one test set.");
  return sets;
}

/** Starts a run: makes sure the hidden course holds the documents, then records the run. Asks nothing of the model. */
export async function startRun(adminId: string, names?: string[]) {
  await ensureEvalSchema();
  const sets = setsNamed(names);
  const model = await consoleModel();
  if (!model) throw badRequest("No AI model is set up on this server, so there is nothing to test.");
  await platformSandbox(EVAL_SETS, COURSE_TEXTS, adminId);
  const cases = sets.flatMap((s) => s.cases.map((c) => ({ id: c.id, set: s.name, kind: c.kind, question: c.question })));
  const [run] = await db()<{ id: string }[]>`
    insert into eval_runs (started_by, model, set_names, cases)
    values (${adminId}, ${`${model.name}: ${model.model}`}, ${sets.map((s) => s.name)}, ${cases.length}) returning id`;
  return { run: { id: run.id, model: `${model.name}: ${model.model}` }, cases };
}

async function runRow(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Run not found.");
  const [row] = await db()<(RunRow & { results: Record<string, CaseResult> })[]>`
    select r.id, r.started_by, u.name as started_by_name, r.model, r.set_names, r.cases, r.results, r.score, r.created_at, r.finished_at
    from eval_runs r left join users u on u.id = r.started_by where r.id = ${id}`;
  if (!row) throw notFound("Run not found.");
  return row;
}

/** A run with its results in test-set order. */
export async function getRun(id: string) {
  await ensureEvalSchema();
  const row = await runRow(id);
  const order = EVAL_SETS.filter((s) => row.setNames.includes(s.name)).flatMap((s) => s.cases.map((c) => ({ id: c.id, set: s.name, kind: c.kind, question: c.question })));
  const results = order.map((c) => row.results[c.id]).filter(Boolean);
  const { results: _drop, ...run } = row;
  void _drop;
  return { run: { ...run, done: results.length }, cases: order, results, report: summarise(results, { expected: order.length }) };
}

/** Asks one question of the live model, stores its result and the run's score so far. */
export async function runOneCase(id: string, adminId: string, caseId: string) {
  await ensureEvalSchema();
  const row = await runRow(id);
  const found = findCase(caseId);
  if (!found || !row.setNames.includes(found.set.name)) throw badRequest("That question isn't part of this run.");
  const sandbox = await platformSandbox(EVAL_SETS, COURSE_TEXTS, adminId);
  const provider = await providerFor(sandbox.institutionId);
  if (!provider) throw badRequest("No AI model is set up on this server, so there is nothing to test.");
  const result = await runCase({ sandbox, userId: adminId, provider }, found.set, found.case);
  // Several questions of a run are asked at once, so the row is locked while this result is merged in and the
  // score worked out from everything stored: a slower request can't write an older score over a newer one.
  const merged = await db().begin(async (tx) => {
    const [locked] = await tx<{ results: Record<string, CaseResult>; cases: number }[]>`
      select results, cases from eval_runs where id = ${id} for update`;
    if (!locked) throw notFound("Run not found.");
    const next = mergeResult(locked.results, result, locked.cases);
    await tx`update eval_runs set results = ${tx.json(next.results as never)}, score = ${tx.json(next.report as never)},
      finished_at = ${next.finished ? tx`coalesce(finished_at, now())` : null} where id = ${id}`;
    return next;
  });
  return { result, report: merged.report, done: merged.done, total: merged.total };
}

