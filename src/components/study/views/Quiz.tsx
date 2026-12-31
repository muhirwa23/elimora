"use client";
import { useMemo, useState } from "react";
import type { z } from "zod";
import { ArrowLeft, ArrowRight, Layers, Pencil, Plus, RotateCcw, Settings2, Sparkles, Trash2 } from "lucide-react";
import type { Question, QuestionType, quizSchema } from "@/lib/study/schemas";
import { api } from "@/lib/client/api";
import { clearDraft, isNetworkError, newRequestId, readDraft, sendJson, shortHash, useDraftAutosave, useWhenBackOnline } from "@/lib/client/offline";
import { RetryNote } from "@/components/offline/RetryNote";
import { Badge, Button, cn, ErrorNote, Input, Label, Modal, Segmented, Textarea } from "@/components/ui";
import { conceptBreakdown, gradeLocal, isAnswered, pct, QuestionCard, ScoreRing, TYPE_LABEL, type AnswerValue, type QuestionResultLite } from "../QuestionCard";
import type { StudyViewProps } from "../types";

type QuizContent = z.infer<typeof quizSchema>;

// The question types in the schema's order, from the labels (every type has one), so this screen and the exam
// builder that uses its type picker don't download zod and the schemas just for the list.
const QUESTION_TYPES = Object.keys(TYPE_LABEL) as QuestionType[];

interface Graded {
  results: (QuestionResultLite & { concept: string })[];
  score: number;
  maxScore: number;
  weakConcepts: { concept: string; correct: number; total: number }[];
}

export function QuizView(props: StudyViewProps<QuizContent>) {
  const [editing, setEditing] = useState(false);
  const [round, setRound] = useState(0);
  if (editing && props.access === "manage") {
    return (
      <QuizEditor
        setId={props.set.id}
        content={props.content}
        onDone={(saved) => {
          setEditing(false);
          if (saved) {
            props.refresh();
            setRound((r) => r + 1);
          }
        }}
      />
    );
  }
  return (
    <QuizRunner
      key={round}
      {...props}
      onEdit={() => setEditing(true)}
      onRestart={() => {
        clearDraft(quizDraftKey(props.set.id, props.content.questions));
        setRound((r) => r + 1);
      }}
    />
  );
}

/** Where a quiz in progress is kept on this device; a changed quiz gets a new key, so old answers don't carry over. */
function quizDraftKey(setId: string, questions: Question[]) {
  return `quiz:${setId}:${shortHash(questions.map((q) => `${q.type}:${q.prompt}`).join("\n"))}`;
}

interface QuizDraft {
  idx: number;
  answers: Record<string, AnswerValue>;
  checked: Record<number, QuestionResultLite>;
  /** This try at the quiz, so a hand-in sent again (after a reload too) is marked once. */
  runId?: string;
}

/** The id the server de-duplicates a hand-in on: the same try with the same answers is marked once. */
function quizClientId(runId: string, answers: Record<string, unknown>): string {
  return `${runId}:${shortHash(JSON.stringify(answers))}`;
}

/* ------------------------------------------------------------------ */
/* Taking the quiz                                                     */
/* ------------------------------------------------------------------ */

function QuizRunner({ set, content, access, onJump, onOpenTool, onEdit, onRestart }: StudyViewProps<QuizContent> & { onEdit: () => void; onRestart: () => void }) {
  const questions = content.questions;
  // A quiz in progress is kept on this device, so a reload or a dropped connection doesn't lose the answers.
  const draftKey = quizDraftKey(set.id, questions);
  const [saved] = useState(() => readDraft<QuizDraft>(draftKey));
  const [idx, setIdx] = useState(() => Math.min(Math.max(0, saved?.idx ?? 0), questions.length - 1));
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() => saved?.answers ?? {});
  const [checked, setChecked] = useState<Record<number, QuestionResultLite>>(() => saved?.checked ?? {});
  const [runId] = useState(() => (typeof saved?.runId === "string" && saved.runId ? saved.runId : newRequestId()));
  const [graded, setGraded] = useState<Graded | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [offlineError, setOfflineError] = useState(false);
  const started = Object.keys(answers).length > 0;
  const draftValue = useMemo(() => ({ idx, answers, checked, runId }) satisfies QuizDraft, [idx, answers, checked, runId]);
  useDraftAutosave(draftKey, draftValue, started && !graded);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const q = questions[idx];
  const value = answers[String(idx)];
  const answered = isAnswered(q.type, value);
  const result = checked[idx];
  const last = idx === questions.length - 1;
  const objective = q.type !== "free";

  async function finish() {
    setSubmitting(true);
    setError("");
    setOfflineError(false);
    try {
      // Retried on a poor connection; the id makes sure the server marks it (and counts it) once.
      const out = await sendJson<Graded>(`/api/study-sets/${set.id}/attempt`, { answers, clientId: quizClientId(runId, answers) }, { retries: 2, timeoutMs: 90_000 });
      clearDraft(draftKey);
      setGraded(out);
    } catch (e) {
      if (isNetworkError(e)) {
        setOfflineError(true);
        setError("We couldn't reach Algojua to mark your quiz. Your answers are saved on this device. We'll try again when you're back online.");
      } else {
        setError(e instanceof Error ? e.message : "We couldn't mark your quiz. Try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }
  // Marking that failed for want of a connection goes again when the connection is back.
  useWhenBackOnline(() => void finish(), offlineError && !submitting);

  if (graded) {
    return <QuizResults questions={questions} answers={answers} graded={graded} onJump={onJump} onOpenTool={onOpenTool} onRestart={onRestart} />;
  }

  const progress = ((idx + (result || (!objective && answered) ? 1 : 0)) / questions.length) * 100;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between text-[12px] font-semibold text-muted">
            <span>
              Question {idx + 1} of {questions.length}
            </span>
            <span>{Object.values(checked).filter((r) => r.correct).length} right so far</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-sage"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            aria-label="Quiz progress"
          >
            <div className="h-full rounded-full bg-moss transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress}%` }} />
          </div>
        </div>
        {access === "manage" && (
          <Button variant="ghost" size="sm" icon={<Pencil className="size-4" />} onClick={onEdit} aria-label="Edit questions">
            <span className="hidden sm:inline">Edit</span>
          </Button>
        )}
        {onOpenTool && (
          <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)} aria-label="Make a new quiz with other settings" className="px-2">
            <Settings2 className="size-4" />
          </Button>
        )}
      </div>

      <QuestionCard
        key={idx}
        question={q}
        index={idx}
        total={questions.length}
        value={value}
        onChange={(v) => setAnswers((a) => ({ ...a, [String(idx)]: v }))}
        result={result}
        onJump={onJump}
      />

      {!objective && <p className="text-[13px] text-muted">Written answers are marked when you finish the quiz.</p>}
      {error &&
        (offlineError ? (
          <RetryNote offline onRetry={finish} busy={submitting} retryLabel="Try again">
            {error}
          </RetryNote>
        ) : (
          <ErrorNote>{error}</ErrorNote>
        ))}

      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0} icon={<ArrowLeft className="size-4" />} aria-label="Previous question">
          <span className="hidden sm:inline">Back</span>
        </Button>
        <div className="flex-1" />
        {objective && !result && !last && (
          <Button variant="ghost" onClick={() => setIdx((i) => i + 1)} aria-label="Skip this question">
            Skip
          </Button>
        )}
        {objective && !result && last && (
          <Button variant="ghost" onClick={finish} loading={submitting}>
            Finish
          </Button>
        )}
        {objective && !result && (
          <Button size="lg" variant="lime" disabled={!answered} onClick={() => setChecked((c) => ({ ...c, [idx]: gradeLocal(q, value)! }))}>
            Check
          </Button>
        )}
        {(result || !objective) &&
          (last ? (
            <Button size="lg" onClick={finish} loading={submitting}>
              {submitting ? "Marking…" : "See my results"}
            </Button>
          ) : (
            <Button size="lg" onClick={() => setIdx((i) => i + 1)}>
              Next <ArrowRight className="size-4" />
            </Button>
          ))}
      </div>

      {onOpenTool && (
        <NewQuizModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onMake={(opts) => {
            setSettingsOpen(false);
            onOpenTool("quiz", opts);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

function QuizResults({
  questions,
  answers,
  graded,
  onJump,
  onOpenTool,
  onRestart,
}: {
  questions: Question[];
  answers: Record<string, AnswerValue>;
  graded: Graded;
  onJump: (p: number) => void;
  onOpenTool?: StudyViewProps<unknown>["onOpenTool"];
  onRestart: () => void;
}) {
  const [filter, setFilter] = useState<"all" | "wrong">("all");
  const percent = pct(graded.score, graded.maxScore) ?? 0;
  const right = graded.results.filter((r) => r.correct).length;
  const breakdown = conceptBreakdown(graded.results);
  const message =
    percent >= 85
      ? "Excellent work."
      : percent >= 70
        ? "Good work. A little more practice and you've got it."
        : percent >= 40
          ? "You're getting there. Look at the topics below."
          : "A good start. Let's go over the basics again.";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-sage/60 px-4 py-6 text-center">
        <ScoreRing percent={percent} label={`${round1(graded.score)} of ${round1(graded.maxScore)} marks`} />
        <div>
          <h3 className="text-[18px] font-bold">{message}</h3>
          <p className="mt-0.5 text-sm text-muted">
            {right} of {questions.length} questions fully right.
          </p>
        </div>
        <Button variant="outline" icon={<RotateCcw className="size-4" />} onClick={onRestart}>
          Try again
        </Button>
      </div>

      {graded.weakConcepts.length > 0 && (
        <section aria-labelledby="weak-heading" className="rounded-2xl border border-line bg-paper p-4">
          <h3 id="weak-heading" className="text-[15px] font-bold">
            Worth another look
          </h3>
          <p className="mb-3 text-[13px] text-muted">These topics cost you the most marks.</p>
          <ul className="grid gap-2">
            {graded.weakConcepts.map((w) => (
              <li key={w.concept} className="flex flex-wrap items-center gap-2 rounded-xl bg-cream px-3 py-2.5">
                <span className="min-w-0 flex-1 font-semibold">{w.concept}</span>
                <Badge tone={w.total && w.correct / w.total < 0.4 ? "coral" : "amber"}>
                  {w.correct}/{w.total} right
                </Badge>
                {onOpenTool && (
                  <Button size="sm" variant="soft" icon={<Sparkles className="size-3.5" />} onClick={() => onOpenTool("whiteboard", { focus: w.concept })}>
                    Explain it
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {onOpenTool && (
            <Button className="mt-3 w-full sm:w-auto" variant="outline" icon={<Layers className="size-4" />} onClick={() => onOpenTool("flashcards")}>
              Practise with flashcards
            </Button>
          )}
        </section>
      )}

      {breakdown.length > 1 && (
        <section aria-label="Score by topic" className="grid gap-2">
          {breakdown.map((c) => (
            <div key={c.concept} className="flex items-center gap-3 text-[13px]">
              <span className="w-28 shrink-0 truncate font-medium sm:w-40" title={c.concept}>
                {c.concept}
              </span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-sage">
                <div
                  className={cn("h-full rounded-full", c.ratio < 0.4 ? "bg-coral" : c.ratio < 0.7 ? "bg-amber" : "bg-moss")}
                  style={{ width: `${Math.max(4, Math.round(c.ratio * 100))}%` }}
                />
              </div>
              <span className="w-10 text-right font-semibold tabular-nums">{Math.round(c.ratio * 100)}%</span>
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="review-heading" className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 id="review-heading" className="text-[15px] font-bold">
            Your answers
          </h3>
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "wrong", label: "To fix" },
            ]}
          />
        </div>
        {questions.map((q, i) =>
          filter === "wrong" && graded.results[i]?.correct ? null : (
            <QuestionCard key={i} question={q} index={i} total={questions.length} value={answers[String(i)]} result={graded.results[i]} onJump={onJump} />
          ),
        )}
        {filter === "wrong" && graded.results.every((r) => r.correct) && <p className="text-sm text-muted">Nothing to fix. Every answer was right.</p>}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* New quiz settings                                                   */
/* ------------------------------------------------------------------ */

function NewQuizModal({
  open,
  onClose,
  onMake,
}: {
  open: boolean;
  onClose: () => void;
  onMake: (o: { count: number; difficulty: "easy" | "medium" | "hard" | "mixed"; types: QuestionType[] }) => void;
}) {
  const [count, setCount] = useState(10);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard" | "mixed">("mixed");
  const [types, setTypes] = useState<QuestionType[]>(["mcq", "tf"]);
  return (
    <Modal open={open} onClose={onClose} title="Make a new quiz">
      <div className="grid gap-5">
        <label className="block">
          <Label hint={`${count} questions`}>How many questions</Label>
          <input
            type="range"
            min={5}
            max={30}
            step={1}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="h-8 w-full accent-[var(--color-moss)]"
            aria-valuetext={`${count} questions`}
          />
        </label>
        <div>
          <Label>Difficulty</Label>
          <Segmented
            value={difficulty}
            onChange={setDifficulty}
            options={[
              { value: "easy", label: "Easy" },
              { value: "medium", label: "Medium" },
              { value: "hard", label: "Hard" },
              { value: "mixed", label: "Mixed" },
            ]}
          />
        </div>
        <TypePicker value={types} onChange={setTypes} />
        <Button size="lg" variant="lime" disabled={!types.length} onClick={() => onMake({ count, difficulty, types })} icon={<Sparkles className="size-4" />}>
          Make quiz
        </Button>
      </div>
    </Modal>
  );
}

export function TypePicker({ value, onChange }: { value: QuestionType[]; onChange: (v: QuestionType[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-semibold text-ink-3">Question types</legend>
      <div className="flex flex-wrap gap-2">
        {QUESTION_TYPES.map((t) => {
          const on = value.includes(t);
          return (
            <button
              key={t}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => onChange(on ? value.filter((x) => x !== t) : QUESTION_TYPES.filter((x) => x === t || value.includes(x)))}
              className={cn(
                "min-h-10 rounded-xl border px-3 text-[13px] font-semibold transition",
                on ? "border-ink bg-ink text-lime" : "border-line bg-paper text-ink-3 hover:border-ink/30",
              )}
            >
              {TYPE_LABEL[t]}
            </button>
          );
        })}
      </div>
      {!value.length && <p className="mt-1.5 text-[12px] text-coral">Pick at least one type.</p>}
    </fieldset>
  );
}

/* ------------------------------------------------------------------ */
/* Lecturer editing                                                    */
/* ------------------------------------------------------------------ */

function QuizEditor({ setId, content, onDone }: { setId: string; content: QuizContent; onDone: (saved: boolean) => void }) {
  const [qs, setQs] = useState<Question[]>(() => structuredClone(content.questions));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const update = (i: number, patch: Partial<Question>) => setQs((all) => all.map((q, j) => (j === i ? ({ ...q, ...patch } as Question) : q)));

  async function save() {
    setSaving(true);
    setError("");
    try {
      const cleaned = qs.map(cleanQuestion);
      const problem = cleaned.findIndex((q) => checkQuestion(q));
      if (problem >= 0) throw new Error(`Question ${problem + 1}: ${checkQuestion(cleaned[problem])}`);
      await api(`/api/study-sets/${setId}`, { method: "PATCH", body: { content: { ...content, questions: cleaned } } });
      onDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the changes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 className="text-[15px] font-bold">Edit questions</h3>
        <span className="text-[12px] text-muted">Students see your changes once you save.</span>
      </div>
      {qs.map((q, i) => (
        <div key={i} className="grid gap-3 rounded-2xl border border-line bg-paper p-4">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-muted">
            <span className="rounded-full bg-ink px-2.5 py-0.5 text-lime">Question {i + 1}</span>
            <span>{TYPE_LABEL[q.type]}</span>
            <button
              type="button"
              onClick={() => setQs((all) => all.filter((_, j) => j !== i))}
              disabled={qs.length <= 1}
              className="ml-auto rounded-lg p-2 text-muted hover:bg-coral/10 hover:text-coral disabled:opacity-40"
              aria-label={`Remove question ${i + 1}`}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
          <label className="block">
            <Label>Question</Label>
            <Textarea rows={2} value={q.prompt} onChange={(e) => update(i, { prompt: e.target.value })} />
          </label>

          {(q.type === "mcq" || q.type === "multi") && (
            <fieldset className="grid gap-2">
              <legend className="mb-1.5 text-[13px] font-semibold text-ink-3">Options (tick the right {q.type === "mcq" ? "one" : "ones"})</legend>
              {q.options.map((o, oi) => {
                const on = q.type === "mcq" ? q.answer === oi : q.answers.includes(oi);
                return (
                  <div key={oi} className="flex items-center gap-2">
                    <input
                      type={q.type === "mcq" ? "radio" : "checkbox"}
                      name={`answer-${i}`}
                      checked={on}
                      onChange={() =>
                        q.type === "mcq"
                          ? update(i, { answer: oi })
                          : update(i, { answers: on ? q.answers.filter((x) => x !== oi) : [...q.answers, oi].sort((a, b) => a - b) })
                      }
                      className="size-5 shrink-0 accent-[var(--color-moss)]"
                      aria-label={`Option ${oi + 1} is correct`}
                    />
                    <Input value={o} aria-label={`Option ${oi + 1}`} onChange={(e) => update(i, { options: q.options.map((x, k) => (k === oi ? e.target.value : x)) })} />
                    <button
                      type="button"
                      className="rounded-lg p-2 text-muted hover:bg-coral/10 hover:text-coral disabled:opacity-40"
                      disabled={q.options.length <= (q.type === "mcq" ? 2 : 3)}
                      aria-label={`Remove option ${oi + 1}`}
                      onClick={() => update(i, removeOption(q, oi))}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                );
              })}
              {q.options.length < (q.type === "mcq" ? 6 : 7) && (
                <Button size="sm" variant="ghost" className="justify-self-start" icon={<Plus className="size-3.5" />} onClick={() => update(i, { options: [...q.options, ""] })}>
                  Add option
                </Button>
              )}
            </fieldset>
          )}

          {q.type === "tf" && (
            <div>
              <Label>Correct answer</Label>
              <Segmented
                value={q.answer ? "true" : "false"}
                onChange={(v) => update(i, { answer: v === "true" })}
                options={[
                  { value: "true", label: "True" },
                  { value: "false", label: "False" },
                ]}
              />
            </div>
          )}

          {q.type === "fill" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <Label>Correct answer</Label>
                <Input value={q.answer} onChange={(e) => update(i, { answer: e.target.value })} />
              </label>
              <label className="block">
                <Label hint="comma separated">Also accept</Label>
                <Input value={q.accept.join(",")} onChange={(e) => update(i, { accept: e.target.value.split(",") })} />
              </label>
            </div>
          )}

          {q.type === "free" && (
            <>
              <label className="block">
                <Label>Model answer</Label>
                <Textarea rows={3} value={q.modelAnswer} onChange={(e) => update(i, { modelAnswer: e.target.value })} />
              </label>
              <label className="block">
                <Label hint="one per line">Key points for marks</Label>
                <Textarea rows={3} value={q.keyPoints.join("\n")} onChange={(e) => update(i, { keyPoints: e.target.value.split("\n") })} />
              </label>
              <label className="block w-32">
                <Label>Marks</Label>
                <Input type="number" min={1} max={20} value={q.marks} onChange={(e) => update(i, { marks: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} />
              </label>
            </>
          )}

          <label className="block">
            <Label>Explanation</Label>
            <Textarea rows={2} value={q.explanation} onChange={(e) => update(i, { explanation: e.target.value })} />
          </label>
        </div>
      ))}
      <ErrorNote>{error}</ErrorNote>
      <div className="sticky bottom-0 flex gap-2 border-t border-line bg-paper/95 py-3 backdrop-blur">
        <Button variant="ghost" onClick={() => onDone(false)} disabled={saving}>
          Cancel
        </Button>
        <div className="flex-1" />
        <Button onClick={save} loading={saving}>
          Save changes
        </Button>
      </div>
    </div>
  );
}

function removeOption(q: Extract<Question, { type: "mcq" | "multi" }>, oi: number): Partial<Question> {
  const options = q.options.filter((_, k) => k !== oi);
  const shift = (x: number) => (x > oi ? x - 1 : x);
  if (q.type === "mcq") return { options, answer: q.answer === oi ? 0 : shift(q.answer) } as Partial<Question>;
  return { options, answers: q.answers.filter((x) => x !== oi).map(shift) } as Partial<Question>;
}

function cleanQuestion(q: Question): Question {
  const base = { ...q, prompt: q.prompt.trim(), explanation: q.explanation.trim() };
  if (base.type === "fill") return { ...base, answer: base.answer.trim(), accept: base.accept.map((s) => s.trim()).filter(Boolean) };
  if (base.type === "free") return { ...base, modelAnswer: base.modelAnswer.trim(), keyPoints: base.keyPoints.map((s) => s.trim()).filter(Boolean) };
  if (base.type === "mcq" || base.type === "multi") return { ...base, options: base.options.map((s) => s.trim()) };
  return base;
}

function checkQuestion(q: Question): string {
  if (!q.prompt) return "write the question.";
  if ((q.type === "mcq" || q.type === "multi") && q.options.some((o) => !o)) return "fill in every option or remove the empty one.";
  if (q.type === "mcq" && (q.answer < 0 || q.answer >= q.options.length)) return "tick the right option.";
  if (q.type === "multi" && !q.answers.length) return "tick at least one right option.";
  if (q.type === "fill" && !q.answer) return "add the correct answer.";
  if (q.type === "free" && !q.keyPoints.length) return "add at least one key point.";
  if (q.type === "free" && !q.modelAnswer) return "add a model answer.";
  return "";
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
