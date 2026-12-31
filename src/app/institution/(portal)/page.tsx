"use client";
import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, ArrowRight, KeyRound, UserPlus } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { ago, fmtDate, pct, ROLE_LABELS, SOURCE_LABELS, useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { Meter, Stat, WeeklyBars } from "@/components/institution/charts";
import { Button, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";

interface Dashboard {
  scope: "institution" | "department" | "my_courses";
  /** A head of department's department. */
  department?: string | null;
  students: { total: number; active: number; suspended: number; deactivated: number; active7: number; active30: number; inactive14: number; consentPending: number };
  staff: { total: number; byRole: Record<string, number> } | null;
  courses: { total: number };
  weekly: { week: string; joins: number; activeLearners: number }[];
  performance: { avgScore: number | null; attempts: number; avgMastery: number | null; viaCodes30: number };
  courseRows: { id: string; name: string; subject: string | null; level: string | null; students: number; documents: number; active7: number; avgScore: number | null }[];
  recentStudents: { userId: string; name: string; email: string; joinedAt: string; accessSource: string; code: string | null; codeLabel: string | null }[];
  needAttention: { userId: string; name: string; email: string; lastActive: string | null }[];
  recentActivity: { action: string; createdAt: string; actor: string | null; detail: Record<string, unknown> }[] | null;
  seats: { seats: number; used: number; available: number; licence: { plan: string; endsOn: string; status: string } | null } | null;
}

const ACTION_TEXT: Record<string, string> = {
  "institution.create": "created the institution", "invitation.create": "sent an invitation", "invitation.accept": "accepted an invitation",
  "invitation.cancel": "cancelled an invitation", "code.create": "created an enrollment code", "code.revoke": "switched off a code",
  "code.redeem": "joined with a code", "code.rotate": "renewed a course code", "member.suspended": "suspended an account",
  "member.active": "re-activated an account", "member.deactivated": "deactivated an account", "member.role": "changed a role",
  "ai_provider.save": "updated the AI model", "ai_provider.delete": "removed the AI model", "guardian_consent.record": "recorded guardian consent",
  "document.add": "added material", "report.export": "exported the student list", "institution.update": "updated the institution",
  "student.view": "viewed students' work",
};

export default function InstitutionDashboard() {
  const { data: ov } = useOverview();
  const { data, error } = useApi<Dashboard>("/api/institution/dashboard");
  const [now] = useState(() => Date.now());
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data || !ov) return <div className="grid min-h-[40vh] place-items-center"><Spinner /></div>;
  const s = data.students;
  const mine = data.scope === "my_courses";
  const seatsLow = data.seats && data.seats.seats > 0 && data.seats.available / data.seats.seats < 0.1;
  const licenceEnds = data.seats?.licence ? Math.ceil((new Date(data.seats.licence.endsOn).getTime() - now) / 864e5) : null;

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader
        title={mine ? "My courses" : data.scope === "department" ? `${data.department ?? "Department"} dashboard` : "Dashboard"}
        description={mine ? "Students in the courses you teach." : data.scope === "department" ? `How students in ${data.department ?? "your department"} courses are learning this week.` : `How ${ov.institution.name} is learning this week.`}
        actions={
          <>
            {ov.permissions.manageStudents && <Link href="/institution/students?invite=1"><Button variant="outline" icon={<UserPlus className="size-4" />}>Invite students</Button></Link>}
            {ov.permissions.codes && <Link href="/institution/codes?new=1"><Button icon={<KeyRound className="size-4" />}>New enrollment code</Button></Link>}
          </>
        }
      />

      {data.scope === "institution" && s.active === 0 && ov.permissions.codes && (
        <section className="rounded-2xl border border-moss/25 bg-sage/40 p-5" data-testid="first-steps" aria-labelledby="first-steps-title">
          <h2 id="first-steps-title" className="text-[16px] font-bold">Get {ov.institution.name} started</h2>
          <ol className="mt-3 grid gap-2 text-[14px] text-ink-2 sm:grid-cols-3">
            <li><Link href="/institution/staff" className="flex min-h-11 items-start gap-2 rounded-xl bg-paper px-3 py-2.5 hover:bg-cream"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-lime">1</span>Invite your staff</Link></li>
            <li><Link href="/institution/courses" className="flex min-h-11 items-start gap-2 rounded-xl bg-paper px-3 py-2.5 hover:bg-cream"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-lime">2</span>Create your first course</Link></li>
            <li><Link href="/institution/codes?new=1" className="flex min-h-11 items-start gap-2 rounded-xl bg-paper px-3 py-2.5 hover:bg-cream"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-lime">3</span>Make an enrollment code for students</Link></li>
          </ol>
        </section>
      )}

      {(seatsLow || (licenceEnds !== null && licenceEnds <= 14) || s.consentPending > 0) && (
        <div className="space-y-2">
          {seatsLow && <Alert>Only {data.seats!.available} of {data.seats!.seats} student places are left on your licence. New students can&apos;t join once they run out.</Alert>}
          {licenceEnds !== null && licenceEnds <= 14 && <Alert>{licenceEnds < 0 ? "Your licence has ended, so new students can't join." : `Your licence ends in ${licenceEnds} days (${fmtDate(data.seats!.licence!.endsOn)}).`}</Alert>}
          {s.consentPending > 0 && <Alert>{s.consentPending} {s.consentPending === 1 ? "student under 16 is" : "students under 16 are"} waiting for a recorded guardian consent before the AI tutor opens. <Link className="font-semibold underline" href="/institution/students?filter=consent">Review</Link></Alert>}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Enrolled students" value={s.active} note={`${s.suspended} suspended · ${s.deactivated} closed`} href={ov.permissions.reports ? "/institution/students" : undefined} />
        <Stat label="Active this week" value={s.active7} note={s.active ? `${Math.round((s.active7 / s.active) * 100)}% of enrolled · ${s.active30} this month` : "No students yet"} tone={s.active && s.active7 / s.active >= 0.5 ? "good" : undefined} />
        <Stat label="Inactive 14+ days" value={s.inactive14} note={s.inactive14 ? "Worth a nudge from their teacher" : s.active ? "Everyone has been active" : "No students yet"} tone={s.inactive14 ? "warn" : s.active ? "good" : undefined} />
        {data.seats ? (
          <div className="rounded-[var(--radius-card)] border border-line bg-paper p-4 shadow-[var(--shadow-soft)]">
            <div className="text-[13px] font-semibold text-muted">Licence places used</div>
            <div className="mt-1 font-display text-[30px] font-extrabold leading-none">{data.seats.used}<span className="text-[18px] text-muted"> / {data.seats.seats}</span></div>
            <Meter className="mt-3" value={data.seats.used} max={data.seats.seats} />
            <div className="mt-2 text-[12px] text-muted">{data.seats.licence ? `${data.seats.licence.plan} licence until ${fmtDate(data.seats.licence.endsOn)}` : "No licence"}</div>
          </div>
        ) : (
          <Stat label="Courses" value={data.courses.total} />
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card className="p-5">
          <WeeklyBars title="Last 8 weeks" rows={data.weekly} series={[{ key: "activeLearners", label: "Active learners", className: "bg-moss" }, { key: "joins", label: "New students", className: "bg-lime-2" }]} />
        </Card>
        <Card className="p-5">
          <h2 className="text-[15px] font-bold">Learning results, last 30 days</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3">
            <Metric label="Average quiz and exam score" value={pct(data.performance.avgScore)} />
            <Metric label="Quizzes and exams taken" value={data.performance.attempts} />
            <Metric label="Average mastery" value={pct(data.performance.avgMastery)} />
            <Metric label="Joined with a code" value={data.performance.viaCodes30} />
          </dl>
          {data.staff && (
            <div className="mt-4 border-t border-line pt-3 text-[13px] text-ink-3">
              <span className="font-semibold">{data.staff.total} staff:</span>{" "}
              {Object.entries(data.staff.byRole).map(([r, n]) => `${n} ${ROLE_LABELS[r]?.toLowerCase() ?? r}`).join(", ")}
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-5 pt-5"><h2 className="text-[15px] font-bold">Courses</h2><span className="text-[12px] text-muted">{data.courses.total} in total</span></div>
          {data.courseRows.length === 0 ? (
            <div className="p-5"><EmptyState title="No courses yet">Courses you create appear here with their students and activity.</EmptyState></div>
          ) : (
            <table className="mt-3 w-full text-left text-[14px]">
              <thead className="bg-cream/70 text-[12px] text-muted"><tr><th className="px-5 py-2 font-semibold">Course</th><th className="px-2 py-2 text-right font-semibold">Students</th><th className="px-2 py-2 text-right font-semibold">Active 7d</th><th className="px-5 py-2 text-right font-semibold">Avg score</th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.courseRows.map((c) => (
                  <tr key={c.id}>
                    <td className="max-w-0 px-5 py-2.5"><Link href={`/institution/courses/${c.id}`} className="block truncate font-semibold hover:underline">{c.name}</Link><span className="text-[12px] text-muted">{c.documents} files</span></td>
                    <td className="px-2 text-right">{c.students}</td>
                    <td className="px-2 text-right">{c.active7}</td>
                    <td className="px-5 text-right">{pct(c.avgScore)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card className="p-5">
          <h2 className="text-[15px] font-bold">Not active for 14 days</h2>
          {data.needAttention.length === 0 ? (
            s.active ? (
              <p className="mt-3 rounded-xl bg-mint/30 px-3 py-3 text-[14px]">Every enrolled student has done some work in the last two weeks.</p>
            ) : (
              <p className="mt-3 rounded-xl bg-cream px-3 py-3 text-[14px] text-ink-3">No students yet. Students who haven&apos;t worked for two weeks show here.</p>
            )
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {data.needAttention.map((p) => (
                <li key={p.userId} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/institution/students/${p.userId}`} className="min-w-0"><span className="block truncate text-[14px] font-semibold hover:underline">{p.name}</span><span className="block truncate text-[12px] text-muted">{p.email}</span></Link>
                  <span className="shrink-0 text-[12px] text-[#9a5a1d]">{p.lastActive ? `Last active ${ago(p.lastActive)}` : "Never active"}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center justify-between"><h2 className="text-[15px] font-bold">Recently joined</h2>{ov.permissions.reports && <Link href="/institution/students?sort=joined" className="inline-flex items-center gap-1 text-[13px] font-semibold text-moss">All students <ArrowRight className="size-3.5" /></Link>}</div>
          {data.recentStudents.length === 0 ? (
            <p className="mt-3 text-[14px] text-muted">No students yet. Create an enrollment code or invite students to get started.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {data.recentStudents.map((p) => (
                <li key={p.userId} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/institution/students/${p.userId}`} className="min-w-0"><span className="block truncate text-[14px] font-semibold hover:underline">{p.name}</span><span className="block truncate text-[12px] text-muted">{SOURCE_LABELS[p.accessSource] ?? p.accessSource}{p.codeLabel ? ` · ${p.codeLabel}` : ""}</span></Link>
                  <span className="shrink-0 text-[12px] text-muted">{fmtDate(p.joinedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {data.recentActivity && (
          <Card className="p-5">
            <div className="flex items-center justify-between"><h2 className="text-[15px] font-bold">Recent activity</h2><Link href="/institution/activity" className="inline-flex items-center gap-1 text-[13px] font-semibold text-moss">Activity log <ArrowRight className="size-3.5" /></Link></div>
            <ul className="mt-2 divide-y divide-line">
              {data.recentActivity.map((a, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2.5 text-[14px]">
                  <span className="min-w-0 truncate"><strong>{a.actor ?? "Someone"}</strong> {ACTION_TEXT[a.action] ?? a.action}</span>
                  <span className="shrink-0 text-[12px] text-muted">{fmtDate(a.createdAt, true)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-cream/80 px-3 py-2.5">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="mt-0.5 font-display text-[22px] font-extrabold">{value}</dd>
    </div>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-2.5 text-[14px] text-[#7a4a1d]" role="status">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
