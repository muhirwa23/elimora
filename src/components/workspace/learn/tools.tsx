"use client";
import { useState } from "react";
import { AudioLines, BookOpenText, CalendarCheck, ClipboardList, Layers, ListTree, NotebookPen, Presentation, Settings2, type LucideIcon } from "lucide-react";
import { Button, cn, Input, Label, Modal, Segmented } from "@/components/ui";
import type { StudyKind } from "@/lib/study/schemas";
import type { QuestionType } from "@/lib/study/schemas";

export interface ToolDef {
  kind: StudyKind;
  label: string;
  hint: string;
  icon: LucideIcon;
  options: boolean;
}

export const TOOLS: ToolDef[] = [
  { kind: "summary", label: "Summary", hint: "The big ideas", icon: BookOpenText, options: false },
  { kind: "notes", label: "Notes", hint: "Tidy study notes", icon: NotebookPen, options: false },
  { kind: "chapters", label: "Chapters", hint: "Map of the parts", icon: ListTree, options: false },
  { kind: "flashcards", label: "Flashcards", hint: "Remember for longer", icon: Layers, options: true },
  { kind: "quiz", label: "Quiz", hint: "Test yourself", icon: ClipboardList, options: true },
  { kind: "lesson_plan", label: "Study plan", hint: "Day by day", icon: CalendarCheck, options: true },
  { kind: "podcast", label: "Audio recap", hint: "Listen on the go", icon: AudioLines, options: true },
  { kind: "whiteboard", label: "Whiteboard lesson", hint: "A teacher at the board", icon: Presentation, options: false },
];

export const TOOL_BY_KIND = Object.fromEntries(TOOLS.map((t) => [t.kind, t])) as Record<StudyKind, ToolDef>;

/** Grid of the study tools shown on the Learn home. */
export function ToolGrid({
  onOpen,
  busyKind,
  readyKinds,
}: {
  onOpen: (kind: StudyKind, options?: Record<string, unknown>) => void;
  busyKind: StudyKind | null;
  readyKinds: Set<string>;
}) {
  const [optionsFor, setOptionsFor] = useState<ToolDef | null>(null);
  return (
    <>
      <div className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
        {TOOLS.map((t) => (
          <div key={t.kind} className="relative">
            <button
              type="button"
              onClick={() => onOpen(t.kind)}
              disabled={busyKind !== null}
              className={cn(
                "flex h-full w-full flex-col items-start gap-2 rounded-2xl border border-line bg-paper p-3 text-left transition hover:-translate-y-0.5 hover:border-moss/40 hover:shadow-[var(--shadow-soft)] disabled:opacity-60 motion-reduce:hover:translate-y-0",
                busyKind === t.kind && "border-moss/50 bg-sage/50",
              )}
            >
              <span className="grid size-9 place-items-center rounded-xl bg-sage text-moss">
                <t.icon className={cn("size-[18px]", busyKind === t.kind && "motion-safe:animate-pulse")} />
              </span>
              <span className="pr-6">
                <span className="block text-[13.5px] font-bold leading-tight text-ink">{t.label}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-muted">{readyKinds.has(t.kind) ? "Ready to open" : t.hint}</span>
              </span>
              {readyKinds.has(t.kind) && <span className="absolute left-[46px] top-3 size-2 rounded-full bg-moss ring-2 ring-paper" aria-hidden />}
            </button>
            {t.options && (
              <button
                type="button"
                onClick={() => setOptionsFor(t)}
                className="absolute right-1.5 top-1.5 rounded-lg p-1.5 text-muted transition hover:bg-sage hover:text-ink"
                aria-label={`${t.label} options`}
                title="Choose options"
              >
                <Settings2 className="size-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
      <ToolOptions
        tool={optionsFor}
        onClose={() => setOptionsFor(null)}
        onSubmit={(kind, options) => {
          setOptionsFor(null);
          onOpen(kind, options);
        }}
      />
    </>
  );
}

const QTYPES: { value: QuestionType; label: string }[] = [
  { value: "mcq", label: "Multiple choice" },
  { value: "multi", label: "Pick several" },
  { value: "tf", label: "True or false" },
  { value: "fill", label: "Fill the gap" },
  { value: "free", label: "Written answer" },
];

/** Options form for tools that take settings. */
export function ToolOptions({
  tool,
  onClose,
  onSubmit,
}: {
  tool: ToolDef | null;
  onClose: () => void;
  onSubmit: (kind: StudyKind, options: Record<string, unknown>) => void;
}) {
  return (
    <Modal open={Boolean(tool)} onClose={onClose} title={tool ? `${tool.label} options` : ""}>
      {tool && <OptionsForm key={tool.kind} tool={tool} onSubmit={onSubmit} />}
    </Modal>
  );
}

function OptionsForm({ tool, onSubmit }: { tool: ToolDef; onSubmit: (kind: StudyKind, options: Record<string, unknown>) => void }) {
  const [count, setCount] = useState(tool.kind === "flashcards" ? "20" : "10");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard" | "mixed">("mixed");
  const [types, setTypes] = useState<QuestionType[]>(["mcq", "tf", "fill"]);
  const [days, setDays] = useState("7");
  const [examDate, setExamDate] = useState("");
  const [length, setLength] = useState<"short" | "detailed">("short");
  const [focus, setFocus] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const o: Record<string, unknown> = {};
    if (tool.kind === "quiz" || tool.kind === "flashcards") o.count = Number(count);
    if (tool.kind === "quiz") {
      o.difficulty = difficulty;
      if (types.length) o.types = types;
    }
    if (tool.kind === "lesson_plan") {
      const d = Math.min(60, Math.max(1, Number(days) || 7));
      o.days = d;
      if (examDate) o.examDate = examDate;
    }
    if (tool.kind === "podcast") o.length = length;
    if (focus.trim()) o.focus = focus.trim().slice(0, 200);
    onSubmit(tool.kind, o);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {(tool.kind === "quiz" || tool.kind === "flashcards") && (
        <div>
          <Label>How many {tool.kind === "quiz" ? "questions" : "cards"}</Label>
          <Segmented
            value={count}
            onChange={setCount}
            options={(tool.kind === "quiz" ? ["5", "10", "15", "20"] : ["10", "20", "30", "40"]).map((v) => ({ value: v, label: v }))}
          />
        </div>
      )}
      {tool.kind === "quiz" && (
        <>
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
          <fieldset>
            <Label>Question types</Label>
            <div className="flex flex-wrap gap-1.5">
              {QTYPES.map((q) => {
                const on = types.includes(q.value);
                return (
                  <button
                    key={q.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setTypes((t) => (on ? t.filter((x) => x !== q.value) : [...t, q.value]))}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-[13px] font-semibold transition",
                      on ? "border-ink bg-ink text-paper" : "border-line bg-paper text-ink-3 hover:border-ink/30",
                    )}
                  >
                    {q.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </>
      )}
      {tool.kind === "lesson_plan" && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <Label>Days</Label>
            <Input type="number" min={1} max={60} value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
          <label className="block">
            <Label hint="optional">Exam date</Label>
            <Input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
          </label>
        </div>
      )}
      {tool.kind === "podcast" && (
        <div>
          <Label>Length</Label>
          <Segmented
            value={length}
            onChange={setLength}
            options={[
              { value: "short", label: "Short" },
              { value: "detailed", label: "Detailed" },
            ]}
          />
        </div>
      )}
      <label className="block">
        <Label hint="optional">Focus on a topic</Label>
        <Input value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. cell membranes" maxLength={200} />
      </label>
      <Button type="submit" variant="primary" className="self-end">
        Make my {tool.label.toLowerCase()}
      </Button>
    </form>
  );
}
