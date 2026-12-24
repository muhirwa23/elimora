"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { ago, fmtDate, pct, SOURCE_LABELS, useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { MemberActions, StatusBadge, type MemberRow } from "@/components/institution/members";
import { WeeklyBars } from "@/components/institution/charts";
import { Badge, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";

interface Profile {
  profile: {
    userId: string; name: string; email: string; birthYear: number | null; needsGuardianConsent: boolean; guardianConsentAt: string | null;
    membershipId: string; status: MemberRow["status"]; accessSource: string; joinedAt: string; code: string | null; codeLabel: string | null;
    lastActive: string | null; activeDays30: number;
  };
  courses: { id: string; name: string; joinedAt: string; mastery: number | null; avgScore: number | null; attempts: number; questions: number }[];
  weeks: { week: string; events: number }[];
}

export default function StudentProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { data: ov } = useOverview();
  const { data, error, mutate } = useApi<Profile>(`/api/institution/students/${userId}`);
  if (error) return <div className="space-y-3"><BackLink /><ErrorNote>{error.message}</ErrorNote></div>;
  if (!data || !ov) return <Spinner />;
  const p = data.profile;
  const weeks = fillWeeks(data.weeks);
  const row: MemberRow = { ...p, id: p.membershipId, role: "student", joinedWithCode: p.code } as MemberRow;
  return (
    <div className="animate-fade-in space-y-5">
      <BackLink />
      <PageHeader
        title={p.name}
        description={p.email}
        actions={ov.permissions.manageStudents ? <MemberActions m={row} onChange={() => void mutate()} /> : undefined}
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Status"><StatusBadge status={p.status} /></Fact>
        <Fact label="Joined">{fmtDate(p.joinedAt)}<span className="block text-[12px] text-muted">{SOURCE_LABELS[p.accessSource] ?? p.accessSource}{p.codeLabel ? ` · ${p.codeLabel} (${p.code})` : ""}</span></Fact>
        <Fact label="Last active">{ago(p.lastActive)}<span className="block text-[12px] text-muted">{p.activeDays30} active days in the last 30</span></Fact>
        <Fact label="Guardian consent">
          {p.needsGuardianConsent ? (p.guardianConsentAt ? <>Recorded {fmtDate(p.guardianConsentAt)}</> : <Badge tone="amber">Needed</Badge>) : <span className="text-muted">Not needed (16 or older)</span>}
        </Fact>
      </div>
      <Card className="p-5">
        <WeeklyBars title="Learning actions per week" rows={weeks} series={[{ key: "events", label: "Actions", className: "bg-moss" }]} />
      </Card>
      <Card className="overflow-hidden">
        <h2 className="px-5 pt-5 text-[15px] font-bold">Courses</h2>
        {data.courses.length === 0 ? (
          <div className="p-5"><EmptyState title="Not enrolled in a course yet">Students join a course with its code, or when you enrol them.</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="mt-3 w-full min-w-[560px] text-left text-[14px]">
              <thead className="bg-cream/70 text-[12px] text-muted"><tr><th className="px-5 py-2 font-semibold">Course</th><th className="px-3 py-2 text-right font-semibold">Mastery</th><th className="px-3 py-2 text-right font-semibold">Avg score</th><th className="px-3 py-2 text-right font-semibold">Quizzes and exams</th><th className="px-5 py-2 text-right font-semibold">Questions asked</th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.courses.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-2.5 font-semibold">{c.name}<span className="block text-[12px] font-normal text-muted">Since {fmtDate(c.joinedAt)}</span></td>
                    <td className="px-3 text-right">{pct(c.mastery)}</td>
                    <td className="px-3 text-right">{pct(c.avgScore)}</td>
                    <td className="px-3 text-right">{c.attempts}</td>
                    <td className="px-5 text-right">{c.questions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function fillWeeks(rows: { week: string; events: number }[]) {
  const out: { week: string; events: number }[] = [];
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  for (let i = 7; i >= 0; i--) {
    const w = new Date(d.getTime() - i * 7 * 864e5).toISOString().slice(0, 10);
    out.push({ week: w, events: rows.find((r) => r.week === w)?.events ?? 0 });
  }
  return out;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="rounded-[var(--radius-card)] border border-line bg-paper p-4 shadow-[var(--shadow-soft)]"><div className="text-[12px] font-semibold text-muted">{label}</div><div className="mt-1 text-[15px] font-semibold">{children}</div></div>;
}

function BackLink() {
  return <Link href="/institution/students" className="inline-flex items-center gap-1 text-[13px] font-semibold text-moss"><ArrowLeft className="size-4" /> All students</Link>;
}
