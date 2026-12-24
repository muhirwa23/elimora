"use client";
import { BookOpen, Check, Clock, Layers, ListChecks, PenLine, Presentation, RotateCcw, Target, type LucideIcon } from "lucide-react";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { z } from "zod";
import type { lessonPlanSchema } from "@/lib/study/schemas";
import { Button, Pages, cn } from "@/components/ui";
import type { StudyKind, StudyViewProps } from "../types";
import { InlineText, OfflineNote } from "./shared";

type Plan = z.infer<typeof lessonPlanSchema>;
type TaskKind = Plan["days"][number]["tasks"][number]["kind"];

const TASK: Record<TaskKind, { icon: LucideIcon; label: string; tool?: StudyKind; action?: string }> = {
  read: { icon: BookOpen, label: "Read" },
  flashcards: { icon: Layers, label: "Flashcards", tool: "flashcards", action: "Open flashcards" },
  quiz: { icon: ListChecks, label: "Quiz", tool: "quiz", action: "Take a quiz" },
  whiteboard: { icon: Presentation, label: "Lesson", tool: "whiteboard", action: "Start lesson" },
  practice: { icon: PenLine, label: "Practice", tool: "quiz", action: "Practise" },
  review: { icon: RotateCcw, label: "Review", tool: "flashcards", action: "Review cards" },
};

// Ticked tasks live in localStorage, per study set, as a JSON list of "day-task" keys.
const EVENT = "elimora:plan-progress";
const storageKey = (setId: string) => `elimora:plan:${setId}`;
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
}
function readRaw(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function useDone(setId: string) {
  const key = storageKey(setId);
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => "");
  const done = useMemo(() => {
    try {
      const v: unknown = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set<string>();
    }
  }, [raw]);
  const toggle = useCallback(
    (id: string) => {
      const next = new Set(done);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // storage full or blocked: ticks just won't persist
      }
      window.dispatchEvent(new Event(EVENT));
    },
    [done, key],
  );
  return { done, toggle };
}

export function LessonPlanView({ set, content, onJump, onOpenTool }: StudyViewProps<Plan>) {
  const days = useMemo(() => content.days ?? [], [content.days]);
  const { done, toggle } = useDone(set.id);
  const ids = useMemo(() => days.flatMap((d, di) => (d.tasks ?? []).map((_, ti) => `${di}-${ti}`)), [days]);
  const doneCount = ids.filter((id) => done.has(id)).length;
  const pct = ids.length ? Math.round((doneCount / ids.length) * 100) : 0;
  const totalMinutes = days.reduce((m, d) => m + (Number(d.minutes) || 0), 0);

  return (
    <div className="text-ink">
      <OfflineNote show={(content as { offline?: boolean }).offline === true} />
      {content.goal?.trim() && (
        <div className="mb-4 flex gap-3 rounded-xl bg-sage/70 px-3 py-3">
          <Target className="mt-0.5 size-5 shrink-0 text-moss" aria-hidden />
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-moss">Goal</p>
            <p className="text-[14.5px] leading-relaxed">
              <InlineText text={content.goal} />
            </p>
          </div>
        </div>
      )}

      {days.length === 0 ? (
        <p className="text-sm text-muted">This plan has no days yet.</p>
      ) : (
        <>
          <div className="mb-4">
            <div className="mb-1.5 flex items-baseline justify-between text-[12.5px]">
              <span className="font-semibold">
                {doneCount} of {ids.length} tasks done
              </span>
              <span className="text-muted">
                {days.length} {days.length === 1 ? "day" : "days"}
                {totalMinutes > 0 && ` · about ${totalMinutes >= 90 ? `${Math.round(totalMinutes / 6) / 10} h` : `${totalMinutes} min`}`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-sage" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Plan progress">
              <div className="h-full rounded-full bg-lime-2 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
            </div>
          </div>

          <ol className="relative">
            {days.map((d, di) => {
              const tasks = d.tasks ?? [];
              const dayDone = tasks.length > 0 && tasks.every((_, ti) => done.has(`${di}-${ti}`));
              const last = di === days.length - 1;
              return (
                <li key={di} className="relative flex gap-3 pb-5">
                  {!last && <span className="absolute left-[15px] top-8 bottom-0 w-px bg-line" aria-hidden />}
                  <span
                    className={cn(
                      "z-[1] grid size-8 shrink-0 place-items-center rounded-full border font-display text-[13px] font-extrabold",
                      dayDone ? "border-moss bg-moss text-paper" : "border-line bg-paper text-ink",
                    )}
                    aria-hidden
                  >
                    {dayDone ? <Check className="size-4" /> : d.day || di + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 pt-1">
                      <h3 className="text-[15px] font-bold leading-snug">
                        <span className="sr-only">Day {d.day || di + 1}: </span>
                        <InlineText text={d.title} />
                      </h3>
                      {d.minutes > 0 && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-muted">
                          <Clock className="size-3" aria-hidden /> {d.minutes} min
                        </span>
                      )}
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {tasks.map((t, ti) => {
                        const id = `${di}-${ti}`;
                        const isDone = done.has(id);
                        const meta = TASK[t.kind] ?? TASK.read;
                        const Icon = meta.icon;
                        return (
                          <li key={ti} className={cn("flex items-start gap-2.5 rounded-xl border px-2.5 py-2 transition", isDone ? "border-transparent bg-sage/50" : "border-line bg-paper")}>
                            <input
                              type="checkbox"
                              checked={isDone}
                              onChange={() => toggle(id)}
                              aria-label={`Mark "${t.text}" as done`}
                              className="mt-0.5 size-[18px] shrink-0 cursor-pointer accent-moss"
                            />
                            <div className="min-w-0 flex-1">
                              <p className={cn("text-[14px] leading-snug", isDone && "text-muted line-through decoration-muted/50")}>
                                <span className="mr-1.5 inline-flex translate-y-[-1px] items-center gap-1 rounded-md bg-cream px-1.5 align-middle text-[11px] font-bold text-ink-3">
                                  <Icon className="size-3" aria-hidden />
                                  {meta.label}
                                </span>
                                <InlineText text={t.text} />
                                {t.kind === "read" && <Pages pages={t.pages} onJump={onJump} />}
                              </p>
                              {meta.tool && onOpenTool && !isDone && (
                                <Button variant="soft" size="sm" className="mt-1.5 h-7 px-2.5 text-[12px]" onClick={() => onOpenTool(meta.tool!)}>
                                  {meta.action}
                                </Button>
                              )}
                              {t.kind !== "read" && t.pages?.length > 0 && (
                                <span className="ml-1">
                                  <Pages pages={t.pages} onJump={onJump} />
                                </span>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ol>
          {doneCount === ids.length && ids.length > 0 && (
            <p className="rounded-xl bg-lime/50 px-3 py-2.5 text-center text-[14px] font-semibold">Plan complete. Well done! Keep your cards going to remember it all.</p>
          )}
        </>
      )}
    </div>
  );
}
