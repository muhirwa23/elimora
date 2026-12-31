"use client";
import { useState } from "react";
import { Check, Copy, Download, HelpCircle, Lightbulb, MessageCircleQuestion, RefreshCw, UserRoundSearch } from "lucide-react";
import type { ClassWeek, WeekIdea } from "@/lib/classview";
import { useApi } from "@/lib/client/api";
import { Badge, Button, Card, cn, ErrorNote, Spinner } from "@/components/ui";
import { changeText, dayLabel, downloadCsv, plural } from "./format";

export const classWeekKey = (spaceId: string) => `/api/spaces/${spaceId}/class-week`;

/** The lecturer's one-glance view of the last 7 days in a course. Staff only: it names students who need help. */
export function ThisWeekCard({ spaceId }: { spaceId: string }) {
  const { data, error, mutate } = useApi<ClassWeek>(classWeekKey(spaceId));
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  async function download() {
    setDownloading(true);
    setDownloadError("");
    try {
      await downloadCsv(`${classWeekKey(spaceId)}?format=csv`, "this-week.csv");
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : "The download didn't work.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card className="p-4 sm:p-5" data-testid="this-week">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[18px] font-extrabold">This week</h2>
          <p className="text-[13px] text-muted">{data ? `${data.window.label} · compared with the 7 days before` : "The last 7 days in this class"}</p>
        </div>
        <Button
          variant="outline"
          onClick={download}
          loading={downloading}
          disabled={!data}
          icon={<Download className="size-4" />}
          className="h-11 w-full sm:w-auto"
        >
          Download CSV
        </Button>
      </div>
      <div className="mt-2">
        <ErrorNote>{downloadError}</ErrorNote>
      </div>

      {error ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl bg-coral/10 px-4 py-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <p className="text-sm text-[#a8391f]">We couldn&apos;t load this week&apos;s summary. {error.message}</p>
          <Button variant="outline" className="h-11" icon={<RefreshCw className="size-4" />} onClick={() => mutate()}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div className="grid min-h-32 place-items-center" aria-busy="true">
          <Spinner />
          <span className="sr-only">Loading this week</span>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Ideas week={data} />
          <NeedHelp week={data} />
          <div className="min-w-0 lg:col-span-2">
            <AiUse week={data} />
          </div>
        </div>
      )}
    </Card>
  );
}

function SectionTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-[15px] font-bold">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-sage text-moss" aria-hidden>
        {icon}
      </span>
      {children}
    </h3>
  );
}

function Ideas({ week }: { week: ClassWeek }) {
  return (
    <section aria-label="Ideas students got wrong most" className="flex min-w-0 flex-col gap-3">
      <SectionTitle icon={<Lightbulb className="size-4" />}>Ideas students got wrong most</SectionTitle>
      {week.ideas.length ? (
        <ol className="grid gap-2">
          {week.ideas.map((idea, i) => (
            <IdeaItem key={idea.key} idea={idea} n={i + 1} />
          ))}
        </ol>
      ) : (
        <p className="rounded-xl bg-cream px-3 py-4 text-sm text-muted">
          {week.aiUse.markedAnswers ? "No wrong answers this week." : "No answers yet this week."}
        </p>
      )}
      <Definitions items={[week.definitions.wrong, week.definitions.students, week.definitions.repeat, week.definitions.change, week.definitions.misconception]} />
    </section>
  );
}

function IdeaItem({ idea, n }: { idea: WeekIdea; n: number }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  async function copy() {
    if (!idea.practiceHref) return;
    try {
      await navigator.clipboard.writeText(new URL(idea.practiceHref, location.origin).toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError(true);
    }
  }
  const up = !idea.isNew && idea.change > 0;
  return (
    <li className="min-w-0 rounded-xl border border-line px-3 py-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-cream text-[12px] font-bold text-ink-2" aria-hidden>
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <div className="break-words text-[14px] font-semibold">{idea.label}</div>
          <div className="mt-0.5 text-[12px] text-muted">
            {plural(idea.wrong, "wrong answer")} · {plural(idea.students, "student")}
            {idea.repeat > 0 && ` · ${plural(idea.repeat, "repeat mistake")}`}
          </div>
          <Badge tone={idea.isNew ? "amber" : up ? "coral" : "sage"} className="mt-1">
            {changeText(idea.change, idea.isNew)}
          </Badge>
        </div>
      </div>
      {idea.misconception && (
        <p className="mt-2 truncate text-[13px] text-ink-2" title={idea.misconception.text}>
          <span className="font-semibold">Common mistake:</span> {idea.misconception.text}
          {idea.misconception.students > 1 && <span className="text-muted"> ({idea.misconception.students} students)</span>}
        </p>
      )}
      {idea.practiceHref && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="soft" className="h-11 sm:h-9" onClick={copy} icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}>
            {copied ? "Link copied" : "Copy practice link for students"}
          </Button>
          {copyError && <span className="text-[12px] text-muted">Couldn&apos;t copy. Students can open Practise in this class and pick this idea.</span>}
        </div>
      )}
    </li>
  );
}

function NeedHelp({ week }: { week: ClassWeek }) {
  const [all, setAll] = useState(false);
  const list = week.help.students;
  const shown = all ? list : list.slice(0, 6);
  return (
    <section aria-label="Students who need help" className="flex min-w-0 flex-col gap-3">
      <SectionTitle icon={<UserRoundSearch className="size-4" />}>Students who need help</SectionTitle>
      <p className="text-[13px] text-muted">{week.help.note}</p>
      {list.length ? (
        <ul className="grid gap-2" data-testid="needs-help">
          {shown.map((s) => (
            <li key={s.id} className="rounded-xl border border-line px-3 py-2.5">
              <div className="break-words text-[14px] font-semibold">{s.name}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {s.reasons.map((r) => (
                  <Badge key={r.code} tone={r.code === "inactive" ? "amber" : "coral"}>
                    {r.text}
                  </Badge>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 rounded-xl bg-cream px-3 py-4 text-sm text-muted">
          <Check className="size-4 text-moss" aria-hidden /> Nobody needs help under this rule right now.
        </p>
      )}
      {list.length > 6 && (
        <Button variant="ghost" className="h-11 self-start" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </Button>
      )}
      <details className="text-[13px] text-muted">
        <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold text-ink-2">
          <HelpCircle className="size-4" aria-hidden /> How students are picked
        </summary>
        <p className="mt-1">{week.help.rule}</p>
        <p className="mt-1">{week.definitions.activity}</p>
      </details>
    </section>
  );
}

function AiUse({ week }: { week: ClassWeek }) {
  const a = week.aiUse;
  const d = week.definitions;
  const share = a.enrolled ? Math.round((a.studentsUsingTutor / a.enrolled) * 100) : null;
  const stats: { label: string; value: string; note?: string; def: string }[] = [
    { label: "Tutor questions", value: String(a.tutorQuestions), note: `${a.tutorQuestionsLastWeek} the week before`, def: d.tutorQuestions },
    {
      label: "Students using the tutor",
      value: `${a.studentsUsingTutor} of ${a.enrolled}`,
      note: share === null ? "No students enrolled" : `${share}% of the class`,
      def: d.studentsUsingTutor,
    },
    { label: "Whiteboard lessons used", value: String(a.lessonsUsed), def: d.lessonsUsed },
    { label: "Quiz attempts", value: String(a.quizAttempts), def: d.quizAttempts },
    { label: "Practice rounds", value: String(a.practiceRounds), def: d.practiceRounds },
    { label: "Test attempts", value: String(a.examAttempts), def: d.examAttempts },
    { label: "Marked answers", value: String(a.markedAnswers), def: d.markedAnswers },
    { label: "Busiest day", value: a.busiestDay ? dayLabel(a.busiestDay.day) : "—", note: a.busiestDay ? plural(a.busiestDay.actions, "action") : "Nothing yet", def: d.busiestDay },
  ];
  return (
    <section aria-label="AI use this week" className="flex min-w-0 flex-col gap-3">
      <SectionTitle icon={<MessageCircleQuestion className="size-4" />}>AI use this week</SectionTitle>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl bg-cream px-3 py-2.5" title={s.def}>
            <dt className="text-[12px] font-semibold text-muted">{s.label}</dt>
            <dd className="mt-0.5 font-display text-[20px] font-extrabold tabular-nums leading-tight">{s.value}</dd>
            {s.note && <dd className="text-[12px] text-muted">{s.note}</dd>}
          </div>
        ))}
      </dl>
      <div>
        <div className="text-[13px] font-semibold text-ink-2">Topics asked about</div>
        {a.topics.length ? (
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {a.topics.map((t) => (
              <li key={t.key} className={cn("rounded-full bg-sage px-3 py-1.5 text-[13px] font-semibold text-ink-3")}>
                {t.label} <span className="font-normal text-muted">· {plural(t.students, "student")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[13px] text-muted">No topics recognised in tutor questions this week.</p>
        )}
      </div>
      <Definitions
        items={[d.window, d.tutorQuestions, d.studentsUsingTutor, d.lessonsUsed, d.quizAttempts, d.practiceRounds, d.examAttempts, d.markedAnswers, d.busiestDay, d.topics]}
      />
    </section>
  );
}

function Definitions({ items }: { items: string[] }) {
  return (
    <details className="text-[13px] text-muted">
      <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold text-ink-2">
        <HelpCircle className="size-4" aria-hidden /> What these numbers mean
      </summary>
      <ul className="mt-1 grid gap-1">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </details>
  );
}
