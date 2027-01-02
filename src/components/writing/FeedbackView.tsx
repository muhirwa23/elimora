"use client";
import { useState } from "react";
import { HelpCircle, Lightbulb, ThumbsUp } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Button, Card, cn, ErrorNote } from "@/components/ui";
import type { CoachMessage, FeedbackExtras } from "./types";

const KIND_ICON = { question: HelpCircle, praise: ThumbsUp, suggestion: Lightbulb } as const;

/** Feedback rounds on the draft. Each comment quotes the student's own words; the quote is highlighted if it's still there. */
export function FeedbackView({ taskId, feedbacks, limit, used, locked, flush, words, paragraphs, onDone, onNext }: {
  taskId: string;
  feedbacks: FeedbackExtras[];
  limit: number;
  used: number;
  locked: boolean;
  flush: () => Promise<boolean>;
  words: number;
  paragraphs: string[];
  onDone: (m: CoachMessage, used: number) => void;
  onNext: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const latest = feedbacks.at(-1);
  const left = Math.max(0, limit - used);

  async function ask() {
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      if (!(await flush())) throw new ApiError(0, "Your latest changes haven't saved yet. Check your connection, then try again.");
      const r = await api<{ message: CoachMessage; feedback: unknown; roundsLeft: number }>(`/api/writing/${taskId}/feedback`, { method: "POST" });
      if (!r.feedback) setNote(r.message.content);
      onDone(r.message, limit - r.roundsLeft);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Feedback couldn't be made just now. Your work is saved; try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-bold">Feedback</h2>
          <p className="text-[13px] text-muted">{limit ? `${left} of ${limit} feedback rounds left. Each round reads your saved draft.` : "No AI feedback for this task."}</p>
        </div>
        {!locked && limit > 0 && (
          <Button loading={busy} disabled={left === 0 || words < 40} title={words < 40 ? "Write at least 40 words first" : undefined} onClick={() => void ask()}>
            {latest ? "Get feedback on my changes" : "Get feedback"}
          </Button>
        )}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {note && <p className="mt-3 whitespace-pre-wrap rounded-xl border border-amber bg-amber/10 p-3 text-[14px]">{note}</p>}
      {busy && <p className="mt-3 animate-pulse text-[13px] text-muted">Reading your draft…</p>}
      {latest && (
        <div className="mt-4 space-y-4">
          <div className="text-[12px] font-semibold uppercase tracking-wide text-muted">Round {latest.round}, on {latest.bodyWords} words</div>
          {latest.strengths.length > 0 && (
            <div><div className="text-[14px] font-bold">What works</div><ul className="mt-1 list-disc pl-5 text-[14px]">{latest.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
          )}
          {latest.nextSteps.length > 0 && (
            <div><div className="text-[14px] font-bold">What to work on next</div><ol className="mt-1 list-decimal pl-5 text-[14px]">{latest.nextSteps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
          )}
          {latest.comments.length > 0 && (
            <ul className="space-y-2">
              {latest.comments.map((c, i) => {
                const Icon = KIND_ICON[c.kind] ?? Lightbulb;
                const still = paragraphs.some((p) => p.includes(c.quote));
                return (
                  <li key={i} className="rounded-xl border border-line p-3 text-[14px]">
                    <div className="flex items-start gap-2">
                      <Icon className="mt-0.5 size-4 shrink-0 text-moss" />
                      <div className="min-w-0">
                        <div className="text-[12px] text-muted">Paragraph {c.paragraph}{c.criterion ? ` · ${c.criterion}` : ""}</div>
                        <blockquote className={cn("mt-1 border-l-2 pl-2 italic", still ? "border-lime" : "border-line text-muted line-through")}>“{c.quote}”</blockquote>
                        <p className="mt-1">{c.text}</p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {feedbacks.length > 1 && (
            <details className="text-[13px]"><summary className="cursor-pointer text-muted">Earlier rounds</summary>
              {feedbacks.slice(0, -1).map((f) => (
                <div key={f.round} className="mt-2 rounded-xl bg-cream p-2">Round {f.round}: {f.nextSteps.join(" ")}</div>
              ))}
            </details>
          )}
        </div>
      )}
      {!locked && <div className="mt-4 flex justify-end"><Button variant="outline" onClick={onNext}>Next: hand in</Button></div>}
    </Card>
  );
}
