"use client";
import Link from "next/link";
import { useState } from "react";
import { BarChart3, ChevronRight, Flame, Layers, Target } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { Card, cn, EmptyState, ErrorNote, Spinner } from "@/components/ui";
import { buildActivityWeeks, masteryTone, pct, timeAgo } from "@/components/study/QuestionCard";

interface ProgressData {
  mastery: { spaceId: string; spaceName: string; concept: string; score: number | string; evidence: number; updatedAt: string }[];
  attempts: { id: string; score: number | null; maxScore: number | null; submittedAt: string; title: string | null; examId: string | null; setId: string | null }[];
  days: { day: string; events: number }[];
  cards: { reviewed: number; due: number } | null;
  streak: { weeks: number; daysThisWeek: number; goal: number };
}

const TONE_TILE = {
  coral: "bg-coral/15 border-coral/40 text-[#8f3a26]",
  amber: "bg-amber/25 border-amber/50 text-[#7a4a1d]",
  lime: "bg-lime/70 border-lime-2 text-ink",
} as const;

const LIME_LINK = "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-lime px-4 text-sm font-semibold text-ink transition hover:bg-lime-2";

const WEEKDAYS = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

export default function ProgressPage() {
  const { data, error } = useApi<ProgressData>("/api/progress");
  // A fixed "now" for this visit keeps the calendar and dates stable between renders.
  const [now] = useState(() => Date.now());

  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Spinner />
      </div>
    );
  }

  const weeks = buildActivityWeeks(data.days, new Date(now), 12);
  const activeDays = data.days.length;
  const nothingYet = !data.mastery.length && !data.attempts.length && !activeDays && !data.cards?.reviewed;

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-[26px] font-extrabold sm:text-[30px]">My progress</h1>
        <p className="mt-1 text-sm text-muted">How often you study, what you know well, and what needs another look.</p>
      </header>

      {nothingYet && (
        <EmptyState
          icon={<BarChart3 className="size-5" />}
          title="Your progress shows up here"
          action={
            <Link href="/app" className={LIME_LINK}>
              Start studying
            </Link>
          }
        >
          Open some class material and try a quiz or flashcards. Every answer helps us see what you know.
        </EmptyState>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <StreakCard streak={data.streak} />
        <Card className="p-5">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="text-[16px] font-bold">Last 12 weeks</h2>
            <span className="text-[12px] text-muted">
              {activeDays} {activeDays === 1 ? "day" : "days"} studied
            </span>
          </div>
          <ActivityGrid weeks={weeks} />
        </Card>
      </div>

      <section aria-labelledby="mastery-heading">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="mastery-heading" className="text-[18px] font-bold">
              What you know
            </h2>
            <p className="text-[13px] text-muted">Each tile is a topic from your classes, weakest first.</p>
          </div>
          <Legend />
        </div>
        {data.mastery.length ? (
          <MasteryMap rows={data.mastery} />
        ) : (
          <EmptyState icon={<Target className="size-5" />} title="No topics yet">
            Take a quiz or an exam and your topics will appear here, coloured by how well you know them.
          </EmptyState>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="attempts-heading">
          <h2 id="attempts-heading" className="mb-3 text-[18px] font-bold">
            Recent quizzes and exams
          </h2>
          {data.attempts.length ? (
            <Card className="divide-y divide-line overflow-hidden">
              {data.attempts.map((a) => (
                <AttemptRow key={a.id} a={a} now={now} />
              ))}
            </Card>
          ) : (
            <EmptyState title="Nothing marked yet">Your quiz and exam scores will be listed here.</EmptyState>
          )}
        </section>

        <section aria-labelledby="cards-heading">
          <h2 id="cards-heading" className="mb-3 text-[18px] font-bold">
            Flashcards
          </h2>
          <Card className="p-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-sage/60 p-3">
                <div className="font-display text-[26px] font-extrabold leading-none">{data.cards?.reviewed ?? 0}</div>
                <div className="mt-1 text-[12px] text-muted">cards learning</div>
              </div>
              <div className={cn("rounded-xl p-3", data.cards?.due ? "bg-lime/60" : "bg-sage/60")}>
                <div className="font-display text-[26px] font-extrabold leading-none">{data.cards?.due ?? 0}</div>
                <div className="mt-1 text-[12px] text-muted">due for review</div>
              </div>
            </div>
            <p className="mt-3 text-[13px] text-muted">
              {data.cards?.due
                ? "A few minutes of review now helps these stick."
                : data.cards?.reviewed
                  ? "All caught up. New cards come due over the next days."
                  : "Open flashcards on any class material to start."}
            </p>
            {!!data.cards?.due && (
              <Link href="/app/review" className={cn(LIME_LINK, "mt-3 w-full")}>
                <Layers className="size-4" aria-hidden /> Review {data.cards.due} {data.cards.due === 1 ? "card" : "cards"}
              </Link>
            )}
          </Card>
        </section>
      </div>
    </div>
  );
}

function StreakCard({ streak }: { streak: ProgressData["streak"] }) {
  const met = streak.daysThisWeek >= streak.goal;
  return (
    <Card className="flex flex-col gap-4 bg-ink p-5 text-paper">
      <div className="flex items-center gap-3">
        <span className="grid size-12 place-items-center rounded-2xl bg-lime/15">
          <Flame className={cn("size-6", streak.weeks ? "text-amber" : "text-paper/50")} aria-hidden />
        </span>
        <div>
          <div className="font-display text-[26px] font-extrabold leading-none">
            {streak.weeks} {streak.weeks === 1 ? "week" : "weeks"}
          </div>
          <div className="mt-1 text-[13px] text-paper/70">{streak.weeks ? "study streak" : "Start your streak this week"}</div>
        </div>
      </div>
      <div>
        <div className="mb-1.5 flex justify-between text-[12px] text-paper/70">
          <span>This week</span>
          <span>
            {Math.min(streak.daysThisWeek, 7)} of {streak.goal} days
          </span>
        </div>
        <div className="flex gap-1.5" aria-hidden>
          {Array.from({ length: Math.max(streak.goal, Math.min(streak.daysThisWeek, 7)) }, (_, i) => (
            <span key={i} className={cn("h-2 flex-1 rounded-full", i < streak.daysThisWeek ? "bg-lime" : "bg-paper/15")} />
          ))}
        </div>
        <p className="mt-2 text-[13px] text-paper/80">
          {met ? "Goal met for this week. Keep it up." : `Study ${streak.goal - streak.daysThisWeek} more ${streak.goal - streak.daysThisWeek === 1 ? "day" : "days"} this week to keep it going.`}
        </p>
      </div>
    </Card>
  );
}

function ActivityGrid({ weeks }: { weeks: ReturnType<typeof buildActivityWeeks> }) {
  const level = (n: number) => (n <= 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : 3);
  const fmt = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const monthLabel = (w: (typeof weeks)[number], i: number) => {
    const m = w[0].date.slice(0, 7);
    const prev = i > 0 ? weeks[i - 1][0].date.slice(0, 7) : "";
    return m !== prev ? new Date(`${w[0].date}T12:00:00Z`).toLocaleDateString(undefined, { month: "short" }) : "";
  };
  return (
    <div className="overflow-x-auto">
      <div className="inline-grid grid-flow-col gap-1" style={{ gridTemplateRows: "auto repeat(7, minmax(0, 1fr))" }}>
        <span />
        {WEEKDAYS.map((d, i) => (
          <span key={i} className="pr-1 text-[10px] leading-4 text-muted sm:leading-5">
            {d}
          </span>
        ))}
        {weeks.map((w, wi) => [
          <span key={`m${wi}`} className="h-4 text-[10px] text-muted">
            {monthLabel(w, wi)}
          </span>,
          ...w.map((c) => (
            <span
              key={c.date}
              title={c.future ? undefined : `${fmt(c.date)}: ${c.events ? `${c.events} ${c.events === 1 ? "activity" : "activities"}` : "no study"}`}
              className={cn(
                "size-4 rounded-[4px] sm:size-5 sm:rounded-[5px]",
                c.future ? "bg-transparent" : ["bg-sage", "bg-mint", "bg-moss/70", "bg-ink"][level(c.events)],
              )}
            />
          )),
        ])}
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-[11px] text-muted" aria-hidden>
        Less
        {["bg-sage", "bg-mint", "bg-moss/70", "bg-ink"].map((c) => (
          <span key={c} className={cn("size-3 rounded-[3px]", c)} />
        ))}
        More
      </div>
      <p className="sr-only">
        You studied on {weeks.flat().filter((c) => c.events > 0).length} of the last {weeks.flat().filter((c) => !c.future).length} days.
      </p>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-3 text-[12px] text-muted">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-coral/60" /> Needs work (under 40%)
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-amber/70" /> Getting there
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-lime" /> Strong (70%+)
      </span>
    </div>
  );
}

function MasteryMap({ rows }: { rows: ProgressData["mastery"] }) {
  const groups = new Map<string, { name: string; items: { concept: string; score: number; evidence: number }[] }>();
  for (const r of rows) {
    const g = groups.get(r.spaceId) ?? { name: r.spaceName, items: [] };
    g.items.push({ concept: r.concept, score: Math.max(0, Math.min(1, Number(r.score) || 0)), evidence: r.evidence });
    groups.set(r.spaceId, g);
  }
  const list = [...groups.entries()].map(([id, g]) => ({ id, ...g, items: g.items.sort((a, b) => a.score - b.score || a.concept.localeCompare(b.concept)) }));
  return (
    <div className="grid gap-4">
      {list.map((g) => {
        const avg = g.items.reduce((n, i) => n + i.score, 0) / g.items.length;
        return (
          <Card key={g.id} className="p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <Link href={`/app/spaces/${g.id}`} className="inline-flex min-w-0 items-center gap-1 font-bold hover:underline">
                <span className="truncate">{g.name}</span>
                <ChevronRight className="size-4 shrink-0 text-muted" />
              </Link>
              <span className="shrink-0 text-[12px] text-muted">
                {g.items.length} {g.items.length === 1 ? "topic" : "topics"} · {Math.round(avg * 100)}% overall
              </span>
            </div>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {g.items.map((it) => {
                const tone = masteryTone(it.score);
                return (
                  <li
                    key={it.concept}
                    className={cn("flex min-h-16 flex-col justify-between gap-1 rounded-xl border px-3 py-2.5", TONE_TILE[tone])}
                    title={`${it.concept}: ${Math.round(it.score * 100)}% from ${it.evidence} ${it.evidence === 1 ? "answer" : "answers"}`}
                  >
                    <span className="line-clamp-2 text-[13px] font-semibold leading-snug">{it.concept}</span>
                    <span className="font-display text-[17px] font-extrabold leading-none">
                      {Math.round(it.score * 100)}%
                      <span className="sr-only"> {tone === "coral" ? "needs work" : tone === "amber" ? "getting there" : "strong"}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}

function AttemptRow({ a, now }: { a: ProgressData["attempts"][number]; now: number }) {
  const p = pct(a.score, a.maxScore);
  const inner = (
    <>
      <span
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-xl font-display text-[14px] font-extrabold",
          p === null ? "bg-sage text-muted" : p < 40 ? "bg-coral/15 text-coral" : p < 70 ? "bg-amber/25 text-[#8a5322]" : "bg-lime text-ink",
        )}
      >
        {p === null ? "…" : `${p}%`}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{a.title || (a.examId ? "Exam" : "Quiz")}</span>
        <span className="block text-[12px] text-muted">
          {a.examId ? "Exam" : "Quiz"} · {timeAgo(a.submittedAt, now)}
        </span>
      </span>
    </>
  );
  if (a.examId) {
    return (
      <Link href={`/app/attempts/${a.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-cream">
        {inner}
        <ChevronRight className="size-4 text-muted" />
      </Link>
    );
  }
  return <div className="flex items-center gap-3 px-4 py-3">{inner}</div>;
}
