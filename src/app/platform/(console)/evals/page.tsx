"use client";
// The Algojua team's answer check: runs the cited-answer test set on the live AI model, one question per request,
// and shows the score as it fills in. A run starts only when someone presses Start.
import { useRef, useState } from "react";
import { CheckCircle2, ClipboardCheck, Play, Square, XCircle } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Badge, Button, Card, EmptyState, ErrorNote, Segmented, Spinner } from "@/components/ui";
import type { CaseResult, EvalReport } from "@/lib/evals/score";

interface SetInfo { name: string; title: string; documentTitle: string; cases: number; inCourse: number; notInCourse: number }
interface RunRow { id: string; startedByName: string | null; model: string | null; setNames: string[]; cases: number; done: number; score: EvalReport | null; createdAt: string; finishedAt: string | null }
interface Overview { sets: SetInfo[]; totalCases: number; model: { name: string; model: string } | null; runs: RunRow[] }
interface CaseInfo { id: string; set: string; kind: "in_course" | "not_in_course"; question: string }
interface RunDetail { run: RunRow; cases: CaseInfo[]; results: CaseResult[]; report: EvalReport }

const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v}%`);
const fmtSecs = (ms: number | null | undefined) => (ms === null || ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function EvalsConsole() {
  const { data, error, mutate } = useApi<Overview>("/api/platform/evals");
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string>("all");
  const [show, setShow] = useState<"failed" | "all">("failed");
  const stop = useRef(false);

  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <Spinner />;

  const sets = chosen === "all" ? data.sets : data.sets.filter((s) => s.name === chosen);
  const count = sets.reduce((n, s) => n + s.cases, 0);

  async function open(id: string) {
    setErr(null);
    try {
      setDetail(await api<RunDetail>(`/api/platform/evals/${id}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  /** Asks the questions of a run that have no result yet, one request each, until done or stopped. */
  async function work(start: RunDetail) {
    stop.current = false;
    setRunning(true);
    setErr(null);
    let cur = start;
    try {
      for (const c of start.cases) {
        if (stop.current) break;
        if (cur.results.some((r) => r.id === c.id)) continue;
        const out = await api<{ result: CaseResult; report: EvalReport; done: number; total: number }>(`/api/platform/evals/${start.run.id}/case`, { body: { caseId: c.id } });
        cur = { ...cur, results: [...cur.results.filter((r) => r.id !== c.id), out.result], report: out.report, run: { ...cur.run, done: out.done, score: out.report } };
        setDetail(cur);
      }
    } catch (e) {
      setErr(`${(e as Error).message} The run is kept: press Continue to ask the remaining questions.`);
    } finally {
      setRunning(false);
      void mutate();
    }
  }

  async function startRun() {
    setStarting(true);
    setErr(null);
    try {
      const made = await api<{ run: { id: string; model: string }; cases: CaseInfo[] }>("/api/platform/evals", { body: chosen === "all" ? {} : { sets: [chosen] } });
      const fresh = await api<RunDetail>(`/api/platform/evals/${made.run.id}`);
      setDetail(fresh);
      void mutate();
      setStarting(false);
      await work(fresh);
    } catch (e) {
      setErr((e as Error).message);
      setStarting(false);
    }
  }

  const unfinished = detail && detail.results.length < detail.cases.length;

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="text-[26px] font-extrabold">Answer check</h1>
        <p className="max-w-3xl text-[14px] text-muted">
          Asks the tutor every question in the test set and checks each answer: the facts are right, it cites the right page, it never invents a source, and it says so when the course doesn&apos;t cover a question. The target is 95% or more correct with no invented citations.
        </p>
      </div>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 text-[14px]">
            <div className="font-semibold">Test set</div>
            <Segmented value={chosen} onChange={setChosen} options={[{ value: "all", label: "All" }, ...data.sets.map((s) => ({ value: s.name, label: s.documentTitle }))]} />
            <ul className="text-[13px] text-ink-3">
              {sets.map((s) => (
                <li key={s.name}>{s.title}: {s.inCourse} questions in the course, {s.notInCourse} outside it</li>
              ))}
            </ul>
            <div className="text-[13px] text-ink-3">Model: {data.model ? <strong>{data.model.name} ({data.model.model})</strong> : <span className="text-coral">none set up on this server</span>}</div>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
            <p className="rounded-xl bg-amber/20 px-3 py-2 text-[13px] text-[#8a5322]" role="note" data-testid="eval-warning">
              Runs {count} questions on the live AI model. Each run uses AI credit.
            </p>
            {running ? (
              <Button size="lg" variant="outline" icon={<Square className="size-4" />} onClick={() => (stop.current = true)}>Stop after this question</Button>
            ) : (
              <Button size="lg" icon={<Play className="size-4" />} loading={starting} disabled={!data.model} onClick={startRun} data-testid="eval-start">Start a run</Button>
            )}
          </div>
        </div>
      </Card>

      {err && <ErrorNote>{err}</ErrorNote>}

      {detail && (
        <Card className="p-5" data-testid="eval-run">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[15px] font-bold">Run of {fmtWhen(detail.run.createdAt)}</div>
              <div className="text-[13px] text-ink-3">{detail.run.model ?? "No model"}{detail.run.startedByName ? ` · started by ${detail.run.startedByName}` : ""}</div>
            </div>
            {unfinished && !running && (
              <Button size="lg" variant="soft" icon={<Play className="size-4" />} onClick={() => work(detail)}>Continue ({detail.cases.length - detail.results.length} left)</Button>
            )}
          </div>
          <Progress done={detail.results.length} total={detail.cases.length} running={running} />
          <Scores report={detail.report} />
          <div className="mt-5 flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-bold">Answers</h2>
            <Segmented value={show} onChange={setShow} options={[{ value: "failed", label: `Failed (${detail.results.filter((r) => !r.passed).length})` }, { value: "all", label: `All (${detail.results.length})` }]} />
          </div>
          <Results results={detail.results.filter((r) => show === "all" || !r.passed)} empty={detail.results.length ? "No failures so far." : "No answers yet."} />
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3 text-[15px] font-bold">Recent runs</div>
        {data.runs.length === 0 ? (
          <div className="p-5"><EmptyState icon={<ClipboardCheck className="size-5" />} title="No runs yet">Start a run to see how the tutor scores.</EmptyState></div>
        ) : (
          <ul className="divide-y divide-line">
            {data.runs.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => open(r.id)} className="flex min-h-12 w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-left text-[14px] hover:bg-cream">
                  <span className="font-semibold">{fmtWhen(r.createdAt)}</span>
                  <span className="text-[13px] text-ink-3">{r.model ?? "–"}</span>
                  <span className="text-[13px] text-ink-3">{r.done} of {r.cases} asked</span>
                  <span className="ml-auto flex items-center gap-2">
                    {r.score ? <span className="font-bold">{fmtPct(r.score.overallPct)}</span> : <span className="text-muted">–</span>}
                    {r.done < r.cases ? (
                      <Badge tone="amber">Not finished</Badge>
                    ) : (
                      r.score && (r.score.headline.meetsTarget ? <Badge tone="mint">Meets target</Badge> : <Badge tone="coral">Below target</Badge>)
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Progress({ done, total, running }: { done: number; total: number; running: boolean }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="mb-4" aria-live="polite">
      <div className="mb-1 flex items-center justify-between text-[13px] text-ink-3">
        <span>{done} of {total} questions asked{running ? "…" : ""}</span>
        {running && <Spinner className="size-4" />}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-sage" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <div className="h-full rounded-full bg-moss transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Scores({ report }: { report: EvalReport }) {
  // A run still being asked isn't judged against the target yet (scores stored before this field read as complete).
  const complete = report.headline.complete !== false;
  const tiles: { label: string; value: string; note?: string; bad?: boolean }[] = [
    { label: "In the course", value: fmtPct(report.inCourse.pct), note: `${report.inCourse.passed} of ${report.inCourse.total}` },
    { label: "Not in the course", value: fmtPct(report.notInCourse.pct), note: `${report.notInCourse.passed} of ${report.notInCourse.total}` },
    { label: "Invented citations", value: String(report.inventedCitations), note: "must be 0", bad: report.inventedCitations > 0 },
    { label: "Citation precision", value: fmtPct(report.citationPrecision), note: "citations on the right page" },
    { label: "First word", value: fmtSecs(report.msToFirstToken.median), note: `90% within ${fmtSecs(report.msToFirstToken.p90)}` },
    { label: "Tokens", value: report.tokens.total.toLocaleString("en-GB"), note: `${report.tokens.prompt.toLocaleString("en-GB")} in, ${report.tokens.completion.toLocaleString("en-GB")} out` },
  ];
  return (
    <div className="space-y-3">
      <div className={`rounded-2xl px-4 py-3 ${!complete ? "bg-cream" : report.headline.meetsTarget ? "bg-mint/40" : "bg-coral/10"}`} data-testid="eval-headline">
        <div className="text-[12px] font-semibold uppercase tracking-wider text-ink-3">Headline: correct overall, with no invented citations</div>
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="text-[34px] font-extrabold">{fmtPct(report.overallPct)}</span>
          <span className="text-[14px]">
            {report.passed} of {report.total} answers ·{" "}
            {!complete
              ? `${report.headline.expected - report.total} still to ask, so not judged against the ${report.headline.target}% target yet`
              : report.headline.meetsTarget
                ? `meets the ${report.headline.target}% target`
                : `below the ${report.headline.target}% target${report.inventedCitations ? " (an invented citation always counts as below)" : ""}`}
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl border border-line bg-paper px-3 py-2">
            <div className="text-[12px] text-ink-3">{t.label}</div>
            <div className={`text-[20px] font-extrabold ${t.bad ? "text-coral" : ""}`}>{t.value}</div>
            {t.note && <div className="text-[11px] text-muted">{t.note}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Results({ results, empty }: { results: CaseResult[]; empty: string }) {
  if (!results.length) return <p className="py-6 text-center text-[14px] text-muted">{empty}</p>;
  return (
    <ul className="mt-3 divide-y divide-line rounded-xl border border-line" data-testid="eval-results">
      {results.map((r) => (
        <li key={r.id} className="px-4 py-3 text-[14px]">
          <div className="flex items-start gap-2">
            {r.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-moss" aria-label="Passed" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-coral" aria-label="Failed" />}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.question}</span>
                <Badge tone={r.kind === "in_course" ? "sage" : "amber"}>{r.kind === "in_course" ? "In the course" : "Not in the course"}</Badge>
                <span className="text-[12px] text-muted">{r.id}</span>
              </div>
              {!r.passed && <p className="mt-1 text-[13px] text-[#a8391f]">{r.reasons.join(" ")}</p>}
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[13px] text-ink-3">{r.answer || "(no answer)"}</p>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
