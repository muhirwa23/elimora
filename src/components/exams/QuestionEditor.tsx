"use client";
// The lecturer's inline form for one exam question. The type stays the same; the server checks the edit with the
// same schema the AI's questions go through.
import { useEffect, useState } from "react";
import { History, Plus, X } from "lucide-react";
import { clearDraft, isNetworkError, readDraft, shortHash, useDraftAutosave } from "@/lib/client/offline";
import type { Question } from "@/lib/study/schemas";
import { TYPE_LABEL } from "@/components/study/QuestionCard";
import { Button, cn, ErrorNote, Input, Label, Segmented, Textarea } from "@/components/ui";

const LETTERS = "ABCDEFG";
const OPTION_LIMITS = { mcq: [2, 6], multi: [3, 7] } as const;

type Draft = {
  type: Question["type"];
  prompt: string;
  explanation: string;
  concept: string;
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  marks: string;
  options: string[];
  answerIndex: number;
  answerIndexes: number[];
  answerBool: boolean;
  answerText: string;
  accept: string;
  modelAnswer: string;
  keyPoints: string;
  pages: number[];
};

function toDraft(q: Question): Draft {
  return {
    type: q.type,
    prompt: q.prompt,
    explanation: q.explanation ?? "",
    concept: q.concept ?? "",
    topic: q.topic ?? "",
    difficulty: q.difficulty ?? "medium",
    marks: String(q.marks ?? (q.type === "free" ? 4 : 1)),
    options: q.type === "mcq" || q.type === "multi" ? [...q.options] : [],
    answerIndex: q.type === "mcq" ? q.answer : 0,
    answerIndexes: q.type === "multi" ? [...q.answers] : [],
    answerBool: q.type === "tf" ? q.answer : true,
    answerText: q.type === "fill" ? q.answer : "",
    accept: q.type === "fill" ? q.accept.join("\n") : "",
    modelAnswer: q.type === "free" ? q.modelAnswer : "",
    keyPoints: q.type === "free" ? q.keyPoints.join("\n") : "",
    pages: q.pages ?? [],
  };
}

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

/** The draft as a question object; marks are left off an objective question worth 1, as older questions are. */
export function fromDraft(d: Draft): Record<string, unknown> {
  const marks = Math.round(Number(d.marks));
  const common = {
    type: d.type,
    prompt: d.prompt.trim(),
    explanation: d.explanation.trim(),
    concept: d.concept.trim() || "General",
    difficulty: d.difficulty,
    pages: d.pages,
    ...(d.topic.trim() ? { topic: d.topic.trim() } : {}),
  };
  const objMarks = Number.isFinite(marks) && marks > 1 ? { marks } : {};
  switch (d.type) {
    case "mcq":
      return { ...common, ...objMarks, options: d.options.map((o) => o.trim()), answer: d.answerIndex };
    case "multi":
      return { ...common, ...objMarks, options: d.options.map((o) => o.trim()), answers: [...d.answerIndexes].sort((a, b) => a - b) };
    case "tf":
      return { ...common, ...objMarks, answer: d.answerBool };
    case "fill":
      return { ...common, ...objMarks, answer: d.answerText.trim(), accept: lines(d.accept) };
    case "free":
      return { ...common, marks: Number.isFinite(marks) ? marks : 4, modelAnswer: d.modelAnswer.trim(), keyPoints: lines(d.keyPoints) };
  }
}

/** Loads the question schema (and zod) only when a lecturer saves, so students' exam pages don't download it. */
async function loadSchemaCheck(): Promise<((q: unknown) => boolean) | undefined> {
  try {
    const { questionSchema } = await import("@/lib/study/schemas");
    return (q) => questionSchema.safeParse(q).success;
  } catch {
    return undefined; // offline and not downloaded yet: the server checks anyway
  }
}

/** A plain-words problem with the draft before it is sent, or "". The server checks again. */
export function draftProblem(d: Draft, schemaCheck?: (q: unknown) => boolean): string {
  if (!d.prompt.trim()) return "Write the question.";
  const marks = Number(d.marks);
  if (!Number.isInteger(marks) || marks < 1 || marks > 20) return "Marks should be a whole number from 1 to 20.";
  if (d.type === "mcq" || d.type === "multi") {
    if (d.options.some((o) => !o.trim())) return "Fill in every option or remove the empty ones.";
    if (d.type === "mcq" && (d.answerIndex < 0 || d.answerIndex >= d.options.length)) return "Pick the correct option.";
    if (d.type === "multi" && !d.answerIndexes.length) return "Pick every correct option.";
  }
  if (d.type === "fill" && !d.answerText.trim()) return "Write the expected answer.";
  if (d.type === "free" && !d.modelAnswer.trim()) return "Write a model answer.";
  if (d.type === "free" && !lines(d.keyPoints).length) return "Add at least one key point.";
  if (schemaCheck && !schemaCheck(fromDraft(d))) return "Some answers in this question aren't complete yet.";
  return "";
}

export function QuestionEditor({
  question,
  index,
  onSave,
  onCancel,
  warning,
  draftKey,
}: {
  question: Question;
  index: number;
  onSave: (q: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
  /** Shown above the buttons, e.g. that students who already answered keep their marks. */
  warning?: string;
  /** Where unsaved edits are kept on this device (default: from the question's place and text). */
  draftKey?: string;
}) {
  // Unsaved edits are kept on this device, so a reload, a closed tab or a lost connection doesn't lose them.
  const key = `exam-question:${draftKey ?? `${index}:${shortHash(`${question.type}:${question.prompt}`)}`}`;
  const [original] = useState(() => toDraft(question));
  const [kept] = useState(() => {
    const k = readDraft<Draft>(key);
    return k && k.type === question.type && JSON.stringify(k) !== JSON.stringify(original) ? k : null;
  });
  const [d, setD] = useState<Draft>(() => kept ?? original);
  const [restored, setRestored] = useState(kept !== null);
  const changed = JSON.stringify(d) !== JSON.stringify(original);
  useDraftAutosave(key, d, changed);
  // Back to the saved question: nothing to keep.
  useEffect(() => {
    if (!changed) clearDraft(key);
  }, [changed, key]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const id = (f: string) => `q${index}-${f}`;

  async function save() {
    const p = draftProblem(d, await loadSchemaCheck());
    if (p) {
      setError(p);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSave(fromDraft(d));
      clearDraft(key);
    } catch (e) {
      setError(
        isNetworkError(e)
          ? "You're offline, so the question isn't saved yet. Your changes are kept on this device. Press Save again when you're back online."
          : e instanceof Error
            ? e.message
            : "We couldn't save the question. Try again.",
      );
      setBusy(false);
    }
  }

  const limits = d.type === "mcq" || d.type === "multi" ? OPTION_LIMITS[d.type] : null;

  function removeOption(i: number) {
    setD((x) => ({
      ...x,
      options: x.options.filter((_, j) => j !== i),
      answerIndex: x.answerIndex === i ? 0 : x.answerIndex > i ? x.answerIndex - 1 : x.answerIndex,
      answerIndexes: x.answerIndexes.filter((a) => a !== i).map((a) => (a > i ? a - 1 : a)),
    }));
  }

  return (
    <form
      className="grid gap-4 rounded-[var(--radius-card)] border border-ink/20 bg-paper p-4 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      aria-label={`Edit question ${index + 1}`}
    >
      <div className="flex items-center gap-2 text-[12px] font-semibold text-muted">
        <span className="rounded-full bg-ink px-2.5 py-0.5 text-lime">Editing question {index + 1}</span>
        <span>{TYPE_LABEL[d.type]}</span>
      </div>
      {restored && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-sage/80 px-3 py-2 text-[13px] text-ink-2" role="status">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <History className="size-4 shrink-0 text-moss" aria-hidden />
            We kept the changes you hadn&apos;t saved yet.
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => {
              clearDraft(key);
              setD(original);
              setRestored(false);
            }}
          >
            Start over
          </Button>
        </div>
      )}

      <label className="block" htmlFor={id("prompt")}>
        <Label>Question</Label>
        <Textarea id={id("prompt")} rows={3} maxLength={4000} value={d.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      </label>

      {limits && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-[13px] font-semibold text-ink-3">
            Options <span className="font-normal text-muted">{d.type === "mcq" ? "· tick the correct one" : "· tick every correct one"}</span>
          </legend>
          {d.options.map((o, i) => {
            const on = d.type === "mcq" ? d.answerIndex === i : d.answerIndexes.includes(i);
            return (
              <div key={i} className="flex items-center gap-2">
                <button
                  type="button"
                  role={d.type === "mcq" ? "radio" : "checkbox"}
                  aria-checked={on}
                  aria-label={`Option ${LETTERS[i]} is correct`}
                  onClick={() =>
                    d.type === "mcq"
                      ? set({ answerIndex: i })
                      : set({ answerIndexes: on ? d.answerIndexes.filter((a) => a !== i) : [...d.answerIndexes, i] })
                  }
                  className={cn(
                    "grid size-11 shrink-0 place-items-center rounded-xl border font-bold transition",
                    on ? "border-moss bg-moss text-paper" : "border-line bg-paper text-ink-3 hover:border-ink/30",
                  )}
                >
                  {LETTERS[i]}
                </button>
                <Input aria-label={`Option ${LETTERS[i]}`} value={o} maxLength={500} onChange={(e) => set({ options: d.options.map((x, j) => (j === i ? e.target.value : x)) })} />
                <Button
                  type="button"
                  variant="ghost"
                  className="size-11 shrink-0 px-0"
                  aria-label={`Remove option ${LETTERS[i]}`}
                  disabled={d.options.length <= limits[0]}
                  onClick={() => removeOption(i)}
                  icon={<X className="size-4" />}
                />
              </div>
            );
          })}
          {d.options.length < limits[1] && (
            <Button type="button" variant="soft" className="min-h-11 self-start" icon={<Plus className="size-4" />} onClick={() => set({ options: [...d.options, ""] })}>
              Add an option
            </Button>
          )}
        </fieldset>
      )}

      {d.type === "tf" && (
        <div>
          <Label>Correct answer</Label>
          <Segmented
            value={d.answerBool ? "true" : "false"}
            onChange={(v) => set({ answerBool: v === "true" })}
            options={[
              { value: "true", label: "True" },
              { value: "false", label: "False" },
            ]}
          />
        </div>
      )}

      {d.type === "fill" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block" htmlFor={id("answer")}>
            <Label>Expected answer</Label>
            <Input id={id("answer")} value={d.answerText} maxLength={200} onChange={(e) => set({ answerText: e.target.value })} />
          </label>
          <label className="block" htmlFor={id("accept")}>
            <Label hint="one per line">Other answers to accept</Label>
            <Textarea id={id("accept")} rows={2} value={d.accept} onChange={(e) => set({ accept: e.target.value })} />
          </label>
        </div>
      )}

      {d.type === "free" && (
        <>
          <label className="block" htmlFor={id("model")}>
            <Label>Model answer</Label>
            <Textarea id={id("model")} rows={3} maxLength={4000} value={d.modelAnswer} onChange={(e) => set({ modelAnswer: e.target.value })} />
          </label>
          <label className="block" htmlFor={id("points")}>
            <Label hint="one per line">Key points a full answer makes</Label>
            <Textarea id={id("points")} rows={4} value={d.keyPoints} onChange={(e) => set({ keyPoints: e.target.value })} />
          </label>
        </>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block" htmlFor={id("marks")}>
          <Label>Marks</Label>
          <Input id={id("marks")} type="number" inputMode="numeric" min={1} max={20} value={d.marks} onChange={(e) => set({ marks: e.target.value })} />
        </label>
        <label className="block sm:col-span-2" htmlFor={id("topic")}>
          <Label hint="optional, e.g. the syllabus unit">Topic</Label>
          <Input id={id("topic")} value={d.topic} maxLength={80} onChange={(e) => set({ topic: e.target.value })} placeholder="e.g. Cell structure" />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block" htmlFor={id("concept")}>
          <Label>Idea it tests</Label>
          <Input id={id("concept")} value={d.concept} maxLength={120} onChange={(e) => set({ concept: e.target.value })} />
        </label>
        <div>
          <Label>Difficulty</Label>
          <Segmented
            value={d.difficulty}
            onChange={(v) => set({ difficulty: v })}
            options={[
              { value: "easy", label: "Easy" },
              { value: "medium", label: "Medium" },
              { value: "hard", label: "Hard" },
            ]}
          />
        </div>
      </div>

      <label className="block" htmlFor={id("explanation")}>
        <Label hint="students see it after they hand in">Explanation</Label>
        <Textarea id={id("explanation")} rows={2} maxLength={4000} value={d.explanation} onChange={(e) => set({ explanation: e.target.value })} />
      </label>

      {warning && <p className="rounded-xl bg-amber/20 px-3 py-2 text-[13px] text-[#7a4a1d]">{warning}</p>}
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="ghost"
          size="lg"
          onClick={() => {
            clearDraft(key);
            onCancel();
          }}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button type="submit" size="lg" loading={busy}>
          Save and mark as checked
        </Button>
      </div>
    </form>
  );
}
