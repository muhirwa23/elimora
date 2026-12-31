// Runs one test-set question through the real answer pipeline (src/lib/answer.ts) and scores it.
import { db } from "../db";
import { answerQuestion, allowsOutsideKnowledge } from "../answer";
import { friendlyAiError, type ProviderConfig } from "../ai/provider";
import { scoreCase, type CaseResult, type CaseRun, type EvalCase, type EvalSet } from "./score";
import type { Sandbox } from "./sandbox";

/** AI usage is recorded under this purpose, so test runs never count as student chat. */
export const EVAL_PURPOSE = "eval";

export interface RunContext {
  sandbox: Sandbox;
  /** Who the AI usage is recorded against (the script's throwaway user, or the team member running the console). */
  userId: string;
  provider: ProviderConfig | null;
  model?: string | null;
}

/** Tokens the chat call used, read back from the usage log (the provider records every call there). */
async function tokensSince(ctx: RunContext, since: Date): Promise<{ prompt: number; completion: number }> {
  const [row] = await db()<{ prompt: number; completion: number }[]>`
    select coalesce(sum(prompt_tokens), 0)::int as prompt, coalesce(sum(completion_tokens), 0)::int as completion
    from ai_usage where institution_id = ${ctx.sandbox.institutionId} and user_id = ${ctx.userId}
      and purpose = ${EVAL_PURPOSE} and created_at >= ${since}`;
  return { prompt: row?.prompt ?? 0, completion: row?.completion ?? 0 };
}

export async function runCase(ctx: RunContext, set: EvalSet, c: EvalCase): Promise<CaseResult> {
  // The database's own clock, so the usage rows of this question (and no earlier one) are counted.
  const [{ since }] = await db()<{ since: Date }[]>`select clock_timestamp() as since`;
  const started = Date.now();
  let run: CaseRun;
  try {
    const out = await answerQuestion({
      user: { id: ctx.userId, name: "Student", memberships: [] },
      space: ctx.sandbox.space,
      access: "learn",
      provider: ctx.provider,
      question: c.question,
      history: [],
      model: ctx.model,
      recall: false,
      purpose: EVAL_PURPOSE,
    });
    run = {
      raw: out.raw,
      sources: out.sources.map((s) => ({ n: s.n, documentTitle: s.documentTitle, pageNo: s.pageNo })),
      msToFirstToken: out.timings.msToFirstToken,
      totalMs: out.timings.totalMs,
    };
  } catch (err) {
    run = { raw: "", sources: [], msToFirstToken: null, totalMs: Date.now() - started, error: friendlyAiError(err) };
  }
  run.tokens = await tokensSince(ctx, since).catch(() => ({ prompt: 0, completion: 0 }));
  return scoreCase(set, c, run, { strict: !allowsOutsideKnowledge(ctx.sandbox.space) });
}
