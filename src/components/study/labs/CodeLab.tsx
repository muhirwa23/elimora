"use client";
import { useState } from "react";
import { Check, Play, X } from "lucide-react";
import type { CodeLab as CodeLabSpec } from "@/lib/study/lab";
import { Button, cn } from "@/components/ui";
import { runJavaScript, runPython, type RunResult } from "./runCode";

/** A code box: the student writes JavaScript, runs it in a locked-off box, and sees the lesson's tests pass or fail. */
export function CodeLab({ lab, onRun }: { lab: CodeLabSpec; onRun?: (code: string, r: RunResult) => void }) {
  const [code, setCode] = useState(lab.starter);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [loadingPython, setLoadingPython] = useState(false);
  const python = lab.language === "python";

  const run = async () => {
    setRunning(true);
    try {
      const r = python ? await runPython(code, lab.tests, { onLoading: () => setLoadingPython(true) }) : await runJavaScript(code, lab.tests);
      setLoadingPython(false);
      setResult(r);
      onRun?.(code, r);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-lab="code">
      <div className="overflow-hidden rounded-xl border border-line bg-[#1f2a24]">
        <div className="flex items-center justify-between px-3 py-1.5 text-[12px] font-semibold text-[#cfe3c6]">
          <span>{python ? "Python" : "JavaScript"}</span>
          <Button size="sm" variant="lime" onClick={run} loading={running} icon={<Play className="size-3.5" />}>
            Run
          </Button>
        </div>
        <textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              const t = e.currentTarget;
              const { selectionStart: a, selectionEnd: b } = t;
              const pad = python ? "    " : "  ";
              const next = code.slice(0, a) + pad + code.slice(b);
              setCode(next);
              requestAnimationFrame(() => t.setSelectionRange(a + pad.length, a + pad.length));
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void run();
            }
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label="Your code"
          rows={Math.min(16, Math.max(6, code.split("\n").length + 1))}
          className="block w-full resize-y bg-transparent px-3 pb-3 font-mono text-[13.5px] leading-relaxed text-[#f3f0e4] outline-none"
        />
      </div>
      {running && loadingPython && <p className="text-[12.5px] text-muted" role="status">Getting Python ready. The first time takes a little while (about 12 MB), then it&apos;s quick.</p>}
      {result && (
        <div className="grid gap-2" data-testid="code-result">
          {result.error && <p className="rounded-lg bg-coral/10 px-3 py-2 font-mono text-[13px] text-coral">{result.error}</p>}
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
                  <span className="min-w-0 break-words">
                    {t.call} → {t.error ? <span className="text-coral">{t.error}</span> : t.got || '""'}
                    {!t.pass && !t.error && <span className="text-muted"> (expected {t.expect})</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
