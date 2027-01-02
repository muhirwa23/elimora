"use client";
import { useState } from "react";
import { BookOpen, Check, FileText, ScrollText } from "lucide-react";
import type { QuestionType } from "@/lib/study/schemas";
import { api } from "@/lib/client/api";
import { Button, cn, ErrorNote, Input, Label, Modal, Segmented } from "@/components/ui";
import { TypePicker } from "@/components/study/views/Quiz";
import { HelpLevelPicker, type HelpLevel } from "@/components/exams/HelpLevel";

export interface ExamBuilderDoc {
  id: string;
  title: string;
  purpose: "material" | "past_paper" | "syllabus";
  status: string;
}

type Mode = "material" | "past_paper";
type Difficulty = "easy" | "medium" | "hard" | "mixed";

const MAX_REFS = 3;
const ALL_TYPES: QuestionType[] = ["mcq", "multi", "tf", "fill", "free"];

export function ExamBuilder({
  spaceId,
  open,
  onClose,
  documents,
  onCreated,
  helpChoice,
}: {
  spaceId: string;
  open: boolean;
  onClose: () => void;
  documents: ExamBuilderDoc[];
  onCreated: (examId: string) => void;
  /** Give this to a class lecturer: they choose how much the tutor may help during the test. Students' own practice exams leave it out (tutor open). */
  helpChoice?: { courseLevel: HelpLevel };
}) {
  const [title, setTitle] = useState("Practice exam");
  const [mode, setMode] = useState<Mode>("material");
  const [sources, setSources] = useState<string[]>([]);
  const [refs, setRefs] = useState<string[]>([]);
  const [count, setCount] = useState(20);
  const [types, setTypes] = useState<QuestionType[]>(["mcq", "tf", "free"]);
  const [difficulty, setDifficulty] = useState<Difficulty>("mixed");
  const [minutes, setMinutes] = useState("");
  // Untouched, the picker shows the course default. The level is stored on the exam either way, so a later change to
  // the course default doesn't change a test that is already set (an exam with no level counts as open).
  const [help, setHelp] = useState<HelpLevel | null>(null);
  // Timed mock exam: needs a time limit, the tutor is off, and per-question feedback waits until the time is up.
  const [mock, setMock] = useState(false);
  // What the exam notes while students take it (class lecturers only); a mock exam defaults to strict.
  const [integrity, setIntegrity] = useState<"record" | "strict" | "off" | null>(null);
  const integrityValue = integrity ?? (mock ? "strict" : "record");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const material = documents.filter((d) => d.purpose === "material");
  const references = documents.filter((d) => d.purpose === "past_paper" || d.purpose === "syllabus");
  const ready = (d: ExamBuilderDoc) => d.status === "ready";

  const minutesNum = minutes.trim() ? Number(minutes) : null;
  const minutesBad = minutesNum !== null && (!Number.isInteger(minutesNum) || minutesNum < 5 || minutesNum > 300);
  const countBad = !Number.isInteger(count) || count < 3 || count > 60;
  const problem =
    title.trim().length < 2
      ? "Give the exam a name."
      : !sources.length
        ? "Pick at least one piece of class material."
        : mode === "past_paper" && !refs.length
          ? "Pick the past paper you want to practise."
          : !types.length
            ? "Pick at least one question type."
            : countBad
              ? "Choose between 3 and 60 questions."
              : minutesBad
                ? "The time limit should be between 5 and 300 minutes, or empty."
                : mock && minutesNum === null
                  ? "A mock exam needs a time limit."
                  : "";

  function switchMode(m: Mode) {
    setMode(m);
    // A past paper usually mixes every question type; keep them all so nothing is dropped.
    if (m === "past_paper") setTypes(ALL_TYPES);
  }

  const toggle = (list: string[], id: string, max = Infinity) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= max ? list : [...list, id]);

  async function create() {
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const out = await api<{ id: string }>(`/api/spaces/${spaceId}/exams`, {
        body: {
          title: title.trim(),
          sourceDocumentIds: sources,
          referenceDocumentIds: refs,
          settings: {
            count,
            types,
            timeLimitMinutes: minutesNum,
            difficulty: mode === "past_paper" ? "mixed" : difficulty,
            mode,
            ...(mock ? { mock: true, helpLevel: "off" } : helpChoice ? { helpLevel: help ?? helpChoice.courseLevel } : {}),
            ...(helpChoice ? { integrity: integrityValue } : {}),
          },
        },
      });
      onCreated(out.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't start the exam. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New practice exam" wide>
      <div className="grid gap-5">
        <label className="block">
          <Label>Name</Label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="e.g. Term 2 mock, Biology" />
        </label>

        <div>
          <Label>What kind of exam</Label>
          <Segmented
            value={mode}
            onChange={switchMode}
            options={[
              { value: "material", label: "Create from my material" },
              { value: "past_paper", label: "Practise a past paper" },
            ]}
          />
          <p className="mt-2 text-[13px] text-muted">
            {mode === "material"
              ? "New questions are written from your class material. Reference papers, if you add them, only shape the style."
              : "The past paper's own questions are kept as written. Your class material is used to write the answers and explanations."}
          </p>
        </div>

        <DocList
          legend="Class material"
          hint={sources.length ? `${sources.length} chosen` : "pick one or more"}
          icon={<BookOpen className="size-4" />}
          docs={material}
          chosen={sources}
          isReady={ready}
          onToggle={(id) => setSources((s) => toggle(s, id, 20))}
          empty="Add class material to this space first."
        />

        <DocList
          legend={mode === "past_paper" ? "Past paper to practise" : "Reference papers (optional)"}
          hint={`${refs.length}/${MAX_REFS}`}
          icon={<ScrollText className="size-4" />}
          docs={references}
          chosen={refs}
          isReady={ready}
          max={MAX_REFS}
          onToggle={(id) => setRefs((r) => toggle(r, id, MAX_REFS))}
          empty={
            mode === "past_paper"
              ? "Upload a past paper to this space and mark it as a past paper first."
              : "No past papers or syllabus yet. You can still make an exam from your material."
          }
          note="Past papers and the syllabus shape the style, command words and marks. Questions come from the class material."
          badge={(d) => (d.purpose === "syllabus" ? "Syllabus" : "Past paper")}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <Label hint={mode === "past_paper" ? "about how many the paper has" : "3 to 60"}>Number of questions</Label>
            <Input type="number" inputMode="numeric" min={3} max={60} value={Number.isFinite(count) ? count : ""} onChange={(e) => setCount(Math.round(Number(e.target.value)))} />
          </label>
          <label className="block">
            <Label hint="optional">Time limit (minutes)</Label>
            <Input type="number" inputMode="numeric" min={5} max={300} value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="No limit" />
          </label>
        </div>

        <TypePicker value={types} onChange={setTypes} />

        {mode === "material" && (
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
        )}

        <div className="rounded-xl border border-line bg-cream/60 p-3">
          <button
            type="button"
            role="switch"
            aria-checked={mock}
            onClick={() => setMock((m) => !m)}
            className="flex min-h-11 w-full items-center gap-3 text-left"
          >
            <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition", mock ? "bg-moss" : "bg-line")} aria-hidden>
              <span className={cn("absolute top-0.5 size-5 rounded-full bg-paper shadow transition-all", mock ? "left-[22px]" : "left-0.5")} />
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold">Mock exam: timed, no tutor</span>
              <span className="block text-[12px] text-muted">Like the real exam. Needs a time limit. Answers and feedback show only after the time is up.</span>
            </span>
          </button>
        </div>

        {helpChoice && !mock && (
          <div>
            <HelpLevelPicker value={help ?? helpChoice.courseLevel} onChange={setHelp} />
            <p className="mt-2 text-[12px] text-muted">
              {help === null ? "This is the course default. " : ""}Students see this at the top of the test. The tutor never gives the full answer to a marked question.
            </p>
          </div>
        )}

        {helpChoice && (
          <div>
            <Label>Integrity watch</Label>
            <Segmented
              value={integrityValue}
              onChange={setIntegrity}
              options={[
                { value: "record", label: "Note leaving and pasting" },
                { value: "strict", label: "Strict" },
                { value: "off", label: "Off" },
              ]}
            />
            <p className="mt-2 text-[12px] text-muted">
              {integrityValue === "strict"
                ? "Full screen where the device allows it, no copy or paste, and leaving is noted."
                : integrityValue === "record"
                  ? "Notes when a student leaves the exam page, copies or pastes (never what). Students are told before they start."
                  : "Nothing is noted."}{" "}
              A browser can&apos;t see a second phone or another person, so use a room for exams that matter.
            </p>
          </div>
        )}

        <ErrorNote>{error}</ErrorNote>
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="lg" variant="lime" onClick={create} loading={busy} disabled={!!problem}>
            Make the exam
          </Button>
        </div>
        {problem && <p className="-mt-3 text-right text-[12px] text-muted">{problem}</p>}
      </div>
    </Modal>
  );
}

function DocList({
  legend,
  hint,
  icon,
  docs,
  chosen,
  isReady,
  onToggle,
  empty,
  note,
  max,
  badge,
}: {
  legend: string;
  hint: string;
  icon: React.ReactNode;
  docs: ExamBuilderDoc[];
  chosen: string[];
  isReady: (d: ExamBuilderDoc) => boolean;
  onToggle: (id: string) => void;
  empty: string;
  note?: string;
  max?: number;
  badge?: (d: ExamBuilderDoc) => string;
}) {
  const full = max !== undefined && chosen.length >= max;
  return (
    <fieldset>
      <legend className="mb-1.5 flex w-full items-baseline justify-between text-[13px] font-semibold text-ink-3">
        {legend}
        <span className="font-normal text-muted">{hint}</span>
      </legend>
      {note && <p className="mb-2 text-[12px] text-muted">{note}</p>}
      {!docs.length ? (
        <p className="rounded-xl border border-dashed border-line bg-cream/60 px-3 py-3 text-[13px] text-muted">{empty}</p>
      ) : (
        <ul className="scroll-thin grid max-h-56 gap-1.5 overflow-y-auto pr-1">
          {docs.map((d) => {
            const on = chosen.includes(d.id);
            const ok = isReady(d);
            const blocked = !ok || (!on && full);
            return (
              <li key={d.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  disabled={blocked}
                  onClick={() => onToggle(d.id)}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-[14px] transition",
                    on ? "border-ink bg-sage/70" : "border-line bg-paper hover:border-ink/30",
                    blocked && "cursor-not-allowed opacity-55 hover:border-line",
                  )}
                >
                  <span className={cn("grid size-5 shrink-0 place-items-center rounded-md border", on ? "border-ink bg-ink text-lime" : "border-line")} aria-hidden>
                    {on && <Check className="size-3.5" />}
                  </span>
                  <span className="shrink-0 text-moss" aria-hidden>
                    {icon ?? <FileText className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">{d.title}</span>
                  {badge && <span className="shrink-0 rounded-full bg-cream px-2 py-0.5 text-[11px] font-semibold text-muted">{badge(d)}</span>}
                  {!ok && <span className="shrink-0 text-[11px] font-semibold text-muted">{d.status === "failed" ? "Couldn't read" : "Still reading…"}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
