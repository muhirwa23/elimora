"use client";
import { Check, Minus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Question, QuestionType } from "@/lib/study/schemas";
// Relative import so the pure helpers below can be unit tested without the "@" alias.
import { cn, Textarea, Input } from "../ui";
import { keepThousandsTogether } from "@/lib/math-text";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/** A student's answer: mcq -> option index, multi -> indexes, tf -> boolean, fill/free -> text. */
export type AnswerValue = number | number[] | boolean | string | null | undefined;

export interface QuestionResultLite {
  correct: boolean;
  score: number;
  max: number;
  feedback: string;
}

/** A question as the client sees it: during an exam the answer fields are removed. */
export interface ShownQuestion {
  type: QuestionType;
  prompt: string;
  options?: string[];
  marks?: number;
  concept?: string;
  difficulty?: string;
  answer?: number | boolean | string;
  answers?: number[];
  accept?: string[];
  modelAnswer?: string;
  keyPoints?: string[];
  explanation?: string;
  pages?: number[];
}

export const TYPE_LABEL: Record<QuestionType, string> = {
  mcq: "Multiple choice",
  multi: "Multi-select",
  tf: "True or false",
  fill: "Fill in the blank",
  free: "Written answer",
};

/* ------------------------------------------------------------------ */
/* Pure helpers (shared by quiz, exam, progress and dashboard screens) */
/* ------------------------------------------------------------------ */

export function isAnswered(type: QuestionType, v: AnswerValue): boolean {
  switch (type) {
    case "mcq":
      return typeof v === "number" && Number.isInteger(v) && v >= 0;
    case "multi":
      return Array.isArray(v) && v.length > 0;
    case "tf":
      return typeof v === "boolean";
    case "fill":
    case "free":
      return typeof v === "string" && v.trim().length > 0;
  }
}

/** Number of questions with an answer, from an answers record keyed by question index. */
export function countAnswered(questions: { type: QuestionType }[], answers: Record<string, unknown>): number {
  return questions.reduce((n, q, i) => n + (isAnswered(q.type, answers[String(i)] as AnswerValue) ? 1 : 0), 0);
}

/** Question numbers (1-based) still without an answer. */
export function unansweredNumbers(questions: { type: QuestionType }[], answers: Record<string, unknown>): number[] {
  const out: number[] = [];
  questions.forEach((q, i) => {
    if (!isAnswered(q.type, answers[String(i)] as AnswerValue)) out.push(i + 1);
  });
  return out;
}

export function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Countdown clock: "4:05", "12:00", "1:02:09". Never negative. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Human duration: "45 s", "12 min", "1 h 5 min". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} s`;
  const mins = Math.round(total / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Whole percent, or null when there is nothing to divide by. */
export function pct(score: number | string | null | undefined, max: number | string | null | undefined): number | null {
  const s = Number(score);
  const m = Number(max);
  if (score === null || score === undefined || max === null || max === undefined || !Number.isFinite(s) || !Number.isFinite(m) || m <= 0) return null;
  return Math.round((s / m) * 100);
}

export type MasteryTone = "coral" | "amber" | "lime";
/** coral < 0.4, amber < 0.7, lime >= 0.7 */
export function masteryTone(score: number): MasteryTone {
  if (score < 0.4) return "coral";
  if (score < 0.7) return "amber";
  return "lime";
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}.]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Marks an objective question in the browser (quizzes ship with their answers).
 * Mirrors the server's marking; returns null for written answers, which the server marks.
 */
export function gradeLocal(q: Question, a: AnswerValue): QuestionResultLite | null {
  switch (q.type) {
    case "mcq":
    case "tf": {
      const ok = a === q.answer;
      return { correct: ok, score: ok ? 1 : 0, max: 1, feedback: q.explanation };
    }
    case "multi": {
      const picked = new Set(Array.isArray(a) ? a : []);
      const right = new Set(q.answers);
      const hits = [...picked].filter((x) => right.has(x)).length;
      const wrong = [...picked].filter((x) => !right.has(x)).length;
      const score = right.size ? Math.max(0, (hits - wrong) / right.size) : 0;
      return { correct: score === 1, score, max: 1, feedback: q.explanation };
    }
    case "fill": {
      const given = norm(String(a ?? ""));
      const ok = !!given && [q.answer, ...q.accept].some((x) => norm(x) === given);
      return { correct: ok, score: ok ? 1 : 0, max: 1, feedback: q.explanation };
    }
    case "free":
      return null;
  }
}

/** Per-concept totals from graded results, weakest first. */
export function conceptBreakdown(results: { concept?: string; score: number; max: number }[]) {
  const map = new Map<string, { concept: string; score: number; max: number; count: number }>();
  for (const r of results) {
    const key = r.concept || "General";
    const c = map.get(key) ?? { concept: key, score: 0, max: 0, count: 0 };
    c.score += r.score;
    c.max += r.max;
    c.count += 1;
    map.set(key, c);
  }
  return [...map.values()].map((c) => ({ ...c, ratio: c.max ? c.score / c.max : 0 })).sort((a, b) => a.ratio - b.ratio || a.concept.localeCompare(b.concept));
}

const DAY = 864e5;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * A weeks x 7 activity grid (Monday first, UTC like the server's streak), ending with the week of `today`.
 * `days` rows carry a date ("2026-12-20" or an ISO timestamp) and an event count.
 */
export function buildActivityWeeks(days: { day: string; events: number | string }[], today: Date, weeks = 12) {
  const counts = new Map<string, number>();
  for (const d of days) counts.set(String(d.day).slice(0, 10), (counts.get(String(d.day).slice(0, 10)) ?? 0) + Number(d.events || 0));
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const monday = todayUtc - ((new Date(todayUtc).getUTCDay() + 6) % 7) * DAY;
  const start = monday - (weeks - 1) * 7 * DAY;
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const t = start + (w * 7 + d) * DAY;
      const date = isoDay(t);
      return { date, events: counts.get(date) ?? 0, future: t > todayUtc };
    }),
  );
}

/**
 * "Just now", "5 min ago", "3 h ago", "Yesterday", "3 days ago", "2 weeks ago", a date, or "Never".
 * Pass dateOnly for calendar days (e.g. a Postgres date column), which never show hours.
 */
export function timeAgo(iso: string | null | undefined, now: number, dateOnly = false): string {
  if (!iso) return "Never";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "Never";
  const days = dateOnly ? Math.round((Date.parse(isoDay(now)) - Date.parse(String(iso).slice(0, 10))) / DAY) : Math.floor((now - t) / DAY);
  if (days <= 0) {
    if (dateOnly) return "Today";
    const mins = Math.floor((now - t) / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins} min ago`;
    return `${Math.floor(mins / 60)} h ago`;
  }
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/* ------------------------------------------------------------------ */
/* Markdown + maths                                                    */
/* ------------------------------------------------------------------ */

/** Accepts \( \) and \[ \] delimiters too, and keeps long blanks (____) literal. */
export function prepMath(text: string): string {
  return String(text ?? "")
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `$$${m}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m}$`)
    .replace(/_{3,}/g, (m) => "\\_".repeat(Math.min(m.length, 8)));
}

// The markdown and maths libraries are large (~115 kB gzipped). They load only when a question is drawn, so pages
// that use the helpers here (progress, exam overview) don't download them, and a question's words show at once.
type MdLibs = {
  ReactMarkdown: typeof import("react-markdown").default;
  remarkGfm: typeof import("remark-gfm").default;
  remarkMath: typeof import("remark-math").default;
  rehypeKatex: typeof import("rehype-katex").default;
};
let mdLibs: MdLibs | null = null;
let mdLoading: Promise<MdLibs> | null = null;
function loadMd(): Promise<MdLibs> {
  mdLoading ??= Promise.all([import("react-markdown"), import("remark-gfm"), import("remark-math"), import("rehype-katex")]).then(([a, b, c, d]) => {
    mdLibs = { ReactMarkdown: a.default, remarkGfm: b.default, remarkMath: c.default, rehypeKatex: d.default };
    return mdLibs;
  });
  mdLoading.catch(() => {
    mdLoading = null; // a failed download (offline) is tried again next time
  });
  return mdLoading;
}

function useMdLibs(): MdLibs | null {
  const [libs, setLibs] = useState(mdLibs);
  useEffect(() => {
    if (libs) return;
    let live = true;
    loadMd()
      .then((l) => live && setLibs(l))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [libs]);
  return libs;
}

export function Md({ text, inline, className }: { text: string; inline?: boolean; className?: string }) {
  const libs = useMdLibs();
  if (!libs) {
    // Plain words until the maths renderer arrives (a moment on 4G).
    if (inline) return <span className={cn("prose-el inline", className)}>{text}</span>;
    return <div className={cn("prose-el whitespace-pre-line [&>p:last-child]:mb-0", className)}>{text}</div>;
  }
  const { ReactMarkdown, remarkGfm, remarkMath, rehypeKatex } = libs;
  const md = (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={inline ? { p: ({ children }) => <span>{children}</span> } : undefined}
    >
      {keepThousandsTogether(prepMath(text))}
    </ReactMarkdown>
  );
  if (inline) return <span className={cn("prose-el inline [&_.katex]:text-[1.02em]", className)}>{md}</span>;
  return <div className={cn("prose-el [&_.katex]:text-[1.02em] [&>p:last-child]:mb-0", className)}>{md}</div>;
}

/* ------------------------------------------------------------------ */
/* Score ring                                                          */
/* ------------------------------------------------------------------ */

export function ScoreRing({ percent, label, size = 132 }: { percent: number; label?: string; size?: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  const color = p < 40 ? "var(--color-coral)" : p < 70 ? "var(--color-amber)" : "var(--color-moss)";
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={`Score ${p} percent`}>
      <svg viewBox="0 0 120 120" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--color-sage)" strokeWidth="11" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - p / 100)}
          className="transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none"
        />
      </svg>
      <div className="text-center">
        <div className="font-display text-[30px] font-extrabold leading-none tracking-tight">{p}%</div>
        {label && <div className="mt-1 px-2 text-[12px] font-semibold text-muted">{label}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* QuestionCard                                                        */
/* ------------------------------------------------------------------ */

type OptionState = "idle" | "picked" | "right" | "wrong" | "missed";

function OptionButton({
  state,
  marker,
  children,
  onClick,
  disabled,
  role,
  checked,
}: {
  state: OptionState;
  marker: React.ReactNode;
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  role: "radio" | "checkbox";
  checked: boolean;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-12 w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-[15px] transition",
        !disabled && "hover:border-ink/30 hover:bg-cream active:scale-[0.995]",
        disabled && "cursor-default",
        state === "idle" && "border-line bg-paper",
        state === "picked" && "border-ink bg-sage/70 ring-2 ring-ink/10",
        state === "right" && "border-moss bg-mint/35",
        state === "wrong" && "border-coral bg-coral/10",
        state === "missed" && "border-dashed border-moss bg-paper",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-[12px] font-bold",
          role === "checkbox" && "rounded-md",
          state === "idle" && "border-line text-muted",
          state === "picked" && "border-ink bg-ink text-lime",
          state === "right" && "border-moss bg-moss text-paper",
          state === "wrong" && "border-coral bg-coral text-paper",
          state === "missed" && "border-moss text-moss",
        )}
      >
        {marker}
      </span>
      <span className="min-w-0 flex-1 pt-0.5">{children}</span>
    </button>
  );
}

const LETTERS = "ABCDEFG";

export interface QuestionCardProps {
  question: ShownQuestion;
  /** 0-based position, shown as "Question n" when given. */
  index?: number;
  total?: number;
  value: AnswerValue;
  onChange?: (v: AnswerValue) => void;
  /** Review mode: the marked result. Needs the full question (with answers). */
  result?: QuestionResultLite | null;
  /** Show the answer key without a student's answer (lecturer preview). */
  reveal?: boolean;
  disabled?: boolean;
  onJump?: (page: number) => void;
  /** Extra controls beside the question header (e.g. a flag button). */
  headerExtra?: React.ReactNode;
  className?: string;
}

export function QuestionCard({ question: q, index, total, value, onChange, result, reveal, disabled, onJump, headerExtra, className }: QuestionCardProps) {
  const review = !!result || !!reveal;
  const locked = review || disabled || !onChange;
  const set = (v: AnswerValue) => !locked && onChange?.(v);
  const inputId = `q-${index ?? "x"}-answer`;

  const header = (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] font-semibold text-muted">
      {index !== undefined && (
        <span className="rounded-full bg-ink px-2.5 py-0.5 text-lime">
          Question {index + 1}
          {total ? ` of ${total}` : ""}
        </span>
      )}
      <span>{TYPE_LABEL[q.type]}</span>
      {q.type === "free" && q.marks ? <span>· {q.marks} marks</span> : null}
      {q.type === "multi" && !review && <span>· pick all that apply</span>}
      {result && (
        <span
          className={cn(
            "ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-0.5",
            result.correct ? "bg-mint/50 text-ink" : result.score > 0 ? "bg-amber/25 text-[#8a5322]" : "bg-coral/15 text-coral",
          )}
        >
          {result.correct ? <Check className="size-3.5" /> : result.score > 0 ? <Minus className="size-3.5" /> : <X className="size-3.5" />}
          {result.correct ? "Correct" : result.score > 0 ? "Partly right" : "Not quite"} · {round1(result.score)}/{round1(result.max)}
        </span>
      )}
      {headerExtra && <span className={cn(!result && "ml-auto")}>{headerExtra}</span>}
    </div>
  );

  let body: React.ReactNode = null;
  if (q.type === "mcq") {
    const opts = q.options ?? [];
    body = (
      <div role="radiogroup" aria-label="Answer options" className="grid gap-2">
        {opts.map((o, i) => {
          const picked = value === i;
          let state: OptionState = picked ? "picked" : "idle";
          if (review && typeof q.answer === "number") state = i === q.answer ? "right" : picked && result ? "wrong" : "idle";
          return (
            <OptionButton key={i} role="radio" checked={picked} state={state} marker={markerFor(state, LETTERS[i])} onClick={() => set(i)} disabled={locked}>
              <Md text={o} inline />
            </OptionButton>
          );
        })}
      </div>
    );
  } else if (q.type === "multi") {
    const opts = q.options ?? [];
    const picked = new Set(Array.isArray(value) ? value : []);
    const right = new Set(q.answers ?? []);
    body = (
      <div role="group" aria-label="Answer options" className="grid gap-2">
        {opts.map((o, i) => {
          const isPicked = picked.has(i);
          let state: OptionState = isPicked ? "picked" : "idle";
          if (review && q.answers) {
            if (right.has(i)) state = isPicked || reveal ? "right" : "missed";
            else state = isPicked && result ? "wrong" : "idle";
          }
          return (
            <OptionButton
              key={i}
              role="checkbox"
              checked={isPicked}
              state={state}
              marker={markerFor(state, isPicked ? <Check className="size-3.5" /> : "")}
              disabled={locked}
              onClick={() => {
                const next = new Set(picked);
                if (next.has(i)) next.delete(i);
                else next.add(i);
                set([...next].sort((a, b) => a - b));
              }}
            >
              <Md text={o} inline />
              {state === "missed" && <span className="ml-2 text-[12px] font-semibold text-moss">also correct</span>}
            </OptionButton>
          );
        })}
      </div>
    );
  } else if (q.type === "tf") {
    body = (
      <div role="radiogroup" aria-label="True or false" className="grid grid-cols-2 gap-2">
        {[true, false].map((b) => {
          const picked = value === b;
          let state: OptionState = picked ? "picked" : "idle";
          if (review && typeof q.answer === "boolean") state = q.answer === b ? "right" : picked && result ? "wrong" : "idle";
          return (
            <OptionButton key={String(b)} role="radio" checked={picked} state={state} marker={markerFor(state, b ? "T" : "F")} onClick={() => set(b)} disabled={locked}>
              <span className="font-semibold">{b ? "True" : "False"}</span>
            </OptionButton>
          );
        })}
      </div>
    );
  } else if (q.type === "fill") {
    const text = typeof value === "string" ? value : "";
    body = (
      <div className="grid gap-2">
        <label htmlFor={inputId} className="sr-only">
          Your answer
        </label>
        <Input
          id={inputId}
          value={text}
          onChange={(e) => set(e.target.value)}
          readOnly={locked}
          placeholder={review && !text ? "No answer given" : "Type the missing word or words"}
          autoComplete="off"
          className={cn(
            "h-12",
            result && (result.correct ? "border-moss bg-mint/25" : "border-coral bg-coral/5"),
            reveal && !result && "hidden",
          )}
        />
        {review && typeof q.answer === "string" && (!result || !result.correct) && (
          <p className="text-[14px]">
            <span className="font-semibold text-moss">Answer: </span>
            {q.answer}
            {q.accept?.length ? <span className="text-muted"> (also accepted: {q.accept.join(", ")})</span> : null}
          </p>
        )}
      </div>
    );
  } else {
    const text = typeof value === "string" ? value : "";
    const words = wordCount(text);
    body = (
      <div className="grid gap-2">
        {!reveal && (
          <>
            <label htmlFor={inputId} className="sr-only">
              Your written answer
            </label>
            <Textarea
              id={inputId}
              value={text}
              onChange={(e) => set(e.target.value)}
              readOnly={locked}
              rows={review ? Math.min(10, Math.max(3, Math.ceil(text.length / 70))) : 7}
              placeholder={review ? "No answer given" : "Write your answer in full sentences."}
              className={cn("min-h-28 resize-y leading-relaxed", review && "bg-cream/60")}
            />
            <div className="text-right text-[12px] text-muted" aria-live="polite">
              {words} {words === 1 ? "word" : "words"}
            </div>
          </>
        )}
        {review && (q.modelAnswer || q.keyPoints?.length) && (
          <div className="rounded-xl bg-sage/60 px-4 py-3 text-[14px]">
            {q.keyPoints?.length ? (
              <>
                <div className="mb-1 font-semibold text-ink-3">A full answer covers</div>
                <ul className="mb-2 list-disc space-y-0.5 pl-5">
                  {q.keyPoints.map((k, i) => (
                    <li key={i}>
                      <Md text={k} inline />
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {q.modelAnswer && (
              <>
                <div className="mb-1 font-semibold text-ink-3">Model answer</div>
                <Md text={q.modelAnswer} />
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  const explanation = q.explanation?.trim();
  const feedback = result?.feedback?.trim();
  // Objective feedback repeats the explanation; written-answer feedback is the marker's own note.
  const showFeedback = !!feedback && (q.type === "free" || !explanation || !feedback.includes(explanation));

  return (
    <div className={cn("rounded-2xl border border-line bg-paper p-4 sm:p-5", className)}>
      {header}
      <div className="mb-4 text-[16px] font-medium leading-relaxed text-ink">
        <Md text={q.prompt} />
      </div>
      {body}
      {review && (showFeedback || explanation || q.pages?.length) ? (
        <div className="mt-4 space-y-2 border-t border-line pt-3 text-[14px] text-ink-3">
          {showFeedback && (
            <div>
              <span className="font-semibold text-ink">{q.type === "free" ? "Marker's note: " : "Note: "}</span>
              <Md text={feedback!} inline />
            </div>
          )}
          {explanation && (
            <div>
              <span className="font-semibold text-ink">Why: </span>
              <Md text={explanation} inline />
            </div>
          )}
          {q.pages?.length ? (
            <div className="text-[13px] text-muted">
              From {onJump ? "" : "page "}
              {onJump ? <PagesInline pages={q.pages} onJump={onJump} /> : [...new Set(q.pages)].slice(0, 4).join(", ")}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PagesInline({ pages, onJump }: { pages: number[]; onJump: (p: number) => void }) {
  return (
    <span className="inline-flex flex-wrap gap-1 align-middle">
      {[...new Set(pages)].slice(0, 4).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onJump(p)}
          className="inline-flex h-6 items-center rounded-md bg-sage px-2 text-[12px] font-bold text-moss transition hover:bg-lime hover:text-ink"
          aria-label={`Open page ${p}`}
        >
          p. {p}
        </button>
      ))}
    </span>
  );
}

function markerFor(state: OptionState, fallback: React.ReactNode): React.ReactNode {
  if (state === "right") return <Check className="size-3.5" />;
  if (state === "wrong") return <X className="size-3.5" />;
  return fallback;
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
