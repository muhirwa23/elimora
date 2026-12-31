"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Download, RefreshCw } from "lucide-react";
import type { ClassWeek, CourseWeekRow } from "@/lib/classview";
import { useApi } from "@/lib/client/api";
import { PageHeader } from "@/components/institution/Shell";
import { Badge, Button, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";
import { dayLabel, downloadCsv, plural } from "./format";

interface Data {
  scope: "institution" | "department" | "my_courses";
  /** A head of department's own department (their view covers only its courses). */
  headDepartment?: string | null;
  departments: string[];
  department: string | null;
  rule: string;
  window: ClassWeek["window"];
  courses: CourseWeekRow[];
}

/** Coordinators and deans: every course in their scope this week, one row each, linking to the course's own view. */
export function InstitutionWeek() {
  const [department, setDepartment] = useState("");
  const path = `/api/institution/class-week${department ? `?${new URLSearchParams({ department })}` : ""}`;
  const { data, error, mutate } = useApi<Data>(path, { keepPreviousData: true });
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  async function download() {
    setDownloading(true);
    setDownloadError("");
    try {
      const q = new URLSearchParams({ format: "csv", ...(department ? { department } : {}) });
      await downloadCsv(`/api/institution/class-week?${q}`, "this-week-courses.csv");
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : "The download didn't work.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="This week"
        description={
          data
            ? `${data.window.label}. ${scopeText(data)}: the ideas students got wrong most, how many students need help, and AI use.`
            : "The last 7 days in each course."
        }
        actions={
          <Button variant="outline" className="h-11" onClick={download} loading={downloading} disabled={!data} icon={<Download className="size-4" />}>
            Download CSV
          </Button>
        }
      />
      <div className="mb-4 grid gap-3">
        <ErrorNote>{downloadError}</ErrorNote>
        {/* One department (a head of department's view) needs no filter. */}
        {data && data.departments.length > 1 && (
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2 sm:flex-row sm:items-center sm:gap-3">
            Department
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="min-h-11 rounded-xl border border-line bg-paper px-3 text-[14px] font-normal text-ink sm:w-72"
            >
              <option value="">All departments</option>
              {data.departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {error ? (
        <div className="flex flex-col gap-3 rounded-xl bg-coral/10 px-4 py-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <p className="text-sm text-[#a8391f]">We couldn&apos;t load this week. {error.message}</p>
          <Button variant="outline" className="h-11" icon={<RefreshCw className="size-4" />} onClick={() => mutate()}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div className="grid min-h-40 place-items-center" aria-busy="true">
          <Spinner />
        </div>
      ) : !data.courses.length ? (
        <EmptyState title="No active courses here">Courses show up here once they are created and have students.</EmptyState>
      ) : (
        <ul className="grid gap-3" data-testid="institution-week">
          {data.courses.map((c) => (
            <li key={c.id}>
              <CourseRow c={c} />
            </li>
          ))}
        </ul>
      )}
      {data && (
        <p className="mt-6 text-[12px] text-muted">
          {data.rule} Open a course to see who and why; this page shows counts only.
        </p>
      )}
    </div>
  );
}

function scopeText(d: Data): string {
  if (d.scope === "institution") return "Every active course";
  if (d.scope === "department") return d.headDepartment ? `Every active course in ${d.headDepartment}` : "Every active course in your department";
  return "Your courses";
}

function CourseRow({ c }: { c: CourseWeekRow }) {
  const a = c.aiUse;
  return (
    <Link href={`/app/spaces/${c.id}/teach`} className="block rounded-[var(--radius-card)] focus-visible:outline-2 focus-visible:outline-moss">
      <Card className="p-4 transition hover:border-ink/30 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-words text-[16px] font-bold">{c.name}</span>
              {c.courseCode && <Badge>{c.courseCode}</Badge>}
              {c.department && <span className="text-[12px] text-muted">{c.department}</span>}
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)_minmax(0,1fr)]">
              <div>
                <div className="text-[12px] font-semibold text-muted">Ideas got wrong most</div>
                {c.ideas.length ? (
                  <ol className="mt-1 grid gap-0.5 text-[14px]">
                    {c.ideas.map((i) => (
                      <li key={i.key} className="truncate" title={i.label}>
                        {i.label} <span className="text-[12px] text-muted">· {plural(i.wrong, "wrong answer")}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-1 text-[13px] text-muted">{a.markedAnswers ? "No wrong answers this week" : "No answers yet this week"}</p>
                )}
              </div>
              <div>
                <div className="text-[12px] font-semibold text-muted">Students who need help</div>
                <div className="mt-0.5 font-display text-[22px] font-extrabold tabular-nums">
                  {c.needingHelp} <span className="text-[13px] font-semibold text-muted">of {a.enrolled}</span>
                </div>
              </div>
              <div>
                <div className="text-[12px] font-semibold text-muted">AI use</div>
                <ul className="mt-1 grid gap-0.5 text-[13px] text-ink-2">
                  <li>
                    {plural(a.tutorQuestions, "tutor question")} · {a.studentsUsingTutor} of {a.enrolled} students
                  </li>
                  <li>
                    {plural(a.lessonsUsed, "lesson")} used · {plural(a.quizAttempts, "quiz", "quizzes")} · {plural(a.practiceRounds, "practice round")} ·{" "}
                    {plural(a.examAttempts, "test")}
                  </li>
                  {a.busiestDay && <li>Busiest day {dayLabel(a.busiestDay.day)}</li>}
                </ul>
              </div>
            </div>
          </div>
          <ChevronRight className="mt-1 size-5 shrink-0 text-muted" aria-hidden />
        </div>
      </Card>
    </Link>
  );
}
