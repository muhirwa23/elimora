"use client";
import { useContext, useRef, useState } from "react";
import { Check, CheckCircle2, LineChart, MessageCircleQuestion, Table2, Terminal, X } from "lucide-react";
import { checkLabAnswer, labAnswerText, type Lab } from "@/lib/study/lab";
import { checkPlacement, type GraphState } from "@/lib/study/place";
import { LabAskContext } from "./labAsk";
import { formatNumber } from "@/lib/study/expr";
import type { LabOutcome } from "@/components/study/whiteboard/lesson";
import { Button, cn } from "@/components/ui";
import { GraphLab, startPoints, type GraphWork } from "./GraphLab";
import { SheetLab } from "./SheetLab";
import { CodeLab } from "./CodeLab";
import type { RunResult } from "./runCode";
import { labKey, useKeptFocus, useKeptState } from "./labWork";

/**
 * A lab on the whiteboard. While the tutor waits on it ("live"), the student works in it and answers its task;
 * afterwards it stays on the board to play with, showing how it went.
 */
export default function LabCard({ lab, live, outcome, onFinish }: { lab: Lab; live: boolean; outcome?: LabOutcome; onFinish: (o: LabOutcome) => void }) {
  // Graph and sheet tasks have a number to find; a code task is passed by its tests.
  const task = lab.kind === "code" ? null : (lab.task ?? null);
  const prompt = lab.task?.prompt;
  const explain = lab.task?.explain;
  // Kept outside the card: the board may draw the lab again (a phone keyboard resizing the screen) mid-answer.
  const key = labKey(lab);
  const [answer, setAnswer] = useKeptState(`${key}::answer`, () => "");
  const [lastRun, setLastRun] = useKeptState<RunResult | null>(`${key}::run`, () => null);
  const [workText, setWork] = useKeptState(`${key}::work`, () => "");
  const footer = useRef<HTMLDivElement>(null);
  useKeptFocus(`${key}::card`, footer);
  const sheetCell = lab.kind === "sheet" && lab.task?.cell ? lab.task.cell : null;
  const hasAnswer = lab.kind !== "code" && task?.answer !== undefined;
  const finished = !!outcome;
  // Graph place tasks: the student moves points until the exact check in code says yes; tries are kept for the hint.
  const place = lab.kind === "graph" ? lab.task?.place : undefined;
  const [gstate, setGState] = useKeptState<GraphState | null>(`${key}::gstate`, () => null);
  const [tries, setTries] = useKeptState<GraphState[]>(`${key}::tries`, () => []);
  const [said, setSaid] = useKeptState<{ ok: boolean; message: string } | null>(`${key}::said`, () => null);
  const [hint, setHint] = useKeptState<string | null>(`${key}::hint`, () => null);
  const [asking, setAsking] = useState(false);
  const askCtx = useContext(LabAskContext);
  const stateNow = (): GraphState =>
    gstate ?? (lab.kind === "graph" ? { points: startPoints(lab), params: Object.fromEntries(lab.params.map((p) => [p.name, p.value])) } : { points: {}, params: {} });
  const checkPlace = () => {
    if (lab.kind !== "graph" || !place) return;
    const state = stateNow();
    const r = checkPlacement(lab, state);
    if (!r) return;
    setSaid({ ok: r.ok, message: r.message });
    if (!r.counts) return;
    if (r.ok) onFinish({ status: "right", work: r.work, state });
    else setTries((t) => [...t, state].slice(-5));
  };
  const askAboutGraph = async () => {
    if (!askCtx) return;
    setAsking(true);
    try {
      setHint(await askCtx.ask(askCtx.step, stateNow(), tries.slice(-3)));
    } catch (e) {
      setHint(e instanceof Error && e.message ? `I couldn't get a hint just now (${e.message}). Try again in a moment.` : "I couldn't get a hint just now. Try again in a moment.");
    } finally {
      setAsking(false);
    }
  };
  const giveUp = () => {
    if (lab.kind !== "graph") return;
    const state = stateNow();
    const r = checkPlacement(lab, state);
    // The server decides from the positions either way; the words the tutor says match what it will record.
    onFinish({ status: r?.ok && r.counts ? "right" : "wrong", work: r?.work, state });
  };

  const submit = () => {
    if (!task || task.answer === undefined || lab.kind === "code") return;
    const ok = checkLabAnswer(task, answer);
    onFinish({ status: ok ? "right" : "wrong", value: answer.slice(0, 40), work: workText.slice(0, 300) });
  };
  const finishCode = () => {
    const passed = lastRun?.tests.filter((t) => t.pass).length ?? 0;
    const total = lab.kind === "code" ? lab.tests.length : 0;
    onFinish({ status: total && passed === total ? "right" : total ? "wrong" : "done", passed, total, work: workText.slice(0, 300) });
  };

  const kindLabel = lab.kind === "graph" ? "Graph lab" : lab.kind === "sheet" ? "Sheet lab" : "Code lab";
  const KindIcon = lab.kind === "graph" ? LineChart : lab.kind === "sheet" ? Table2 : Terminal;

  return (
    <div
      className={cn(
        "wb-lab mt-5 animate-rise overflow-hidden rounded-2xl border bg-paper shadow-[var(--shadow-soft)] transition-colors",
        live && !finished ? "border-moss/50 ring-2 ring-lime/50" : "border-line",
      )}
      role="group"
      aria-label={`Lab: ${lab.title}`}
      data-testid="lab-card"
      data-lab-kind={lab.kind}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 bg-cream/80 px-4 py-2.5">
        <p className="flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-ink">
          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-lime text-ink">
            <KindIcon className="size-3.5" strokeWidth={1.75} />
          </span>
          {lab.title}
        </p>
        <div className="flex items-center gap-1.5">
          <span className="rounded-full border border-line bg-sage/60 px-2 py-0.5 text-[11px] font-medium text-ink-2">{kindLabel}</span>
          {live && !finished && (
            <span className="inline-flex items-center gap-1 rounded-full bg-lime px-2 py-0.5 text-[11px] font-semibold text-ink">
              <span className="size-1.5 rounded-full bg-ink motion-safe:animate-pulse" aria-hidden />
              Your turn
            </span>
          )}
          {finished && outcome.status === "right" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-lime/20 px-2 py-0.5 text-[11px] font-semibold text-lime">
              <CheckCircle2 className="size-3 text-lime" strokeWidth={1.75} />
              Solved
            </span>
          )}
        </div>
      </div>
      <div className="p-4">
      {prompt && <p className="text-[15px] font-medium leading-snug text-ink sm:text-[15.5px]">{prompt}</p>}
      <div className="mt-3">
        {lab.kind === "graph" && (
          <GraphLab
            lab={lab}
            initial={gstate}
            locked={!!place && finished && outcome?.status === "right"}
            slidersFixed={!!place && place.kind !== "through"}
            onState={(s) => {
              setGState(s);
              setSaid(null);
            }}
            onChange={(w: GraphWork) => {
              setWork(`${w.exprs.join("; ")}${Object.keys(w.params).length ? ` with ${Object.entries(w.params).map(([k, v]) => `${k}=${formatNumber(v)}`).join(", ")}` : ""}`);
            }}
          />
        )}
        {lab.kind === "sheet" && (
          <SheetLab
            lab={lab}
            locked={finished}
            onChange={(cells, values) => {
              if (sheetCell) {
                setWork(`${sheetCell}: ${cells[sheetCell] ?? ""}`);
                const v = values[sheetCell];
                setAnswer(typeof v === "number" ? String(v) : "");
              } else setWork(Object.entries(cells).slice(0, 12).map(([k, v]) => `${k}=${v}`).join(", "));
            }}
          />
        )}
        {lab.kind === "code" && (
          <CodeLab
            lab={lab}
            onRun={(code, r) => {
              setWork(code);
              setLastRun(r);
            }}
          />
        )}
      </div>

      {place && said && (
        <p role="status" data-place-feedback={said.ok ? "right" : "wrong"} className={cn("mt-3 rounded-xl px-3.5 py-2.5 text-[13.5px] text-ink", said.ok ? "border border-moss/30 bg-lime/35" : "border border-coral/40 bg-coral/10")}>
          {said.message}
        </p>
      )}
      {place && hint && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-cream px-3.5 py-2.5 text-[14px] text-ink" data-graph-hint="">
          <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-moss" strokeWidth={1.75} />
          <p>{hint}</p>
        </div>
      )}

      {live && !finished && place && (
        <div ref={footer} className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={checkPlace} className="h-11 sm:pointer-fine:h-10">
            Check
          </Button>
          {tries.length >= 1 && askCtx && (
            <Button variant="outline" loading={asking} onClick={() => void askAboutGraph()} icon={<MessageCircleQuestion className="size-4" />} className="h-11 sm:pointer-fine:h-10">
              Ask about my graph
            </Button>
          )}
          {tries.length >= 2 && (
            <Button variant="ghost" onClick={giveUp} className="h-11 sm:pointer-fine:h-10">
              Move on
            </Button>
          )}
          <Button variant="ghost" onClick={() => onFinish({ status: "skipped" })} className="h-11 sm:pointer-fine:h-10">
            Skip
          </Button>
          <span className="w-full text-[12px] text-muted">Drag the point, or select it and use the arrow keys.</span>
        </div>
      )}

      {live && !finished && !place && (
        <div ref={footer} className="mt-3 flex flex-wrap items-center gap-2">
          {hasAnswer && (
            <>
              <label className="flex items-center gap-2 text-[13.5px] font-medium text-ink-2">
                {sheetCell ? `Your answer (from ${sheetCell})` : "Your answer"}
                <input
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && answer.trim() && submit()}
                  inputMode="decimal"
                  data-field="answer"
                  aria-label="Your answer"
                  className="h-11 w-32 rounded-xl text-[16px] sm:pointer-fine:h-10 sm:pointer-fine:text-[14px] border border-line bg-cream/70 px-3 font-mono text-ink outline-none focus:border-moss focus:bg-paper"
                />
                {task?.unit && <span className="text-muted">{task.unit}</span>}
              </label>
              <Button variant="primary" onClick={submit} disabled={!answer.trim()} className="h-11 sm:pointer-fine:h-10">
                Check
              </Button>
            </>
          )}
          {lab.kind === "code" && (
            <Button variant="primary" onClick={finishCode} disabled={!lastRun && lab.tests.length > 0} className="h-11 sm:pointer-fine:h-10">
              {lastRun && lab.tests.length && lastRun.tests.every((t) => t.pass) ? "Done, carry on" : "Move on"}
            </Button>
          )}
          {!hasAnswer && lab.kind !== "code" && (
            <Button variant="primary" onClick={() => onFinish({ status: "done", work: workText.slice(0, 300) })} className="h-11 sm:pointer-fine:h-10">
              Done, carry on
            </Button>
          )}
          <Button variant="ghost" onClick={() => onFinish({ status: "skipped" })} className="h-11 sm:pointer-fine:h-10">
            Skip
          </Button>
          {lab.kind === "code" && !lastRun && lab.tests.length > 0 && <span className="w-full text-[12px] text-muted">Press Run to check your code against the tests.</span>}
        </div>
      )}

      {finished && !place && outcome.status !== "skipped" && (outcome.status === "right" || outcome.status === "wrong") && (
        <div role="status" className={cn("mt-3 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[13.5px] text-ink", outcome.status === "right" ? "border border-moss/30 bg-lime/35" : "border border-coral/40 bg-coral/15")} data-lab-outcome={outcome.status}>
          {outcome.status === "right" ? <Check className="mt-0.5 size-4 shrink-0 text-moss" strokeWidth={1.75} /> : <X className="mt-0.5 size-4 shrink-0 text-coral" strokeWidth={1.75} />}
          <p>
            {lab.kind === "code"
              ? `${outcome.passed ?? 0} of ${outcome.total ?? 0} tests passed.`
              : outcome.status === "right"
                ? `Right: ${labAnswerText(task!)}.`
                : `You said ${outcome.value || "nothing"}; the answer is ${labAnswerText(task!)}.`}{" "}
            {explain}
          </p>
        </div>
      )}
      {finished && outcome.status === "skipped" && <p className="mt-2.5 text-[12.5px] text-muted">Skipped. You can still try it here.</p>}
      </div>
    </div>
  );
}
