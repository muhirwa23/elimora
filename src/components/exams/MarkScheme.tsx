"use client";
// The mark scheme of an exam: each question with its answer, accepted answers, key points and marks, and the total.
// Lecturers print it from its own page; students see it under their result once their feedback is open.
import { TYPE_LABEL } from "@/components/study/QuestionCard";
import type { QuestionType } from "@/lib/study/schemas";
import { cn } from "@/components/ui";
import { TopicTag } from "@/components/exams/ExamReview";

export interface MarkSchemeRow {
  number: number;
  type: QuestionType;
  prompt: string;
  topic?: string;
  concept: string;
  marks: number;
  answer: string;
  accepted: string[];
  keyPoints: string[];
  explanation: string;
}

export interface MarkSchemeData {
  title: string;
  rows: MarkSchemeRow[];
  total: number;
  manage: boolean;
}

export function MarkSchemeTable({ data, className }: { data: MarkSchemeData; className?: string }) {
  return (
    <div className={cn("grid gap-3", className)}>
      <ol className="grid gap-3">
        {data.rows.map((r) => (
          <li key={r.number} className="mark-row break-inside-avoid rounded-2xl border border-line bg-paper p-4">
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-muted">
              <span className="rounded-full bg-ink px-2.5 py-0.5 text-lime print:border print:border-ink print:bg-transparent print:text-ink">Question {r.number}</span>
              <span>{TYPE_LABEL[r.type]}</span>
              <TopicTag topic={r.topic} />
              <span className="ml-auto text-ink">
                {r.marks} {r.marks === 1 ? "mark" : "marks"}
              </span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-[15px] font-medium leading-relaxed">{r.prompt}</p>
            <dl className="mt-3 grid gap-2 text-[14px]">
              <div>
                <dt className="text-[12px] font-bold uppercase tracking-wide text-muted">{r.type === "free" ? "Model answer" : "Correct answer"}</dt>
                <dd className="mt-0.5 whitespace-pre-wrap font-semibold text-ink">{r.answer || "—"}</dd>
              </div>
              {r.accepted.length > 0 && (
                <div>
                  <dt className="text-[12px] font-bold uppercase tracking-wide text-muted">Also accept</dt>
                  <dd className="mt-0.5">{r.accepted.join(", ")}</dd>
                </div>
              )}
              {r.keyPoints.length > 0 && (
                <div>
                  <dt className="text-[12px] font-bold uppercase tracking-wide text-muted">Key points (marks shared between them)</dt>
                  <dd>
                    <ul className="mt-0.5 list-disc pl-5">
                      {r.keyPoints.map((k, i) => (
                        <li key={i}>{k}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
              {r.explanation && (
                <div>
                  <dt className="text-[12px] font-bold uppercase tracking-wide text-muted">Why</dt>
                  <dd className="mt-0.5 text-ink-3">{r.explanation}</dd>
                </div>
              )}
            </dl>
          </li>
        ))}
      </ol>
      <p className="text-right text-[15px] font-bold">
        Total: {data.total} {data.total === 1 ? "mark" : "marks"}
      </p>
    </div>
  );
}
