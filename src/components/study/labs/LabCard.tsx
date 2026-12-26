"use client";
import { useRef, useState } from "react";
import { Beaker, Check, X } from "lucide-react";
import { checkLabAnswer, type Lab } from "@/lib/study/lab";
import { formatNumber } from "@/lib/study/expr";
import type { LabOutcome } from "@/components/study/whiteboard/lesson";
import { Button, cn } from "@/components/ui";
import { GraphLab, type GraphWork } from "./GraphLab";
import { SheetLab } from "./SheetLab";
import { CodeLab } from "./CodeLab";
import type { RunResult } from "./runCode";

/**
 * A lab on the whiteboard. While the tutor waits on it ("live"), the student works in it and answers its task;
 * afterwards it stays on the board to play with, showing how it went.
 */
export default function LabCard({ lab, live, outcome, onFinish }: { lab: Lab; live: boolean; outcome?: LabOutcome; onFinish: (o: LabOutcome) => void }) {
  // Graph and sheet tasks have a number to find; a code task is passed by its tests.
  const task = lab.kind === "code" ? null : (lab.task ?? null);
  const prompt = lab.task?.prompt;
  const explain = lab.task?.explain;
  const [answer, setAnswer] = useState("");
  const [lastRun, setLastRun] = useState<RunResult | null>(null);
  const work = useRef("");
  const sheetCell = lab.kind === "sheet" && lab.task?.cell ? lab.task.cell : null;
  const hasAnswer = lab.kind !== "code" && task?.answer !== undefined;
  const finished = !!outcome;

  const submit = () => {
    if (!task || task.answer === undefined || lab.kind === "code") return;
    const ok = checkLabAnswer(task, answer);
    onFinish({ status: ok ? "right" : "wrong", value: answer.slice(0, 40), work: work.current.slice(0, 300) });
  };
  const finishCode = () => {
    const passed = lastRun?.tests.filter((t) => t.pass).length ?? 0;
    const total = lab.kind === "code" ? lab.tests.length : 0;
    onFinish({ status: total && passed === total ? "right" : total ? "wrong" : "done", passed, total, work: work.current.slice(0, 300) });
  };

  return (
    <div className="wb-lab mt-4 animate-rise rounded-2xl border-2 border-moss/40 bg-paper/95 p-4" role="group" aria-label={`Lab: ${lab.title}`} data-testid="lab-card" data-lab-kind={lab.kind}>
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-moss">
        <Beaker className="size-3.5" /> Try it: {lab.title}
      </p>
      {prompt && <p className="mt-1 font-hand text-[1.45rem] leading-snug text-ink sm:text-[1.6rem]">{prompt}</p>}
      <div className="mt-3">
        {lab.kind === "graph" && (
          <GraphLab
            lab={lab}
            onChange={(w: GraphWork) => {
              work.current = `${w.exprs.join("; ")}${Object.keys(w.params).length ? ` with ${Object.entries(w.params).map(([k, v]) => `${k}=${formatNumber(v)}`).join(", ")}` : ""}`;
            }}
          />
        )}
        {lab.kind === "sheet" && (
          <SheetLab
            lab={lab}
            locked={finished}
            onChange={(cells, values) => {
              if (sheetCell) {
                work.current = `${sheetCell}: ${cells[sheetCell] ?? ""}`;
                const v = values[sheetCell];
                setAnswer(typeof v === "number" ? String(v) : "");
              } else work.current = Object.entries(cells).slice(0, 12).map(([k, v]) => `${k}=${v}`).join(", ");
            }}
          />
        )}
        {lab.kind === "code" && (
          <CodeLab
            lab={lab}
            onRun={(code, r) => {
              work.current = code;
              setLastRun(r);
            }}
          />
        )}
      </div>

      {live && !finished && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {hasAnswer && (
            <>
              <label className="flex items-center gap-2 text-[14px] font-semibold">
                {sheetCell ? `Your answer (from ${sheetCell})` : "Your answer"}
                <input
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && answer.trim() && submit()}
                  inputMode="decimal"
                  aria-label="Your answer"
                  className="h-10 w-32 rounded-xl border border-line bg-paper px-3 font-mono"
                />
                {task?.unit && <span className="text-muted">{task.unit}</span>}
              </label>
              <Button variant="primary" onClick={submit} disabled={!answer.trim()}>
                Check
              </Button>
            </>
          )}
          {lab.kind === "code" && (
            <Button variant="primary" onClick={finishCode} disabled={!lastRun && lab.tests.length > 0}>
              {lastRun && lab.tests.length && lastRun.tests.every((t) => t.pass) ? "Done, carry on" : "Move on"}
            </Button>
          )}
          {!hasAnswer && lab.kind !== "code" && (
            <Button variant="primary" onClick={() => onFinish({ status: "done", work: work.current.slice(0, 300) })}>
              Done, carry on
            </Button>
          )}
          <Button variant="ghost" onClick={() => onFinish({ status: "skipped" })}>
            Skip
          </Button>
          {lab.kind === "code" && !lastRun && lab.tests.length > 0 && <span className="w-full text-[12px] text-muted">Press Run to check your code against the tests.</span>}
        </div>
      )}

      {finished && outcome.status !== "skipped" && (outcome.status === "right" || outcome.status === "wrong") && (
        <div role="status" className={cn("mt-3 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[14px]", outcome.status === "right" ? "bg-lime/40" : "bg-coral/10")} data-lab-outcome={outcome.status}>
          {outcome.status === "right" ? <Check className="mt-0.5 size-4 shrink-0 text-moss" /> : <X className="mt-0.5 size-4 shrink-0 text-coral" />}
          <p>
            {lab.kind === "code"
              ? `${outcome.passed ?? 0} of ${outcome.total ?? 0} tests passed.`
              : outcome.status === "right"
                ? `Right: ${formatNumber(task!.answer!)}${task?.unit ? ` ${task.unit}` : ""}.`
                : `You said ${outcome.value || "nothing"}; the answer is ${formatNumber(task!.answer!)}${task?.unit ? ` ${task.unit}` : ""}.`}{" "}
            {explain}
          </p>
        </div>
      )}
      {finished && outcome.status === "skipped" && <p className="mt-2 text-[12.5px] text-muted">Skipped. You can still try it here.</p>}
    </div>
  );
}
