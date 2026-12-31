"use client";
// The Algojua team's view of the AI behind the app: how many requests, how fast chat answers start and finish,
// how often a call fails or falls back, and what the AI costs per active student against the builder guide's targets.
import { useState, type ReactNode } from "react";
import { Activity } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { Badge, Button, Card, EmptyState, ErrorNote, Spinner, cn } from "@/components/ui";

type RangeKey = "7d" | "30d" | "term";
const RANGE_LABEL: Record<RangeKey, string> = { "7d": "7 days", "30d": "30 days", term: "This term (120 days)" };

interface PerStudent {
  group: "school" | "university" | "other" | "all";
  students: number; costUsd: number | null; partial: boolean; perStudentUsd: number | null; perTermUsd: number | null;
  perTermRwf: number | null; targetRwf: number | null; onTarget: boolean | null;
}
interface Report {
  range: { key: RangeKey; days: number };
  prices: { configured: boolean; invalid: boolean };
  usdRwf: number | null;
  totals: { requests: number; promptTokens: number; completionTokens: number; costUsd: number | null; unpriced: number; errors: number; fallbacks: number; errorRate: number | null; fallbackRate: number | null };
  rows: { model: string; purpose: string; requests: number; promptTokens: number; completionTokens: number; costUsd: number | null; unpriced: number; errors: number; fallbacks: number }[];
  chatSpeed: { samples: number; firstToken: { median: number | null; p90: number | null }; total: { median: number | null; p90: number | null } };
  perStudent: PerStudent[];
  timingsCapped: boolean;
}

const GROUP_LABEL: Record<PerStudent["group"], string> = {
  school: "Secondary schools (per term)",
  university: "Universities (per semester)",
  other: "Other learners",
  all: "Everyone",
};

const num = (n: number) => Math.round(n).toLocaleString("en-US");
const pct = (r: number | null) => (r === null ? "—" : `${(r * 100).toFixed(r > 0 && r < 0.01 ? 2 : 1)}%`);
const secs = (ms: number | null) => (ms === null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
function dollars(v: number | null): string {
  if (v === null) return "—";
  if (v === 0) return "$0";
  return v < 1 ? `$${v.toPrecision(2)}` : `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}
const francs = (v: number | null) => (v === null ? "—" : `RWF ${num(v)}`);

export default function AiUsageConsole() {
  const [range, setRange] = useState<RangeKey>("30d");
  const { data, error, isLoading, mutate } = useApi<Report>(`/api/platform/ai-usage?range=${range}`);

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold">AI usage</h1>
          <p className="text-[14px] text-muted">How fast the AI answers, how often it fails, and what it costs. Counts only: no questions or answers are kept here.</p>
        </div>
        <div className="inline-flex rounded-xl bg-sage p-1" role="group" aria-label="Period">
          {(Object.keys(RANGE_LABEL) as RangeKey[]).map((k) => (
            <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)}
              className={cn("min-h-11 rounded-lg px-3 text-[13px] font-semibold transition sm:min-h-9", range === k ? "bg-paper text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>
              {RANGE_LABEL[k]}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="space-y-3">
          <ErrorNote>Couldn&apos;t load AI usage. {error.message}</ErrorNote>
          <Button size="lg" variant="outline" onClick={() => void mutate()}>Try again</Button>
        </div>
      ) : !data || isLoading ? (
        <Spinner />
      ) : data.totals.requests === 0 ? (
        <EmptyState icon={<Activity className="size-5" />} title="No AI requests in this period">
          Once students and lecturers use the tutor, requests, speed and cost show here.
        </EmptyState>
      ) : (
        <ReportView data={data} />
      )}
    </div>
  );
}

function ReportView({ data }: { data: Report }) {
  const { totals, chatSpeed } = data;
  return (
    <div className="space-y-5">
      <Notes data={data} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Requests" value={num(totals.requests)} />
        <Stat label="Tokens sent / received" value={`${num(totals.promptTokens)} / ${num(totals.completionTokens)}`} />
        <Stat label="AI cost" value={dollars(totals.costUsd)} hint={totals.unpriced ? `${num(totals.unpriced)} requests without a price` : undefined} />
        <Stat label="Failed" value={pct(totals.errorRate)} hint={`${num(totals.errors)} requests`} tone={totals.errorRate !== null && totals.errorRate > 0.05 ? "coral" : undefined} />
        <Stat label="Used a backup model" value={pct(totals.fallbackRate)} hint={`${num(totals.fallbacks)} requests`} />
      </div>

      <Card className="p-5">
        <h2 className="text-[17px] font-bold">Chat answer speed</h2>
        {chatSpeed.samples === 0 ? (
          <p className="mt-2 text-[14px] text-muted">No timed chat answers in this period yet.</p>
        ) : (
          <>
            <p className="mb-3 text-[13px] text-muted">
              From {num(chatSpeed.samples)} answers{data.timingsCapped ? " (the newest ones)" : ""}. Half of answers are faster than the middle figure; 9 in 10 are faster than the slow figure.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <SpeedRow label="First words appear" median={chatSpeed.firstToken.median} p90={chatSpeed.firstToken.p90} />
              <SpeedRow label="Whole answer done" median={chatSpeed.total.median} p90={chatSpeed.total.p90} />
            </div>
          </>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="p-5 pb-3">
          <h2 className="text-[17px] font-bold">AI cost per active student</h2>
          <p className="text-[13px] text-muted">
            All AI cost divided by students who used Algojua in this period. &ldquo;Per term&rdquo; carries this period&apos;s rate over 120 days. Targets: RWF 1,200 per school student per term, RWF 2,400 per university student per semester.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[14px]">
            <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Group</th>
                <th className="px-4 py-2.5 text-right font-semibold">Active students</th>
                <th className="px-4 py-2.5 text-right font-semibold">AI cost</th>
                <th className="px-4 py-2.5 text-right font-semibold">Per student</th>
                <th className="px-4 py-2.5 text-right font-semibold">Per term</th>
                <th className="px-4 py-2.5 text-right font-semibold">Target</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.perStudent.map((g) => (
                <tr key={g.group} className={g.group === "all" ? "font-semibold" : undefined}>
                  <td className="px-4 py-3">{GROUP_LABEL[g.group]}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(g.students)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{dollars(g.costUsd)}{g.partial && g.costUsd !== null ? "+" : ""}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{dollars(g.perStudentUsd)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{data.usdRwf ? francs(g.perTermRwf) : dollars(g.perTermUsd)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{g.targetRwf ? francs(g.targetRwf) : "—"}</td>
                  <td className="px-4 py-3"><TargetBadge g={g} rateSet={data.usdRwf !== null} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <h2 className="p-5 pb-3 text-[17px] font-bold">By model and purpose</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[14px]">
            <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Model</th>
                <th className="px-4 py-2.5 font-semibold">Purpose</th>
                <th className="px-4 py-2.5 text-right font-semibold">Requests</th>
                <th className="px-4 py-2.5 text-right font-semibold">Tokens sent</th>
                <th className="px-4 py-2.5 text-right font-semibold">Tokens received</th>
                <th className="px-4 py-2.5 text-right font-semibold">Cost</th>
                <th className="px-4 py-2.5 text-right font-semibold">Failed</th>
                <th className="px-4 py-2.5 text-right font-semibold">Backup</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((r) => (
                <tr key={`${r.model}|${r.purpose}`} className="hover:bg-cream/40">
                  <td className="px-4 py-3 font-semibold">{r.model}</td>
                  <td className="px-4 py-3 text-ink-3">{r.purpose}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(r.requests)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(r.promptTokens)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(r.completionTokens)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.costUsd === null ? <span className="text-muted">no price</span> : dollars(r.costUsd)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.errors ? <span className="text-coral">{num(r.errors)}</span> : "0"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(r.fallbacks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Notes({ data }: { data: Report }) {
  const notes: ReactNode[] = [];
  if (data.prices.invalid) notes.push("The price setting AI_PRICES_USD_PER_MTOK can't be read, so no cost is shown. Check that it is valid JSON, like {\"model-name\":{\"in\":0.1,\"out\":0.4}}.");
  else if (!data.prices.configured) notes.push("No model prices are set, so cost isn't shown. Add AI_PRICES_USD_PER_MTOK (US dollars per million tokens) in the server settings.");
  else if (data.totals.unpriced > 0) notes.push(`${num(data.totals.unpriced)} requests use a model with no price, so the cost shown is lower than the real cost. Models without a price show "no price" below.`);
  if (data.usdRwf === null) notes.push("The exchange rate isn't set, so costs are in US dollars and can't be compared with the RWF targets. Add USD_RWF in the server settings.");
  if (!notes.length) return null;
  return (
    <div className="space-y-2" role="status">
      {notes.map((n, i) => <p key={i} className="rounded-xl border border-line bg-paper px-4 py-2.5 text-[13px] text-ink-3">{n}</p>)}
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "coral" }) {
  return (
    <Card className="p-4">
      <div className="text-[12px] font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className={cn("mt-1 text-[22px] font-extrabold tabular-nums", tone === "coral" && "text-coral")}>{value}</div>
      {hint && <div className="text-[12px] text-muted">{hint}</div>}
    </Card>
  );
}

function SpeedRow({ label, median, p90 }: { label: string; median: number | null; p90: number | null }) {
  return (
    <div className="rounded-xl bg-cream/60 px-4 py-3">
      <div className="text-[13px] font-semibold text-ink-3">{label}</div>
      <div className="mt-1 flex items-baseline gap-4 tabular-nums">
        <span><span className="text-[22px] font-extrabold">{secs(median)}</span> <span className="text-[12px] text-muted">middle</span></span>
        <span><span className="text-[17px] font-bold">{secs(p90)}</span> <span className="text-[12px] text-muted">slow (9 in 10)</span></span>
      </div>
    </div>
  );
}

function TargetBadge({ g, rateSet }: { g: PerStudent; rateSet: boolean }) {
  if (g.targetRwf === null) return <span className="text-muted">—</span>;
  if (g.students === 0) return <span className="text-[13px] text-muted">No active students</span>;
  if (!rateSet) return <span className="text-[13px] text-muted">Set USD_RWF to compare</span>;
  if (g.onTarget === null) return <span className="text-[13px] text-muted">Some prices missing</span>;
  return g.onTarget ? <Badge tone="mint">Within target</Badge> : <Badge tone="coral">Over target</Badge>;
}
