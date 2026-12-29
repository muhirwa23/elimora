import { db } from "@/lib/db";
import { isStaff, membershipIn, requireUser } from "@/lib/auth";
import { badRequest, forbidden, route } from "@/lib/http";
import { isDropoutInactive } from "@/lib/v4/coaching";

interface BriefQuiz {
  kind: string;
  learners: number;
  avgPercent: number | null;
  passRate: number | null;
}

export interface ImpactBrief {
  institutionId: string;
  institutionName: string;
  generatedAt: string;
  baseline: BriefQuiz;
  transfer: BriefQuiz;
  changePoints: number | null;
  mastery: { practicedWithHelp: number; verifiedSolo: number; learners: number };
  soloTransfer: { interventions: number; solvedFreshSolo: number; rate: number | null };
  dropoutAlerts: number;
  headline: string;
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 10) / 10}%`);

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function renderBriefHtml(b: ImpactBrief): string {
  const row = (label: string, q: BriefQuiz) =>
    `<tr><td>${label}</td><td>${q.learners}</td><td>${pct(q.avgPercent)}</td><td>${pct(q.passRate)}</td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Impact Brief — ${esc(b.institutionName)}</title>
<style>
body{font-family:system-ui,sans-serif;background:#f6f5ed;color:#102b2b;margin:0;padding:32px}
main{max-width:760px;margin:auto;background:#fffefa;border:1px solid #d8dfd5;border-radius:16px;padding:32px}
h1{margin:0 0 4px;font-size:24px} .muted{opacity:.7;font-size:13px}
table{width:100%;border-collapse:collapse;margin:16px 0} td,th{border-bottom:1px solid #d8dfd5;padding:8px;text-align:left}
.kpi{display:inline-block;background:#d5f07b;border-radius:12px;padding:10px 14px;margin:4px 8px 4px 0;font-weight:600}
@media print{body{background:#fff;padding:0} main{border:none}}
</style></head><body><main>
<h1>Principal / Dean Impact Brief</h1>
<p class="muted">${esc(b.institutionName)} · generated ${esc(b.generatedAt.slice(0, 10))} · Algojua Independent Mastery System</p>
<p>${esc(b.headline)}</p>
<table><thead><tr><th>Proctored measure</th><th>Learners</th><th>Average score</th><th>Pass rate (≥70%)</th></tr></thead><tbody>
${row("Week-1 baseline (proctored)", b.baseline)}
${row("Week-6 unseen transfer (proctored)", b.transfer)}
</tbody></table>
<div>
<span class="kpi">Change: ${b.changePoints === null ? "—" : `${b.changePoints > 0 ? "+" : ""}${b.changePoints} pts`}</span>
<span class="kpi">Verified solo: ${b.mastery.verifiedSolo} topic records</span>
<span class="kpi">Practiced with help: ${b.mastery.practicedWithHelp}</span>
<span class="kpi">Fresh-solo after help: ${b.soloTransfer.rate === null ? "—" : pct(b.soloTransfer.rate * 100)}</span>
<span class="kpi">Inactive 10+ days: ${b.dropoutAlerts}</span>
</div>
<p class="muted">Verified solo mastery is granted only by a passed proctored quiz. Home practice is self-tested, not proctored. Spot checks never change grades automatically.</p>
</main></body></html>`;
}

/**
 * GET /api/v4/proctored/impact-brief?institutionId=...&format=html
 * 1-page Principal/Dean Impact Brief: Week-1 baseline vs Week-6 unseen transfer (proctored quizzes),
 * mastery counts, fresh-solo transfer after interventions, and Week-2 dropout alerts. Staff only.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const params = new URL(req.url).searchParams;
  const institutionId = params.get("institutionId");
  if (!institutionId || !/^[0-9a-f-]{36}$/i.test(institutionId)) throw badRequest("institutionId is required.");
  if (!isStaff(membershipIn(user, institutionId))) throw forbidden("Only institution staff can view the impact brief.");
  const sql = db();
  const [inst] = await sql<{ name: string }[]>`select name from institutions where id = ${institutionId}`;

  const byKind = await sql<{ kind: string; learners: number; avgPercent: number | null; passed: number }[]>`
    select q.kind, count(distinct s.user_id)::int as learners,
           avg(case when s.max_score > 0 then 100.0 * s.score / s.max_score end)::float as avg_percent,
           count(*) filter (where s.max_score > 0 and s.score / s.max_score >= 0.7)::int as passed
    from v4_proctored_quizzes q join v4_quiz_scores s on s.quiz_id = q.id
    where q.institution_id = ${institutionId}
    group by q.kind`;
  const pick = (kind: string): BriefQuiz => {
    const r = byKind.find((x) => x.kind === kind);
    if (!r) return { kind, learners: 0, avgPercent: null, passRate: null };
    const total = byKind.length ? r : r;
    void total;
    return {
      kind,
      learners: r.learners,
      avgPercent: r.avgPercent === null ? null : Math.round(r.avgPercent * 10) / 10,
      passRate: r.learners ? null : null,
    };
  };
  const withPass = async (kind: string): Promise<BriefQuiz> => {
    const base = pick(kind);
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from v4_proctored_quizzes q join v4_quiz_scores s on s.quiz_id = q.id
      where q.institution_id = ${institutionId} and q.kind = ${kind}`;
    const passed = byKind.find((x) => x.kind === kind)?.passed ?? 0;
    return { ...base, passRate: n ? Math.round((1000 * passed) / n) / 10 : null };
  };
  const baseline = await withPass("baseline");
  const transfer = await withPass("transfer");

  const [m] = await sql<{ practiced: number; verified: number; learners: number }[]>`
    select count(*) filter (where mr.state = 'practiced_with_help')::int as practiced,
           count(*) filter (where mr.state = 'verified_solo' and mr.solo_verified_at is not null)::int as verified,
           count(distinct mr.user_id)::int as learners
    from mastery_records mr
    join memberships mm on mm.user_id = mr.user_id and mm.institution_id = ${institutionId} and mm.status = 'active'
    where mr.guided_concept_only = false`;

  const [so] = await sql<{ n: number; solved: number }[]>`
    select count(*)::int as n, count(*) filter (where so.solved_fresh_solo)::int as solved
    from solo_outcomes so
    join memberships mm on mm.user_id = so.user_id and mm.institution_id = ${institutionId} and mm.status = 'active'
    where so.topic not like 'prereq\_tuneup:%'`;

  const learners = await sql<{ lastActiveAt: Date | null }[]>`
    select max(mr.last_active_at) as last_active_at
    from memberships mm left join mastery_records mr on mr.user_id = mm.user_id
    where mm.institution_id = ${institutionId} and mm.status = 'active' and mm.role = 'student'
    group by mm.user_id`;
  const now = new Date();
  const dropoutAlerts = learners.filter((l) => l.lastActiveAt && isDropoutInactive(new Date(l.lastActiveAt), now)).length;

  const changePoints =
    baseline.avgPercent !== null && transfer.avgPercent !== null
      ? Math.round((transfer.avgPercent - baseline.avgPercent) * 10) / 10
      : null;
  const headline =
    changePoints === null
      ? "Not enough proctored baseline and transfer results yet to compare Week 1 with Week 6."
      : changePoints > 0
        ? `Proctored unseen-transfer scores are ${changePoints} points above the Week-1 baseline.`
        : changePoints < 0
          ? `Proctored unseen-transfer scores are ${Math.abs(changePoints)} points below the Week-1 baseline.`
          : "Proctored unseen-transfer scores match the Week-1 baseline.";

  const brief: ImpactBrief = {
    institutionId,
    institutionName: inst?.name ?? "Institution",
    generatedAt: now.toISOString(),
    baseline,
    transfer,
    changePoints,
    mastery: { practicedWithHelp: m?.practiced ?? 0, verifiedSolo: m?.verified ?? 0, learners: m?.learners ?? 0 },
    soloTransfer: { interventions: so?.n ?? 0, solvedFreshSolo: so?.solved ?? 0, rate: so?.n ? so.solved / so.n : null },
    dropoutAlerts,
    headline,
  };
  if (params.get("format") === "html") {
    return new Response(renderBriefHtml(brief), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return Response.json({ brief }, { headers: { "Cache-Control": "no-store" } });
});
