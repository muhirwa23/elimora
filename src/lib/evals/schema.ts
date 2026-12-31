import { db } from "../db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0016, kept equal to db/migrations/0016_eval_runs.sql (a test checks). */
export const EVAL_RUNS_SQL = `-- Runs of the cited-answer test set from the team console (/platform/evals). Each case's result is stored under its
-- id in results, so a run can be filled one question per request and a repeated question replaces its result.
create table if not exists eval_runs (
  id uuid primary key default gen_random_uuid(),
  started_by uuid references users(id) on delete set null,
  model text,
  set_names text[] not null default '{}',
  cases int not null default 0,
  results jsonb not null default '{}'::jsonb,
  score jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists eval_runs_created_idx on eval_runs (created_at desc);
`;

/**
 * Applies migration 0016 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Every statement in it is idempotent ("if not exists").
 */
export function ensureEvalSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ runs: string | null }[]>`select to_regclass('eval_runs')::text as runs`;
    if (row?.runs) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547016)`;
      await tx.unsafe(EVAL_RUNS_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
