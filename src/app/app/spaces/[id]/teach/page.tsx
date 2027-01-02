"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AlertCircle, ArrowLeft, Check, Copy, FileText, MessageCircleQuestion, RefreshCw, ShieldCheck, Sparkles, Users } from "lucide-react";
import { KIND_LABEL, type StudyKind } from "@/lib/study/schemas";
import { api, useApi } from "@/lib/client/api";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Input, Label, Modal, Segmented, Spinner } from "@/components/ui";
import { masteryTone, timeAgo } from "@/components/study/QuestionCard";
import { AdaptivePath } from "@/components/adaptive/AdaptivePath";
import { classWeekKey, ThisWeekCard } from "@/components/classview/ThisWeekCard";
import { CourseReadiness } from "@/components/setup/CourseReadiness";
import type { ClassWeek } from "@/lib/classview";

type Num = number | string | null;

interface Student {
  id: string;
  name: string;
  email: string;
  needsGuardianConsent: boolean;
  guardianConsentAt: string | null;
  lastActive: string | null;
  activeDays7: number;
  mastery: Num;
  questions: number;
  avgScore: Num;
}

interface Dashboard {
  space: { id: string; name: string; joinCode: string | null };
  students: Student[];
  concepts: { concept: string; score: Num; students: number; evidence: number }[];
  questions: { content: string; createdAt: string; documentTitle: string | null }[];
  pending: { id: string; kind: StudyKind; title: string; createdAt: string; documentTitle: string; documentId: string }[];
  usage: { promptTokens: Num; completionTokens: Num; calls: number } | null;
}

const toNum = (v: Num | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));
const percentOf = (v: Num) => {
  const n = toNum(v);
  return n === null || !Number.isFinite(n) ? null : Math.round(n * 100);
};

function compact(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

const toneText = { coral: "text-coral", amber: "text-[#8a5322]", lime: "text-moss" } as const;
const toneBar = { coral: "bg-coral", amber: "bg-amber", lime: "bg-moss" } as const;

/** Students shown at a time in the class list; the rest are one tap away (and the search finds anyone). */
const STUDENT_PAGE = 50;

export default function TeachPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, mutate } = useApi<Dashboard>(`/api/spaces/${id}/dashboard`);
  // "Needs attention" uses the same one rule as the "This week" card, so a student is flagged for the same reasons everywhere.
  const { data: week, error: weekError, mutate: mutateWeek } = useApi<ClassWeek>(classWeekKey(id));
  const [now] = useState(() => Date.now());
  const [filter, setFilter] = useState<"all" | "attention">("all");
  // A class of hundreds: find a student by name or email, and show the list a page at a time.
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(STUDENT_PAGE);
  const [consentFor, setConsentFor] = useState<Student | null>(null);
  const [copied, setCopied] = useState(false);
  const [approving, setApproving] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  if (error) {
    const forbidden = "status" in error && (error as { status: number }).status === 403;
    return (
      <div className="mx-auto max-w-xl">
        <EmptyState
          icon={<AlertCircle className="size-5" />}
          title={forbidden ? "This page is for the class's lecturers" : "We couldn't load the class dashboard"}
          action={
            <Link href={`/app/spaces/${id}`} className="font-semibold text-moss underline">
              Back to the class
            </Link>
          }
        >
          {forbidden ? "Ask the lecturer who runs this class to add you as a co-teacher." : error.message}
        </EmptyState>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Spinner />
      </div>
    );
  }

  const { space, students, concepts, questions, pending } = data;
  const behind = new Set(week?.help.students.map((s) => s.id) ?? []);
  // Until the class week has loaded, nobody is known to need attention: show "…" (or the error), never a false 0.
  const weekState = week ? "ready" : weekError ? "error" : "loading";
  const active7 = students.filter((s) => s.activeDays7 > 0).length;
  const masteries = students.map((s) => toNum(s.mastery)).filter((n): n is number => n !== null && Number.isFinite(n));
  const avgMastery = masteries.length ? masteries.reduce((a, b) => a + b, 0) / masteries.length : null;
  const totalQuestions = students.reduce((n, s) => n + (Number(s.questions) || 0), 0);
  const tokens = (toNum(data.usage?.promptTokens) ?? 0) + (toNum(data.usage?.completionTokens) ?? 0);
  const filtered = filter === "attention" ? students.filter((s) => behind.has(s.id)) : students;
  const needle = search.trim().toLowerCase();
  const shown = needle ? filtered.filter((s) => s.name.toLowerCase().includes(needle) || (s.email ?? "").toLowerCase().includes(needle)) : filtered;
  const page = shown.slice(0, limit);
  const needsConsent = (s: Student) => s.needsGuardianConsent && !s.guardianConsentAt;
  const waitingConsent = students.filter(needsConsent).length;

  async function copyCode() {
    if (!space.joinCode) return;
    try {
      await navigator.clipboard.writeText(space.joinCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError("Couldn't copy. Select the code and copy it by hand.");
    }
  }

  async function approve(setId: string) {
    setApproving(setId);
    setActionError("");
    try {
      await api(`/api/study-sets/${setId}`, { method: "PATCH", body: { approved: true } });
      await mutate();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't approve it.");
    } finally {
      setApproving(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Link href={`/app/spaces/${space.id}`} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg py-1 text-[13px] font-semibold text-muted hover:text-ink sm:min-h-0">
        <ArrowLeft className="size-4" /> Back to the class
      </Link>

      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">Class dashboard</p>
          <h1 className="mt-1 truncate text-[26px] font-extrabold leading-tight sm:text-[30px]">{space.name}</h1>
          <Link href={`/institution/courses/${space.id}`} className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-moss hover:underline sm:min-h-0">
            Groups, publishing and staff are in the institution portal
          </Link>
        </div>
        {space.joinCode && (
          <div className="flex items-center gap-2 self-start rounded-2xl border border-line bg-paper py-1.5 pl-4 pr-1.5 sm:self-auto">
            <div>
              <div className="text-[11px] font-semibold text-muted">Join code</div>
              <div className="select-all font-display text-[18px] font-extrabold tracking-[0.18em]">{space.joinCode}</div>
            </div>
            <Button variant="soft" size="sm" onClick={copyCode} className="min-h-11 sm:min-h-0" icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} aria-label="Copy join code">
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        )}
      </header>
      <CourseReadiness spaceId={space.id} className="mt-4" />

      <ErrorNote>{actionError}</ErrorNote>

      <ThisWeekCard spaceId={space.id} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Students" value={String(students.length)} note={waitingConsent ? `${waitingConsent} waiting for consent` : undefined} />
        <StatCard label="Active in the last 7 days" value={String(active7)} note={students.length ? `${Math.round((active7 / students.length) * 100)}% of the class` : undefined} />
        <StatCard
          label="Average mastery"
          value={avgMastery === null ? "—" : `${Math.round(avgMastery * 100)}%`}
          tone={avgMastery === null ? undefined : masteryTone(avgMastery)}
        />
        <StatCard label="Questions asked" value={compact(totalQuestions)} />
        <StatCard
          label="AI use, last 30 days"
          value={compact(tokens)}
          note={`tokens · ${data.usage?.calls ?? 0} ${data.usage?.calls === 1 ? "request" : "requests"}`}
          className="col-span-2 md:col-span-1"
        />
      </div>

      <ClassMemory spaceId={space.id} />
      <CodeReviews spaceId={space.id} />
      <DebateSummary spaceId={space.id} />

      <AdaptivePath spaceId={space.id} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <h2 className="text-[16px] font-bold">Concepts the class finds hard</h2>
          <p className="mb-4 text-[13px] text-muted">Average mastery across students, weakest first.</p>
          {concepts.length ? (
            <ul className="grid gap-3">
              {concepts.slice(0, 10).map((c) => {
                const v = Math.max(0, Math.min(1, toNum(c.score) ?? 0));
                const tone = masteryTone(v);
                return (
                  <li key={c.concept} className="grid gap-1">
                    <div className="flex items-baseline gap-2 text-[14px]">
                      <span className="min-w-0 flex-1 truncate font-semibold" title={c.concept}>
                        {c.concept}
                      </span>
                      <span className="text-[12px] text-muted">
                        {c.students} {c.students === 1 ? "student" : "students"}
                      </span>
                      <span className={cn("w-10 text-right font-bold tabular-nums", toneText[tone])}>{Math.round(v * 100)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-sage">
                      <div className={cn("h-full rounded-full", toneBar[tone])} style={{ width: `${Math.max(3, Math.round(v * 100))}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl bg-cream px-3 py-4 text-sm text-muted">Topics show up here once students take quizzes or exams.</p>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="text-[16px] font-bold">Study sets waiting for your check</h2>
          <p className="mb-4 text-[13px] text-muted">Students see “checked by your lecturer” once you approve.</p>
          {pending.length ? (
            <ul className="grid gap-2">
              {pending.map((p) => (
                <li key={p.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sage text-moss" aria-hidden>
                    <Sparkles className="size-4" />
                  </span>
                  <Link href={`/app/docs/${p.documentId}`} className="min-w-0 flex-1 hover:underline">
                    <span className="block truncate text-[14px] font-semibold">{p.title || KIND_LABEL[p.kind] || p.kind}</span>
                    <span className="block truncate text-[12px] text-muted">
                      {KIND_LABEL[p.kind] ?? p.kind} · {p.documentTitle}
                    </span>
                  </Link>
                  <Button size="sm" variant="lime" className="min-h-11 sm:min-h-0" onClick={() => approve(p.id)} loading={approving === p.id} disabled={!!approving && approving !== p.id}>
                    Approve
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 rounded-xl bg-cream px-3 py-4 text-sm text-muted">
              <Check className="size-4 text-moss" aria-hidden /> All study sets are checked.
            </p>
          )}
        </Card>
      </div>

      <section aria-labelledby="students-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="students-heading" className="text-[18px] font-bold">
            Students
          </h2>
          {students.length > 0 && (
            <Segmented
              value={filter}
              onChange={(v) => {
                setFilter(v);
                setLimit(STUDENT_PAGE);
              }}
              options={[
                { value: "all", label: `All (${students.length})` },
                { value: "attention", label: `Needs attention (${weekState === "ready" ? behind.size : weekState === "error" ? "?" : "…"})` },
              ]}
            />
          )}
        </div>

        {students.length > STUDENT_PAGE && (
          <Input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(STUDENT_PAGE);
            }}
            placeholder="Find a student by name or email"
            aria-label="Find a student by name or email"
            className="max-w-md"
          />
        )}

        {!students.length ? (
          <EmptyState icon={<Users className="size-5" />} title="No students yet">
            {space.joinCode ? `Share the join code ${space.joinCode} with your class so they can join.` : "Invite students to this class to see their progress here."}
          </EmptyState>
        ) : filter === "attention" && weekState === "loading" ? (
          <p className="flex items-center gap-2 rounded-xl bg-cream px-4 py-4 text-sm text-muted" aria-busy="true">
            <Spinner /> Checking who needs attention…
          </p>
        ) : filter === "attention" && weekState === "error" ? (
          <div className="flex flex-col gap-2">
            <ErrorNote>{weekError?.message ? `We couldn't check who needs attention: ${weekError.message}` : "We couldn't check who needs attention."}</ErrorNote>
            <Button variant="outline" className="h-11 self-start" onClick={() => void mutateWeek()} icon={<RefreshCw className="size-4" />}>
              Try again
            </Button>
          </div>
        ) : !shown.length ? (
          <p className="rounded-xl bg-cream px-4 py-4 text-sm text-muted">{needle ? `No student matches "${search.trim()}".` : "Nobody needs attention right now."}</p>
        ) : (
          <>
            {/* Desktop table */}
            <Card className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[14px]">
                <thead>
                  <tr className="border-b border-line text-[12px] font-semibold text-muted">
                    <th scope="col" className="px-4 py-3">
                      Student
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Last active
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Days active (7 d)
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Mastery
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Avg score
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Questions
                    </th>
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {page.map((s) => (
                    <tr key={s.id} className={cn(behind.has(s.id) && "bg-coral/[0.04]")}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{s.name}</span>
                          {behind.has(s.id) && <Badge tone="coral">Needs attention</Badge>}
                        </div>
                        <div className="text-[12px] text-muted">{s.email}</div>
                      </td>
                      <td className="px-3 py-3 text-ink-3">{timeAgo(s.lastActive, now, true)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{s.activeDays7}</td>
                      <td className="px-3 py-3 text-right">
                        <PercentCell value={percentOf(s.mastery)} />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <PercentCell value={percentOf(s.avgScore)} />
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{s.questions}</td>
                      <td className="px-4 py-3 text-right">
                        <ConsentAction s={s} onRecord={() => setConsentFor(s)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            {/* Phone cards */}
            <ul className="grid gap-2 md:hidden">
              {page.map((s) => (
                <li key={s.id}>
                  <Card className={cn("p-4", behind.has(s.id) && "border-coral/40")}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{s.name}</div>
                        <div className="truncate text-[12px] text-muted">{s.email}</div>
                      </div>
                      {behind.has(s.id) && <Badge tone="coral">Needs attention</Badge>}
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <MiniStat label="Mastery" value={<PercentCell value={percentOf(s.mastery)} />} />
                      <MiniStat label="Avg score" value={<PercentCell value={percentOf(s.avgScore)} />} />
                      <MiniStat label="Questions" value={s.questions} />
                    </dl>
                    <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-muted">
                      <span>
                        Active {timeAgo(s.lastActive, now, true).toLowerCase()} · {s.activeDays7} {s.activeDays7 === 1 ? "day" : "days"} this week
                      </span>
                      <ConsentAction s={s} onRecord={() => setConsentFor(s)} />
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
            {shown.length > STUDENT_PAGE && (
              <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted" data-testid="students-paging">
                <span>
                  Showing {page.length} of {shown.length} students
                </span>
                {page.length < shown.length && (
                  <Button variant="outline" className="h-11" onClick={() => setLimit((n) => n + STUDENT_PAGE)}>
                    Show {Math.min(STUDENT_PAGE, shown.length - page.length)} more
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="questions-heading">
        <h2 id="questions-heading" className="mb-3 text-[18px] font-bold">
          Recent student questions
        </h2>
        {questions.length ? (
          <Card className="divide-y divide-line overflow-hidden">
            {questions.slice(0, 20).map((q, i) => (
              <div key={i} className="flex gap-3 px-4 py-3">
                <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-3 whitespace-pre-line text-[14px]">{q.content}</p>
                  <p className="mt-1 flex items-center gap-1 text-[12px] text-muted">
                    {q.documentTitle && (
                      <>
                        <FileText className="size-3" aria-hidden /> <span className="truncate">{q.documentTitle}</span> ·
                      </>
                    )}{" "}
                    {timeAgo(q.createdAt, now)}
                  </p>
                </div>
              </div>
            ))}
          </Card>
        ) : (
          <EmptyState icon={<MessageCircleQuestion className="size-5" />} title="No questions yet">
            When students ask the tutor about your material, their questions appear here. Names are not shown.
          </EmptyState>
        )}
      </section>

      <ConsentModal
        student={consentFor}
        onClose={() => setConsentFor(null)}
        onSaved={() => {
          setConsentFor(null);
          void mutate();
        }}
      />
    </div>
  );
}

function StatCard({ label, value, note, tone, className }: { label: string; value: string; note?: string; tone?: "coral" | "amber" | "lime"; className?: string }) {
  return (
    <Card className={cn("p-4", className)}>
      <div className="text-[12px] font-semibold text-muted">{label}</div>
      <div className={cn("mt-1 font-display text-[26px] font-extrabold leading-none", tone && toneText[tone])}>{value}</div>
      {note && <div className="mt-1.5 text-[12px] text-muted">{note}</div>}
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-cream px-2 py-2">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="mt-0.5 font-bold tabular-nums">{value}</dd>
    </div>
  );
}

function PercentCell({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted">—</span>;
  return <span className={cn("font-semibold tabular-nums", toneText[masteryTone(value / 100)])}>{value}%</span>;
}

function ConsentAction({ s, onRecord }: { s: Student; onRecord: () => void }) {
  if (s.needsGuardianConsent && !s.guardianConsentAt) {
    return (
      <Button size="sm" variant="outline" className="min-h-11 sm:min-h-0" onClick={onRecord} icon={<ShieldCheck className="size-3.5" />}>
        Record consent
      </Button>
    );
  }
  if (s.needsGuardianConsent && s.guardianConsentAt) {
    return (
      <Badge tone="mint">
        <ShieldCheck className="size-3" /> Consent on file
      </Badge>
    );
  }
  return null;
}

const METHODS = ["Signed paper form", "Phone call with the guardian", "Email from the guardian", "In person at school"];

function ConsentModal({ student, onClose, onSaved }: { student: Student | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal open={!!student} onClose={onClose} title="Record guardian consent">
      {student && <ConsentForm key={student.id} student={student} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function ConsentForm({ student, onClose, onSaved }: { student: Student; onClose: () => void; onSaved: () => void }) {
  const [guardianName, setGuardianName] = useState("");
  const [guardianContact, setGuardianContact] = useState("");
  const [method, setMethod] = useState(METHODS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = guardianName.trim().length >= 2 && guardianContact.trim().length >= 4 && method.trim().length >= 3;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/consent", {
        body: { userId: student.id, guardianName: guardianName.trim(), guardianContact: guardianContact.trim(), method: method.trim() },
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the consent.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4">
      <p className="text-sm text-ink-3">
        <strong>{student.name}</strong> is under 16, so a parent or guardian must agree before they can use the AI tutor. Record it here once you have their consent.
      </p>
      <label className="block">
        <Label>Parent or guardian&apos;s name</Label>
        <Input value={guardianName} onChange={(e) => setGuardianName(e.target.value)} autoComplete="off" maxLength={120} required />
      </label>
      <label className="block">
        <Label>Their phone or email</Label>
        <Input value={guardianContact} onChange={(e) => setGuardianContact(e.target.value)} autoComplete="off" maxLength={160} required />
      </label>
      <label className="block">
        <Label>How they gave consent</Label>
        <Input value={method} onChange={(e) => setMethod(e.target.value)} list="consent-methods" maxLength={120} required />
        <datalist id="consent-methods">
          {METHODS.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      <p className="text-[12px] text-muted">This is kept with the student&apos;s record and can be shown if anyone asks.</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={busy} disabled={!valid}>
          Save consent
        </Button>
      </div>
    </form>
  );
}

interface ClassMemoryData {
  concepts: { conceptKey: string; label: string; students: number; struggling: number; avgMastery: number; repeatWrong: number; due: number; mistakes: { text: string; students: number }[] }[];
  impact: Record<"personal" | "holdout" | "none", { mistakes: number; repeated: number; repeatRate: number | null; gain: number | null }> & { holdoutPercent: number };
}

/** The tutor's memory, summed up for this class's lecturer: the most common mistakes, and whether reteaching helps. */
function ClassMemory({ spaceId }: { spaceId: string }) {
  const { data } = useApi<ClassMemoryData>(`/api/spaces/${spaceId}/memory`);
  if (!data || !data.concepts.length) return null;
  const hard = data.concepts.filter((c) => c.struggling > 0).slice(0, 5);
  const { personal, none } = data.impact;
  const rate = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
  return (
    <Card className="p-5" data-testid="class-memory">
      <h2 className="text-[16px] font-bold">Mistakes students keep making</h2>
      <p className="mb-4 text-[13px] text-muted">From your students&apos; own quiz, exam, flashcard and lesson answers. The tutor goes over these exact mistakes with each student.</p>
      {hard.length ? (
        <ul className="grid gap-3">
          {hard.map((c) => (
            <li key={c.conceptKey} className="rounded-xl border border-line px-3 py-2.5">
              <div className="flex items-baseline gap-2 text-[14px]">
                <span className="min-w-0 flex-1 truncate font-semibold">{c.label}</span>
                <span className="text-[12px] text-muted">
                  {c.struggling} of {c.students} {c.students === 1 ? "student" : "students"} struggling
                </span>
              </div>
              {c.mistakes.map((m) => (
                <p key={m.text} className="mt-1 text-[13px] text-ink-2">
                  {m.text} <span className="text-muted">({m.students})</span>
                </p>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-cream px-3 py-4 text-sm text-muted">No idea has students struggling right now.</p>
      )}
      {personal.mistakes + none.mistakes > 0 && (
        <p className="mt-4 text-[13px] text-muted" data-testid="memory-impact">
          After a mistake, students got the same idea wrong again {rate(personal.repeatRate)} of the time when the tutor went over it with them
          ({personal.mistakes} cases), and {rate(none.repeatRate)} when it didn&apos;t ({none.mistakes} cases).
        </p>
      )}
    </Card>
  );
}

interface CodeReviewsData { labs: { studySetId: string; title: string; step: string; reviews: number; students: number; kinds: { name: string; n: number }[]; failing: { name: string; n: number }[] }[] }

const REVIEW_KIND: Record<string, string> = { error: "error messages", logic: "logic", "missed case": "missed cases", clarity: "clarity" };

/** Code lab reviews in this course (guide 08): how often students asked, and what came up most. Counts only. */
function CodeReviews({ spaceId }: { spaceId: string }) {
  const { data } = useApi<CodeReviewsData>(`/api/spaces/${spaceId}/code-reviews`);
  if (!data?.labs.length) return null;
  return (
    <Card className="p-5" data-testid="code-reviews">
      <h2 className="text-[16px] font-bold">Code lab reviews</h2>
      <p className="mb-4 text-[13px] text-muted">How often students asked for a review of their code in a lesson, and what the reviews pointed to most. Students&apos; code isn&apos;t shown here.</p>
      <ul className="grid gap-3">
        {data.labs.map((l) => (
          <li key={`${l.studySetId}:${l.step}`} className="rounded-xl border border-line px-3 py-2.5 text-[14px]">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate font-semibold">{l.title}</span>
              <span className="text-[12px] text-muted">
                {l.reviews} {l.reviews === 1 ? "review" : "reviews"} by {l.students} {l.students === 1 ? "student" : "students"}
              </span>
            </div>
            {l.kinds.length > 0 && <p className="mt-1 text-[13px] text-ink-2">Most common issues: {l.kinds.map((k) => `${REVIEW_KIND[k.name] ?? k.name} (${k.n})`).join(", ")}</p>}
            {l.failing.length > 0 && <p className="mt-0.5 text-[13px] text-ink-2">Tests failed most: {l.failing.map((f) => `${f.name} (${f.n})`).join(", ")}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface DebateSummaryData { motions: { motionId: string | null; motion: string; sessions: number; students: number; levels: { criterion: string; level: string; n: number }[] }[] }

const DEBATE_CRITERIA: [string, string][] = [["claims", "Clear claims"], ["evidence", "Evidence"], ["rebuttal", "Answering the other side"], ["reasoning", "Reasoning"]];

/** Debate practice per motion: finished sessions and how many reached each level on each criterion. Never what students wrote. */
function DebateSummary({ spaceId }: { spaceId: string }) {
  const { data } = useApi<DebateSummaryData>(`/api/spaces/${spaceId}/debate/summary`);
  if (!data?.motions.length) return null;
  const n = (m: DebateSummaryData["motions"][number], c: string, l: string) => m.levels.find((x) => x.criterion === c && x.level === l)?.n ?? 0;
  return (
    <Card className="p-5" data-testid="debate-summary">
      <h2 className="text-[16px] font-bold">Debate practice</h2>
      <p className="mb-4 text-[13px] text-muted">Finished practice debates, and how many reached each level. What students wrote isn&apos;t shown here.</p>
      <div className="grid gap-4">
        {data.motions.map((m) => (
          <div key={m.motionId ?? m.motion} className="grid gap-2">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 text-[14px] font-semibold">{m.motion}</span>
              <span className="text-[12px] text-muted">{m.sessions} {m.sessions === 1 ? "debate" : "debates"} by {m.students} {m.students === 1 ? "student" : "students"}</span>
            </div>
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-muted"><th className="font-normal">Criterion</th><th className="font-normal">Starting</th><th className="font-normal">Developing</th><th className="font-normal">Strong</th></tr></thead>
              <tbody>
                {DEBATE_CRITERIA.map(([id, name]) => (
                  <tr key={id} className="border-t border-line"><td className="py-1">{name}</td><td>{n(m, id, "starting")}</td><td>{n(m, id, "developing")}</td><td>{n(m, id, "strong")}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </Card>
  );
}
