"use client";
import { useContext, useEffect, useRef, useState } from "react";
import { Check, IndentIncrease, MessageSquareCode, Play, X } from "lucide-react";
import type { CodeLab as CodeLabSpec } from "@/lib/study/lab";
import { Button, cn } from "@/components/ui";
import { preparePython, runJavaScript, runPython, watchPython, type PythonProgress, type RunResult } from "./runCode";
import { followRun, labGeneration, labKey, sameLesson, startRun, useKeptFocus, useKeptState } from "./labWork";
import { CodeReviewContext, LabStepContext, type ReviewResult } from "./labAsk";

const KIND_LABEL: Record<string, string> = { error: "Error", logic: "Logic", "missed case": "Missed case", clarity: "Clarity" };

/** Selects a line of the code box (the review's line chips), so the student sees which line it means. */
function selectLine(t: HTMLTextAreaElement | null, line: number) {
  if (!t) return;
  const lines = t.value.split("\n");
  const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  t.focus();
  t.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  const lh = parseFloat(getComputedStyle(t).lineHeight) || 20;
  t.scrollTop = Math.max(0, (line - 3) * lh);
}

const mb = (n: number) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);

/** Indentation for a new line: the same as the line above, one step deeper after a line that opens a block. */
function indentAfter(line: string, python: boolean): string {
  const pad = /^\s*/.exec(line)?.[0] ?? "";
  const opens = python ? /:\s*(#.*)?$/.test(line) : /[{([]\s*$/.test(line);
  return pad + (opens ? (python ? "    " : "  ") : "");
}

/**
 * Replaces the text between a and b, with the cursor after it, in one step on the box itself. The cursor is set at
 * once (not on a later frame), so letters typed straight after on a slow phone land in the right place.
 */
function edit(t: HTMLTextAreaElement, text: string, a = t.selectionStart, b = t.selectionEnd) {
  t.setRangeText(text, a, b, "end");
  t.dispatchEvent(new Event("input", { bubbles: true })); // React's onChange picks the new text up
}

/** A code box: the student writes code, runs it in a locked-off box, and sees the lesson's tests pass or fail. */
export function CodeLab({ lab, onRun }: { lab: CodeLabSpec; onRun?: (code: string, r: RunResult) => void }) {
  const key = labKey(lab);
  const [code, setCode] = useKeptState(`${key}::code`, () => lab.starter);
  const [result, setResult] = useKeptState<RunResult | null>(`${key}::result`, () => null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<PythonProgress | null>(null);
  const python = lab.language === "python";
  const reviewer = useContext(CodeReviewContext);
  const step = useContext(LabStepContext);
  // The code that produced the result on screen: a review is only asked for that code, with its own run.
  const [ranCode, setRanCode] = useKeptState<string | null>(`${key}::ranCode`, () => null);
  // Reviews belong to this lesson step, not to every lab that happens to look the same.
  const rkey = `${key}::${step ?? ""}`;
  const [review, setReview] = useKeptState<ReviewResult | null>(`${rkey}::review`, () => null);
  const [reviewedCode, setReviewedCode] = useKeptState<string | null>(`${rkey}::reviewedCode`, () => null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [left, setLeft] = useKeptState<number | null>(`${rkey}::reviewsLeft`, () => null);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useKeptFocus(key, root);
  // The latest onRun and code, for a run picked up from an earlier drawing that ends later.
  const onRunRef = useRef(onRun);
  const codeRef = useRef(code);
  useEffect(() => {
    onRunRef.current = onRun;
    codeRef.current = code;
  });

  // Python is fetched and started as soon as its lab is on the board, so the first Run doesn't wait for 13 MB.
  useEffect(() => {
    if (!python) return;
    const stop = watchPython(setProgress);
    preparePython();
    return stop;
  }, [python]);

  const run = async () => {
    setRunning(true);
    const gen = labGeneration();
    const ran = code;
    try {
      const r = await startRun(`${key}::run`, `${key}::result`, () => (python ? runPython(code, lab.tests) : runJavaScript(code, lab.tests)));
      // The lesson was restarted while it ran: the old run's result doesn't come back.
      if (!sameLesson(gen)) return;
      setResult(r);
      setRanCode(ran);
      onRun?.(code, r);
    } finally {
      setRunning(false);
    }
  };

  // Drawn again while a run was going (the board redraws when the screen changes size, often while Python is still
  // starting): show it as running and take its result when it ends, and report it, so the card's "Move on" and its
  // count of passed tests see it. The earlier drawing may report the same run too; the card only keeps the latest.
  useEffect(() => {
    const stop = followRun<RunResult>(
      `${key}::run`,
      (r) => {
        setResult(r);
        setRanCode(codeRef.current);
        onRunRef.current?.(codeRef.current, r);
      },
      () => setRunning(false),
    );
    if (!stop) return;
    setRunning(true); // eslint-disable-line react-hooks/set-state-in-effect -- picks up a run started before this drawing
    return stop;
  }, [key, setResult, setRanCode]);

  // How many reviews are left today, once the lab is on the board.
  useEffect(() => {
    if (!reviewer || !step || left !== null) return;
    let live = true;
    reviewer.left(step).then((n) => live && setLeft(n), () => undefined);
    return () => {
      live = false;
    };
  }, [reviewer, step, left, setLeft]);

  const askReview = async () => {
    if (!reviewer || !step || !result || ranCode !== code) return;
    setReviewing(true);
    setReviewError(null);
    try {
      const r = await reviewer.review(step, code, { output: result.output.slice(0, 200), error: result.error, tests: result.tests.map((t) => ({ call: t.call, expect: t.expect, got: t.got ?? "", pass: t.pass, error: t.error ?? null })), timedOut: result.timedOut });
      setReview(r);
      setReviewedCode(code);
      setLeft(r.left);
    } catch (e) {
      if ((e as { status?: number }).status === 429) setLeft(0);
      setReviewError(e instanceof Error && e.message ? e.message : "Reviews aren't available right now. The test results above still show what to fix.");
    } finally {
      setReviewing(false);
    }
  };

  const insert = (text: string) => {
    if (box.current) edit(box.current, text);
  };

  // New lines keep the indentation (phones have no Tab key, and Python needs it). Done on beforeinput, which phone
  // keyboards send even when their Enter key sends no key code.
  useEffect(() => {
    const t = box.current;
    if (!t) return;
    const onBeforeInput = (e: InputEvent) => {
      // A closing bracket typed on an empty line moves back one step (JavaScript).
      if (!python && e.inputType === "insertText" && e.data && "}])".includes(e.data) && t.selectionStart === t.selectionEnd) {
        const a = t.selectionStart;
        const lineStart = t.value.lastIndexOf("\n", a - 1) + 1;
        const lead = t.value.slice(lineStart, a);
        if (lead.length >= 2 && /^ +$/.test(lead)) {
          e.preventDefault();
          edit(t, " ".repeat(lead.length - 2) + e.data, lineStart, a);
          return;
        }
      }
      const newLine = e.inputType === "insertLineBreak" || e.inputType === "insertParagraph" || (e.inputType === "insertText" && e.data === "\n");
      if (!newLine) return;
      const before = t.value.slice(0, t.selectionStart);
      const pad = indentAfter(before.slice(before.lastIndexOf("\n") + 1), python);
      if (!pad) return;
      e.preventDefault();
      edit(t, "\n" + pad);
    };
    t.addEventListener("beforeinput", onBeforeInput);
    return () => t.removeEventListener("beforeinput", onBeforeInput);
  }, [python]);

  return (
    <div ref={root} className="flex flex-col gap-2" data-lab="code">
      <div className="overflow-hidden rounded-xl border border-line bg-[#1f2a24]">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[12px] font-semibold text-[#cfe3c6]">
          <span>{python ? "Python" : "JavaScript"}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              // Keeps the code box focused (and the phone keyboard open) while the spaces go in.
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(python ? "    " : "  ")}
              aria-label="Indent"
              title="Indent (Tab)"
              className="inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-2 text-[12px] font-medium text-[#cfe3c6] transition hover:bg-white/10 sm:pointer-fine:h-8"
            >
              <IndentIncrease className="size-4" strokeWidth={1.75} />
              <span className="hidden sm:inline">Tab</span>
            </button>
            {reviewer && step && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void askReview()}
                loading={reviewing}
                disabled={!result || running || ranCode !== code || left === 0}
                title={!result ? "Run your code first" : ranCode !== code ? "Run your code again first" : left === 0 ? "No reviews left for this lab today" : undefined}
                icon={<MessageSquareCode className="size-3.5" />}
                className="h-11 text-[#cfe3c6] hover:bg-white/10 sm:pointer-fine:h-8"
              >
                Review my code
              </Button>
            )}
            <Button size="sm" variant="lime" onClick={run} loading={running} icon={<Play className="size-3.5" />} className="h-11 min-w-[4.5rem] sm:pointer-fine:h-8">
              Run
            </Button>
          </div>
        </div>
        <textarea
          ref={box}
          data-field="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              insert(python ? "    " : "  ");
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void run();
            }
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          aria-label="Your code"
          rows={Math.min(16, Math.max(6, code.split("\n").length + 1))}
          // 16px on phones: smaller text makes mobile browsers zoom in on focus.
          className="block w-full resize-y bg-transparent px-3 pb-3 font-mono text-[16px] leading-relaxed text-[#f3f0e4] outline-none sm:pointer-fine:text-[13.5px]"
        />
      </div>
      {progress && (running || !result) && (
        <p className="text-[12.5px] text-muted" role="status" data-testid="python-progress">
          {progress.phase === "download"
            ? `Getting Python ready: ${mb(progress.loaded)} of ${mb(progress.total)} MB. This happens once, then it's kept on this device.`
            : "Starting Python…"}
        </p>
      )}
      {result && (
        <div className="grid gap-2" data-testid="code-result">
          {result.error && <p className="whitespace-pre-wrap rounded-lg bg-coral/10 px-3 py-2 font-mono text-[13px] text-coral">{result.error}</p>}
          {result.output.length > 0 && (
            <pre className="scroll-thin max-h-40 overflow-auto rounded-lg bg-cream px-3 py-2 font-mono text-[13px]" aria-label="Output">
              {result.output.join("\n")}
            </pre>
          )}
          {result.tests.length > 0 && (
            <ul className="grid gap-1 text-[13px]">
              {result.tests.map((t, i) => (
                <li key={i} className={cn("flex items-start gap-2 rounded-lg px-2.5 py-1.5 font-mono", t.pass ? "bg-lime/40" : "bg-coral/10")} data-pass={t.pass}>
                  {t.pass ? <Check className="mt-0.5 size-4 shrink-0 text-moss" /> : <X className="mt-0.5 size-4 shrink-0 text-coral" />}
                  <span className="min-w-0 whitespace-pre-wrap break-words">
                    {t.call ? `${t.call} → ` : "Prints → "}
                    {t.error ? <span className="text-coral">{t.error}</span> : t.got || '""'}
                    {!t.pass && !t.error && <span className="text-muted"> (expected {t.expect})</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {reviewer && step && (reviewing || review || reviewError || left !== null) && (
        <div className="grid gap-2" data-testid="code-review" aria-live="polite">
          {reviewing && <p className="text-[13px] text-muted motion-safe:animate-pulse">Reading your code…</p>}
          {reviewError && <p className="rounded-lg bg-coral/10 px-3 py-2 text-[13px] text-ink">{reviewError}</p>}
          {!reviewing && review?.safetyReply && <p className="whitespace-pre-wrap rounded-lg border border-amber bg-amber/10 px-3 py-2 text-[13.5px]">{review.safetyReply}</p>}
          {!reviewing && review?.review && (
            <div className="rounded-xl border border-line bg-cream/60 px-3.5 py-3 text-[14px]">
              <p className="font-semibold">{review.review.summary}</p>
              {reviewedCode !== null && reviewedCode !== code && <p className="mt-0.5 text-[12px] text-muted">This review is of your code before your last changes.</p>}
              {review.review.issues.length > 0 && (
                <ul className="mt-2 grid gap-2">
                  {review.review.issues.map((it, i) => (
                    <li key={i} className="flex items-start gap-2" data-issue-kind={it.kind}>
                      <button
                        type="button"
                        onClick={() => selectLine(box.current, it.line)}
                        className="mt-0.5 shrink-0 rounded-md bg-ink px-1.5 py-0.5 font-mono text-[12px] font-semibold text-paper hover:bg-moss"
                        aria-label={`Go to line ${it.line}`}
                      >
                        Line {it.line}
                      </button>
                      <div className="min-w-0">
                        <span className="mr-1.5 rounded-full border border-line bg-paper px-1.5 py-px text-[11px] font-semibold text-ink-2">{KIND_LABEL[it.kind] ?? it.kind}</span>
                        {it.text}
                        {it.hint && <span className="block text-[13px] text-ink-2">Hint: {it.hint}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {review.review.next && <p className="mt-2 text-[13.5px]"><span className="font-semibold">Try next:</span> {review.review.next}</p>}
            </div>
          )}
          {left !== null && <p className="text-[12px] text-muted" data-testid="reviews-left">{left === 1 ? "1 review left for this lab today" : `${left} reviews left for this lab today`}</p>}
        </div>
      )}
    </div>
  );
}
