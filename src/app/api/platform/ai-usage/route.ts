import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { route } from "@/lib/http";
import {
  RANGES,
  buildReport,
  ensureAiUsageMetricsSchema,
  parseRate,
  priceSettings,
  type RangeKey,
  type StudentGroupRow,
  type UsageGroupRow,
} from "@/lib/ai/metrics";

/** Most chat timings read for the speed figures; past this the newest ones are used. */
const MAX_TIMINGS = 20_000;

/**
 * The Algojua team only (others get 404): AI requests, tokens, cost, chat answer speed, errors, fallbacks and
 * AI cost per active student for the last 7 days, 30 days or this term (120 days). Counts only, never any text.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const param = new URL(req.url).searchParams.get("range") ?? "30d";
  const range: RangeKey = param in RANGES ? (param as RangeKey) : "30d";
  const days = RANGES[range];
  await ensureAiUsageMetricsSchema();
  const sql = db();

  const [groups, timings, students] = await Promise.all([
    sql<UsageGroupRow[]>`
      select model, purpose, count(*)::int as requests,
        coalesce(sum(prompt_tokens), 0)::float8 as prompt_tokens,
        coalesce(sum(completion_tokens), 0)::float8 as completion_tokens,
        sum(cost_usd_micros)::float8 as cost_micros,
        (count(*) filter (where cost_usd_micros is null))::int as unpriced,
        (count(*) filter (where ok = false))::int as errors,
        (count(*) filter (where fallback))::int as fallbacks
      from ai_usage
      where created_at > now() - make_interval(days => ${days})
      group by model, purpose`,
    sql<{ msFirstToken: number | null; msTotal: number | null }[]>`
      select ms_first_token, ms_total from ai_usage
      where purpose = 'chat' and ok is not false and ms_total is not null
        and created_at > now() - make_interval(days => ${days})
      order by created_at desc limit ${MAX_TIMINGS}`,
    // Each call counts for the kind of institution it was made in; a call from a learner's own library counts
    // for the kind of institution where they study. A student is someone with an active student place there.
    sql<StudentGroupRow[]>`
      with own as (
        select distinct on (m.user_id) m.user_id, i.kind
        from memberships m join institutions i on i.id = m.institution_id
        where m.role = 'student' and m.status = 'active'
        order by m.user_id, case i.kind when 'university' then 0 when 'school' then 1 else 2 end
      ), r as (
        select u.user_id, u.cost_usd_micros,
          case coalesce(i.kind, own.kind) when 'school' then 'school' when 'university' then 'university' else 'other' end as kind,
          case when u.institution_id is null then own.user_id is not null
            else exists (select 1 from memberships m where m.user_id = u.user_id and m.institution_id = u.institution_id
              and m.role = 'student' and m.status = 'active') end as student
        from ai_usage u
        left join institutions i on i.id = u.institution_id
        left join own on own.user_id = u.user_id and u.institution_id is null
        where u.created_at > now() - make_interval(days => ${days})
      )
      select kind, count(*)::int as requests, sum(cost_usd_micros)::float8 as cost_micros,
        (count(*) filter (where cost_usd_micros is null))::int as unpriced,
        (count(distinct user_id) filter (where student))::int as students
      from r group by grouping sets ((kind), ())`,
  ]);

  const report = buildReport({
    range,
    groups: groups.map((r) => ({ ...r })),
    timings: timings.map((t) => ({ msFirstToken: t.msFirstToken, msTotal: t.msTotal })),
    students: students.map((r) => ({ ...r })),
    prices: priceSettings(),
    usdRwf: parseRate(process.env.USD_RWF),
  });
  return Response.json({ ...report, timingsCapped: timings.length >= MAX_TIMINGS });
});
