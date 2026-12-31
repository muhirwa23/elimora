"use client";
// How much the tutor may help during a test: the badge students and lecturers see, and the lecturer's picker.
import { useState } from "react";
import { Lightbulb, MessageCircle, MessageCircleOff } from "lucide-react";
import type { HelpLevel } from "@/lib/integrity";
import { api } from "@/lib/client/api";
import { Badge, Button, cn, ErrorNote, Modal } from "@/components/ui";

export type { HelpLevel };

// Same words as HELP_LABEL in lib/integrity (that file reads the database, so it can't be imported here).
export const HELP_TEXT: Record<HelpLevel, { label: string; short: string; detail: string }> = {
  open: { label: "Tutor: open", short: "Open", detail: "Students can ask the tutor anything, as usual." },
  hints: { label: "Tutor: hints only", short: "Hints only", detail: "The tutor gives one hint at a time and never the answer." },
  off: { label: "Tutor: off during this test", short: "Off", detail: "The tutor is switched off in this course until the student hands in." },
};

const ICON: Record<HelpLevel, React.ReactNode> = {
  open: <MessageCircle className="size-3.5" aria-hidden />,
  hints: <Lightbulb className="size-3.5" aria-hidden />,
  off: <MessageCircleOff className="size-3.5" aria-hidden />,
};

const TONE: Record<HelpLevel, "mint" | "amber" | "coral"> = { open: "mint", hints: "amber", off: "coral" };

export function isHelp(v: unknown): v is HelpLevel {
  return v === "open" || v === "hints" || v === "off";
}

/** The level a new lecturer exam gets when they pick nothing: the course default, else hints (newExamHelpLevel in lib/integrity). */
export function newExamLevel(courseSettings: { helpLevel?: unknown } | null | undefined): HelpLevel {
  return isHelp(courseSettings?.helpLevel) ? courseSettings.helpLevel : "hints";
}

/**
 * The level to show on an exam card, in the same order as resolveHelpLevel in lib/integrity: the exam's own level,
 * then open for a learner's own practice exam or a personal space, then the course default, then open (an exam made
 * before help levels existed has no level and stays open).
 *
 * With no exam (`null`) it gives the level a new lecturer exam would get, as newExamLevel does.
 */
export function cardHelpLevel(
  exam: { settings?: { helpLevel?: unknown } | null; createdBy?: string | null } | null | undefined,
  courseSettings: { helpLevel?: unknown } | null | undefined,
  viewer: { id?: string | null; manage?: boolean; personalSpace?: boolean } = {},
): HelpLevel {
  if (!exam) return newExamLevel(courseSettings);
  if (isHelp(exam.settings?.helpLevel)) return exam.settings.helpLevel;
  if (viewer.personalSpace) return "open";
  if (!viewer.manage && viewer.id && exam.createdBy === viewer.id) return "open";
  if (isHelp(courseSettings?.helpLevel)) return courseSettings.helpLevel;
  return "open";
}

/** "Tutor: hints only" and the like. `short` shows only the level ("Hints only"), for tight rows. */
export function HelpLevelBadge({ level, short, className }: { level: HelpLevel; short?: boolean; className?: string }) {
  const t = HELP_TEXT[level];
  return (
    <Badge tone={TONE[level]} className={className}>
      {ICON[level]}
      <span>{short ? t.short : t.label}</span>
    </Badge>
  );
}

/** The strip at the top of a test, so the student knows before they ask. */
export function HelpLevelBanner({ level }: { level: HelpLevel }) {
  return (
    <div
      role="note"
      className={cn(
        "flex items-center justify-center gap-2 border-b px-3 py-1.5 text-[12px] font-semibold",
        level === "off" ? "border-coral/30 bg-coral/10 text-coral" : level === "hints" ? "border-amber/40 bg-amber/15 text-[#7a4a1d]" : "border-line bg-mint/30 text-ink",
      )}
    >
      {ICON[level]}
      {HELP_TEXT[level].label}
    </div>
  );
}

/** Three large choices (44px+), for the exam builder and the lecturer's change dialog. */
export function HelpLevelPicker({ value, onChange, legend = "Tutor during this test" }: { value: HelpLevel; onChange: (v: HelpLevel) => void; legend?: string }) {
  const levels: HelpLevel[] = ["open", "hints", "off"];
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-semibold text-ink-3">{legend}</legend>
      <div role="radiogroup" aria-label={legend} className="grid gap-1.5 sm:grid-cols-3">
        {levels.map((l) => {
          const on = value === l;
          return (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(l)}
              className={cn(
                "flex min-h-12 flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition",
                on ? "border-ink bg-sage/70" : "border-line bg-paper hover:border-ink/30",
              )}
            >
              <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold">
                {ICON[l]}
                {HELP_TEXT[l].short}
              </span>
              <span className="text-[12px] leading-snug text-muted">{HELP_TEXT[l].detail}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * For the lecturer on the exam page: shows the level and lets them change it. A change applies at once, also to
 * students already in the test. "Use the course default" clears the exam's own level.
 */
export function ExamHelpControl({
  examId,
  level,
  courseLevel,
  ownLevel,
  onChanged,
}: {
  examId: string;
  level: HelpLevel;
  courseLevel: HelpLevel;
  /** True when the exam has its own level (not the course default). */
  ownLevel: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<HelpLevel>(level);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(next: HelpLevel | null) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/exams/${examId}`, { method: "PATCH", body: { helpLevel: next } });
      setOpen(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2">
        <HelpLevelBadge level={level} />
        {!ownLevel && <span className="text-[12px] text-muted">course default</span>}
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11"
          onClick={() => {
            setPick(level);
            setOpen(true);
          }}
        >
          Change
        </Button>
      </span>
      <Modal open={open} onClose={() => setOpen(false)} title="Tutor during this test">
        <div className="grid gap-4">
          <HelpLevelPicker value={pick} onChange={setPick} legend="How much can the tutor help?" />
          <p className="text-[13px] text-muted">This changes it at once, also for students who are taking the test now. The tutor never gives the full answer to a marked question.</p>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {ownLevel && (
              <Button variant="ghost" size="lg" onClick={() => void save(null)} disabled={busy}>
                Use the course default ({HELP_TEXT[courseLevel].short.toLowerCase()})
              </Button>
            )}
            <Button size="lg" onClick={() => void save(pick)} loading={busy}>
              Save
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
