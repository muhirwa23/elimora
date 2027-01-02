"use client";
import { useState } from "react";
import { Clock } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Button, Card, ErrorNote, Input, Segmented, Spinner } from "@/components/ui";

const TASKS = ["lesson", "quizQuestion", "flashcard", "examQuestion", "objectiveMarked", "writtenMarked"] as const;
type Task = (typeof TASKS)[number];
type Counts = Record<Task, number>;
const LABEL: Record<Task, string> = {
  lesson: "Lessons made",
  quizQuestion: "Quiz questions made",
  flashcard: "Flashcards made",
  examQuestion: "Exam questions drafted",
  objectiveMarked: "Objective answers marked",
  writtenMarked: "Written answers marked",
};
const PER: Record<Task, string> = {
  lesson: "a lesson",
  quizQuestion: "a quiz question",
  flashcard: "a flashcard",
  examQuestion: "an exam question",
  objectiveMarked: "an objective answer",
  writtenMarked: "a written answer",
};

interface Report {
  days: number;
  minutesPerTask: Counts;
  defaults: Counts;
  usingDefaults: boolean;
  totals: Counts;
  minutes: number;
  lecturers: { userId: string; name: string; counts: Counts; minutes: number }[];
  canEdit: boolean;
}

const hours = (min: number) => (min >= 60 ? `${(min / 60).toFixed(min >= 600 ? 0 : 1)} h` : `${Math.round(min)} min`);

/** Measured work the app did for lecturers, with an estimate of the hours it saved from the school's own minutes. */
export function TimeSavedCard() {
  const [days, setDays] = useState<"30" | "90" | "365">("90");
  const { data, error, mutate } = useApi<Report>(`/api/institution/time-saved?days=${days}`);
  const [editing, setEditing] = useState<Record<Task, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <Card className="mb-6 p-5"><Spinner /></Card>;
  const any = TASKS.some((k) => data.totals[k] > 0);
  async function save(minutes: Record<Task, number> | null) {
    setBusy(true); setErr(null);
    try {
      await api("/api/institution/time-saved", { method: "PATCH", body: { minutes } });
      await mutate();
      setEditing(null);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <Card className="mb-6 overflow-hidden" data-testid="time-saved">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="flex items-center gap-2 text-[15px] font-bold"><Clock className="size-4 text-moss" /> Lecturer time saved</h2>
        <Segmented value={days} onChange={setDays} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "12 months" }]} />
      </div>
      {!any ? (
        <p className="p-5 text-[14px] text-muted">Nothing made or marked by Algojua in these courses yet. Lessons, quizzes, flashcards, exam questions and marked exam answers will show here.</p>
      ) : (
        <>
          <div className="grid gap-4 p-5 sm:grid-cols-[auto_1fr] sm:items-start">
            <div>
              <div className="text-[13px] font-semibold text-muted">Estimated time saved</div>
              <div className="mt-1 font-display text-[30px] font-extrabold leading-none tracking-tight" data-testid="time-saved-total">{hours(data.minutes)}</div>
              <div className="mt-2 max-w-64 text-[12px] text-muted">Measured work below, times the minutes each task takes by hand{data.usingDefaults ? " (Algojua's starting figures)" : " (your school's figures)"}.</div>
            </div>
            <ul className="grid gap-x-6 gap-y-1.5 text-[14px] sm:grid-cols-2">
              {TASKS.map((k) => (
                <li key={k} className="flex justify-between gap-3 border-b border-line/60 py-1">
                  <span>{LABEL[k]}</span>
                  <span className="tabular-nums"><strong>{data.totals[k]}</strong> <span className="text-[12px] text-muted">× {data.minutesPerTask[k]} min</span></span>
                </li>
              ))}
            </ul>
          </div>
          {data.lecturers.length > 0 && (
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full min-w-[640px] text-left text-[14px]">
                <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-5 py-2.5 font-semibold">Lecturer</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Lessons</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Questions and cards</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Answers marked</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Estimate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.lecturers.map((l) => (
                    <tr key={l.userId}>
                      <td className="px-5 py-3 font-semibold">{l.name}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{l.counts.lesson}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{l.counts.quizQuestion + l.counts.flashcard + l.counts.examQuestion}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{l.counts.objectiveMarked + l.counts.writtenMarked}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{hours(l.minutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="border-t border-line px-5 py-3 text-[12px] text-muted">
        The counts are measured. The hours are an estimate{data.canEdit ? ": set the minutes to match your staff." : ", using minutes your school's admin can change."} Only lecturers&apos; courses count, not students&apos; own study sets or practice quizzes.
        {data.canEdit && !editing && (
          <Button size="sm" variant="ghost" className="ml-2" onClick={() => setEditing(Object.fromEntries(TASKS.map((k) => [k, String(data.minutesPerTask[k])])) as Record<Task, string>)}>Change the minutes</Button>
        )}
      </div>
      {editing && (
        <form
          className="grid gap-3 border-t border-line bg-cream/40 px-5 py-4 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            const out = {} as Record<Task, number>;
            for (const k of TASKS) {
              const v = Number(editing[k]);
              if (!Number.isFinite(v) || v < 0 || v > 240) return setErr(`Minutes for ${PER[k]} must be between 0 and 240.`);
              out[k] = v;
            }
            void save(out);
          }}
        >
          {TASKS.map((k) => (
            <label key={k} className="block text-[13px]">
              <span className="mb-1 block font-semibold">Minutes for {PER[k]}</span>
              <Input inputMode="decimal" value={editing[k]} onChange={(e) => setEditing({ ...editing, [k]: e.target.value.replace(/[^\d.]/g, "").slice(0, 6) })} aria-label={`Minutes for ${PER[k]}`} />
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
            <Button type="submit" size="sm" loading={busy}>Save minutes</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            {!data.usingDefaults && <Button type="button" size="sm" variant="ghost" onClick={() => void save(null)}>Use Algojua&apos;s starting figures</Button>}
          </div>
          <div className="sm:col-span-3"><ErrorNote>{err}</ErrorNote></div>
        </form>
      )}
    </Card>
  );
}
