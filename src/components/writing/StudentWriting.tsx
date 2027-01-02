"use client";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronDown, CloudOff, Plus, Sparkles, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Badge, Button, Card, cn, ErrorNote, Input, Textarea } from "@/components/ui";
import { FEEDBACK_ROUNDS, paragraphs, TASK_KIND_LABEL, wordCount, COACHES_PLANNING, type Stage } from "@/lib/writing/text";
import { CoachPanel } from "./CoachPanel";
import { FeedbackView } from "./FeedbackView";
import { fieldsOf, loadRestore, useAutosave, type Fields, type SaveState } from "./useAutosave";
import { dueLabel, STAGE_LABEL, wordRange, type CoachMessage, type FeedbackExtras, type WritingTask, type WritingWork } from "./types";

const ORDER: Stage[] = ["understand", "plan", "draft", "feedback", "submitted"];
/** Stage names that fit five across a 360 px phone. */
const SHORT: Record<Stage, string> = { understand: "Task", plan: "Plan", draft: "Draft", feedback: "Review", submitted: "Hand in" };

/** This device's text from before a conflict, every part labelled, so the student can copy any of it back. */
function conflictText(f: Fields): string {
  const plan = f.outline.filter((p) => p.text.trim() || p.children.some((c) => c.trim()))
    .map((p, i) => [`${i + 1}. ${p.text}`, ...p.children.filter((c) => c.trim()).map((c) => `   - ${c}`)].join("\n")).join("\n");
  return [
    f.restatement.trim() && `The task in your words:\n${f.restatement}`,
    plan && `Your plan:\n${plan}`,
    f.body.trim() && `Your writing:\n${f.body}`,
    f.reflection.trim() && `Your reflection:\n${f.reflection}`,
  ].filter(Boolean).join("\n\n");
}

function SaveNote({ state, savedAt }: { state: SaveState; savedAt: Date | null }) {
  if (state === "offline") return <span className="flex items-center gap-1 text-[12px] text-amber"><CloudOff className="size-3.5" />Saved on this device. It will save online when you reconnect.</span>;
  if (state === "error") return <span className="text-[12px] text-coral">Not saved. Check your connection; your text is kept on this device.</span>;
  if (state === "saving" || state === "waiting") return <span className="text-[12px] text-muted">Saving…</span>;
  return <span className="flex items-center gap-1 text-[12px] text-muted"><Check className="size-3.5" />{savedAt ? `Saved ${savedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : "Saved"}</span>;
}

export function StudentWriting({ task, sources, course, initial, initialMessages, closed }: {
  task: WritingTask;
  sources: { id: string; title: string }[];
  course: { id: string; name: string };
  initial: WritingWork;
  initialMessages: CoachMessage[];
  closed: boolean;
}) {
  const [work, setWork] = useState(initial);
  const [messages, setMessages] = useState(initialMessages);
  const [view, setView] = useState<Stage>(initial.submittedAt ? "submitted" : initial.stage);
  const [restore] = useState(() => loadRestore(initial));
  const [conflictCopy, setConflictCopy] = useState<Fields | null>(restore.conflict);
  const [fields, setFields] = useState<Fields>(() => restore.fields ?? fieldsOf(initial));
  const [now] = useState(() => Date.now());
  const onReplaced = useCallback((w: WritingWork, mine: Fields | null) => {
    setWork(w);
    setFields(fieldsOf(w));
    if (w.submittedAt) setView("submitted");
    if (mine) setConflictCopy(mine);
  }, []);
  const save = useAutosave(task.id, initial, restore, onReplaced);
  const [showBrief, setShowBrief] = useState(initial.stage === "understand");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const submitted = Boolean(work.submittedAt);
  const locked = submitted || closed;
  const coachOn = task.coachLevel !== "off";
  const planningCoach = COACHES_PLANNING(task.coachLevel);
  const words = wordCount(fields.body);
  const paras = useMemo(() => paragraphs(fields.body), [fields.body]);
  const feedbacks = messages.filter((m) => m.extras?.feedback).map((m) => m.extras!.feedback as FeedbackExtras);
  const roundsLimit = FEEDBACK_ROUNDS[task.coachLevel];

  function update(patch: Partial<Fields>) {
    if (locked) return;
    const next = { ...fields, ...patch };
    setFields(next);
    save.change(next);
  }

  function go(stage: Stage) {
    setView(stage);
    if (locked || stage === "submitted") return;
    const at = ORDER.indexOf(fields.stage);
    if (ORDER.indexOf(stage) > at) update({ stage: stage as Fields["stage"] });
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement | HTMLInputElement>) {
    const text = e.clipboardData.getData("text/plain");
    save.notePaste(text, wordCount(text));
  }

  async function submit() {
    setSubmitError(null);
    setSubmitting(true);
    try {
      const ok = await save.flushNow();
      if (!ok) throw new ApiError(0, "Your latest changes haven't saved yet. Check your connection, then submit again.");
      const r = await api<{ ok: boolean; late?: boolean }>(`/api/writing/${task.id}/submit`, { body: { reflection: fields.reflection } });
      setWork((w) => ({ ...w, submittedAt: new Date().toISOString(), late: Boolean(r.late), stage: "submitted" }));
    } catch (e) {
      setSubmitError(e instanceof ApiError ? e.message : "Couldn't submit. Your work is saved; try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const range = wordRange(task.minWords, task.maxWords);
  const inRange = (!task.minWords || words >= task.minWords) && (!task.maxWords || words <= task.maxWords);
  const reflectionWords = wordCount(fields.reflection);
  const coachDisabled = !coachOn ? "The coach is off for this task: it's your own writing from start to finish." : !planningCoach ? "For this task the coach only gives feedback on your draft." : locked ? "This work is handed in." : null;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-6">
      <Link href={`/app/spaces/${course.id}#writing`} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="size-4" />{course.name}</Link>
      <header className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] font-extrabold leading-tight sm:text-[26px]">{task.title}</h1>
          <p className="mt-1 text-[13px] text-muted">
            {[TASK_KIND_LABEL[task.kind], range, dueLabel(task.dueAt)].filter(Boolean).join(" · ")}
          </p>
        </div>
        {!submitted && !closed && <SaveNote state={save.state} savedAt={save.savedAt} />}
        {submitted && <Badge tone="mint">{work.markedAt ? "Marked" : work.late ? "Handed in late" : "Handed in"}</Badge>}
        {closed && !submitted && <Badge tone="coral">Closed by your lecturer</Badge>}
      </header>

      {conflictCopy && (
        <Card className="mt-4 border-amber bg-amber/10 p-4">
          <p className="text-[14px] font-semibold">This work was changed on another device, so we loaded the newer version.</p>
          <p className="mt-1 text-[13px] text-muted">Your text from this device is below in case you want to copy any of it back.</p>
          <Textarea aria-label="Your text from this device" readOnly className="mt-2 font-mono text-[13px]" rows={6} value={conflictText(conflictCopy)} />
          <Button className="mt-2" size="sm" variant="outline" onClick={() => { save.clearConflict(); setConflictCopy(null); }}>Done</Button>
        </Card>
      )}

      <Card className="mt-4 p-0">
        <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left" onClick={() => setShowBrief((s) => !s)} aria-expanded={showBrief}>
          <span className="text-[14px] font-bold">The task</span>
          <ChevronDown className={cn("size-4 transition", showBrief && "rotate-180")} />
        </button>
        {showBrief && (
          <div className="border-t border-line px-4 py-3 text-[14px]">
            <p className="whitespace-pre-wrap">{task.instructions}</p>
            {task.rubric.length > 0 && (
              <div className="mt-3">
                <div className="text-[13px] font-bold">What your lecturer looks for</div>
                <ul className="mt-1 list-disc pl-5 text-[13px]">{task.rubric.map((c) => <li key={c.id}>{c.name}</li>)}</ul>
              </div>
            )}
            {sources.length > 0 && (
              <div className="mt-3 text-[13px]">
                <span className="font-bold">Readings: </span>
                {sources.map((s, i) => <span key={s.id}>{i > 0 && ", "}<Link className="underline" href={`/app/docs/${s.id}`}>{s.title}</Link></span>)}
              </div>
            )}
          </div>
        )}
      </Card>

      <nav className="mt-4 grid grid-cols-5 gap-1 rounded-2xl border border-line bg-paper p-1" aria-label="Writing stages">
        {ORDER.map((s, i) => {
          const reached = submitted || ORDER.indexOf(fields.stage) >= i;
          const here = view === s;
          return (
            <button key={s} type="button" onClick={() => go(s)} aria-current={here ? "step" : undefined} aria-label={`${i + 1}. ${STAGE_LABEL[s]}`}
              className={cn("flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-semibold transition sm:flex-row sm:gap-1.5 sm:px-3 sm:py-2 sm:text-[13px]",
                here ? "bg-ink text-paper" : reached ? "text-ink hover:bg-cream" : "text-muted hover:bg-cream")}>
              <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-[11px]", here ? "bg-paper text-ink" : reached ? "bg-sage" : "bg-cream")}>{reached && !here && i < ORDER.indexOf(fields.stage) ? <Check className="size-3" /> : i + 1}</span>
              <span className="max-w-full truncate sm:hidden">{SHORT[s]}</span>
              <span className="hidden sm:inline">{STAGE_LABEL[s]}</span>
            </button>
          );
        })}
      </nav>

      <div className={cn("mt-4 grid gap-4", view !== "submitted" && view !== "feedback" && coachOn && "lg:grid-cols-[1fr_22rem]")}>
        <div className="min-w-0">
          {view === "understand" && (
            <Card className="p-4">
              <h2 className="text-[16px] font-bold">What is the task asking?</h2>
              <p className="mt-1 text-[13px] text-muted">Put it in your own words: the question, what you need to show, and anything you&apos;re unsure about.</p>
              <Textarea aria-label="The task in your own words" className="mt-3" rows={6} value={fields.restatement} readOnly={locked} onPaste={onPaste} maxLength={4000}
                onChange={(e) => update({ restatement: e.target.value })} placeholder="This task asks me to…" />
              {!locked && <div className="mt-3 flex justify-end"><Button onClick={() => go("plan")}>Next: plan</Button></div>}
            </Card>
          )}

          {view === "plan" && (
            <Card className="p-4">
              <h2 className="text-[16px] font-bold">Plan your points</h2>
              <p className="mt-1 text-[13px] text-muted">One main point per line, with the evidence or examples under it.</p>
              <ol className="mt-3 space-y-3">
                {fields.outline.map((p, i) => (
                  <li key={i} className="rounded-xl border border-line p-3">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-bold text-muted">{i + 1}.</span>
                      <Input aria-label={`Point ${i + 1}`} value={p.text} readOnly={locked} maxLength={600} onPaste={onPaste} placeholder="Main point"
                        onChange={(e) => update({ outline: fields.outline.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                      {!locked && fields.outline.length > 1 && (
                        <Button variant="ghost" size="sm" aria-label={`Remove point ${i + 1}`} icon={<Trash2 className="size-4" />}
                          onClick={() => update({ outline: fields.outline.filter((_, j) => j !== i) })} />
                      )}
                    </div>
                    <ul className="mt-2 space-y-1.5 pl-6">
                      {p.children.map((c, k) => (
                        <li key={k} className="flex items-center gap-2">
                          <span className="text-muted">–</span>
                          <Input aria-label={`Evidence ${k + 1} for point ${i + 1}`} value={c} readOnly={locked} maxLength={600} onPaste={onPaste} placeholder="Evidence or example"
                            onChange={(e) => update({ outline: fields.outline.map((x, j) => (j === i ? { ...x, children: x.children.map((y, m) => (m === k ? e.target.value : y)) } : x)) })} />
                        </li>
                      ))}
                    </ul>
                    {!locked && p.children.length < 12 && (
                      <button type="button" className="mt-1.5 pl-6 text-[12px] font-semibold text-moss hover:underline"
                        onClick={() => update({ outline: fields.outline.map((x, j) => (j === i ? { ...x, children: [...x.children, ""] } : x)) })}>+ Add evidence</button>
                    )}
                  </li>
                ))}
              </ol>
              {!locked && (
                <div className="mt-3 flex flex-wrap justify-between gap-2">
                  <Button variant="outline" size="sm" disabled={fields.outline.length >= 30} icon={<Plus className="size-4" />}
                    onClick={() => update({ outline: [...fields.outline, { text: "", children: [] }] })}>Add point</Button>
                  <Button onClick={() => go("draft")}>Next: draft</Button>
                </div>
              )}
            </Card>
          )}

          {(view === "draft" || view === "feedback") && (
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[16px] font-bold">{view === "draft" ? "Write your draft" : "Revise with feedback"}</h2>
                <span className={cn("text-[13px]", range && !inRange ? "text-amber" : "text-muted")}>{words} words{range ? ` · ${range}` : ""}</span>
              </div>
              {view === "draft" && fields.outline.some((p) => p.text.trim()) && (
                <details className="mt-2 text-[13px]">
                  <summary className="cursor-pointer text-muted">Your plan</summary>
                  <ol className="mt-1 list-decimal pl-5">{fields.outline.filter((p) => p.text.trim()).map((p, i) => <li key={i}>{p.text}</li>)}</ol>
                </details>
              )}
              <Textarea ref={bodyRef} aria-label="Your writing" className="mt-3 min-h-[22rem] text-[15px] leading-relaxed" value={fields.body} readOnly={locked}
                onPaste={onPaste} maxLength={120000} onChange={(e) => update({ body: e.target.value })}
                placeholder="Start writing. Start each paragraph on a new line." />
              {view === "draft" && !locked && (
                <div className="mt-3 flex justify-end">
                  <Button onClick={() => go(roundsLimit ? "feedback" : "submitted")}>{roundsLimit ? "Next: feedback" : "Next: submit"}</Button>
                </div>
              )}
            </Card>
          )}

          {view === "feedback" && (
            <FeedbackView taskId={task.id} feedbacks={feedbacks} limit={roundsLimit} used={work.feedbackRounds} locked={locked}
              flush={save.flushNow} words={words} paragraphs={paras}
              onDone={(m, used) => { setMessages((x) => [...x, m]); setWork((w) => ({ ...w, feedbackRounds: used })); }}
              onNext={() => go("submitted")} />
          )}

          {view === "submitted" && (
            <Card className="p-4">
              {submitted ? (
                <>
                  <h2 className="text-[16px] font-bold">{work.late ? "Handed in after the due date" : "Handed in"}</h2>
                  <p className="mt-1 text-[13px] text-muted">Your lecturer can now read it. {work.markedAt ? "Their marks are below." : "You'll see their marks here once they've marked it."}</p>
                  {work.mark && (
                    <div className="mt-3 space-y-2 rounded-xl bg-cream p-3 text-[14px]">
                      {work.mark.score !== null && work.mark.score !== undefined && <div className="font-bold">Score: {work.mark.score}</div>}
                      {task.rubric.map((c) => {
                        const m = work.mark?.criteria?.[c.id];
                        return m ? <div key={c.id}><span className="font-semibold">{c.name}:</span> {m.level ?? ""}{m.comment ? ` · ${m.comment}` : ""}</div> : null;
                      })}
                      {work.mark.comment && <p className="whitespace-pre-wrap">{work.mark.comment}</p>}
                    </div>
                  )}
                  <details className="mt-3 text-[14px]"><summary className="cursor-pointer text-muted">Your work ({words} words)</summary><p className="mt-2 whitespace-pre-wrap">{fields.body}</p></details>
                </>
              ) : closed ? (
                <p className="text-[14px]">Your lecturer has closed this task, so it can&apos;t be handed in here. Talk to them if you need more time.</p>
              ) : (
                <>
                  <h2 className="text-[16px] font-bold">Hand it in</h2>
                  <p className="mt-1 text-[13px] text-muted">Write 20 to 300 words on what you changed after feedback, or what you&apos;d still improve. Your lecturer reads this with your work.</p>
                  <Textarea aria-label="Your reflection" className="mt-3" rows={5} value={fields.reflection} maxLength={4000} onChange={(e) => update({ reflection: e.target.value })}
                    placeholder="After the feedback I…" />
                  <div className="mt-1 text-[12px] text-muted">{reflectionWords} words</div>
                  <ul className="mt-3 space-y-1 text-[13px]">
                    <li className={cn(words > 0 && inRange ? "text-moss" : "text-amber")}>{words > 0 && inRange ? "✓" : "•"} Your work has {words} words{range ? ` (${range.toLowerCase()})` : ""}</li>
                    <li className={cn(reflectionWords >= 20 && reflectionWords <= 300 ? "text-moss" : "text-amber")}>{reflectionWords >= 20 && reflectionWords <= 300 ? "✓" : "•"} Reflection of 20 to 300 words</li>
                    {task.dueAt && new Date(task.dueAt).getTime() < now && <li className="text-amber">• The due date has passed, so this will be marked late.</li>}
                  </ul>
                  {submitError && <ErrorNote>{submitError}</ErrorNote>}
                  <div className="mt-3 flex justify-end">
                    <Button loading={submitting} disabled={!(words > 0 && inRange && reflectionWords >= 20 && reflectionWords <= 300)} onClick={() => void submit()}>Hand in</Button>
                  </div>
                  <p className="mt-2 text-[12px] text-muted">After you hand it in you can&apos;t change it, unless your lecturer reopens it.</p>
                </>
              )}
            </Card>
          )}
        </div>

        {(view === "understand" || view === "plan" || view === "draft") && coachOn && (
          <CoachPanel taskId={task.id} stage={view} messages={messages} paragraphs={view === "draft" ? paras : undefined}
            onMessage={(m) => setMessages((x) => [...x, ...m])}
            disabled={coachDisabled} />
        )}
      </div>
      {coachOn && (
        <p className="mt-6 flex items-center gap-1.5 text-[12px] text-muted"><Sparkles className="size-3.5" />The coach asks questions and gives feedback. It never writes your work for you, and your lecturer can see how your work grew.</p>
      )}
    </div>
  );
}
