"use client";
import Link from "next/link";
import { Download } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { fmtDate, pct, useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { Meter, Stat, WeeklyBars } from "@/components/institution/charts";
import { Badge, Button, Card, ErrorNote, Spinner } from "@/components/ui";
import { TimeSavedCard } from "@/components/institution/TimeSaved";

interface Reports {
  scope: "institution" | "department" | "my_courses";
  department?: string | null;
  courses: { id: string; name: string; courseCode: string | null; department: string | null; status: string; students: number; published: number; completion: number | null; completed: number; active7: number; inactive14: number; avgScore: number | null; examsTaken: number }[];
  weekly: { week: string; joined: number; byCode: number; byInvitation: number }[];
  codes: { id: string; label: string; code: string; courseName: string | null; joined: number; joined30: number; active14: number; revokedAt: string | null; expiresAt: string | null; createdAt: string }[];
  status: { active: number; suspended: number; deactivated: number };
}

export default function ReportsPage() {
  const { data: ov } = useOverview();
  const { data, error } = useApi<Reports>("/api/institution/reports");
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data || !ov) return <Spinner />;
  const joined12 = data.weekly.reduce((a, w) => a + w.joined, 0);
  const active = data.courses.filter((c) => c.status === "active");
  const weighted = (k: "completion") => {
    const rows = active.filter((c) => c[k] != null && c.students);
    const n = rows.reduce((a, c) => a + c.students, 0);
    return n ? rows.reduce((a, c) => a + Number(c[k]) * c.students, 0) / n : null;
  };
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Reports"
        description={data.scope === "institution" ? "How students join, and how every course is going." : data.scope === "department" ? `How students join, and how each course in ${data.department ?? "your department"} is going.` : "How students in your courses are doing."}
        actions={
          <>
            <a href="/api/institution/reports?format=csv"><Button variant="outline" icon={<Download className="size-4" />}>Courses CSV</Button></a>
            {ov.permissions.export && <a href="/api/institution/export"><Button variant="outline" icon={<Download className="size-4" />}>Students CSV</Button></a>}
          </>
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat label="Students with access" value={data.status.active} note={data.status.suspended + data.status.deactivated ? `${data.status.suspended} suspended · ${data.status.deactivated} closed` : "None suspended or closed"} />
        <Stat label="Joined in the last 12 weeks" value={joined12} note={`${data.weekly.reduce((a, w) => a + w.byCode, 0)} with a code · ${data.weekly.reduce((a, w) => a + w.byInvitation, 0)} by invitation`} />
        <Stat label="Average completion" value={pct(weighted("completion"))} note="Share of published material students have opened" />
        <Stat label="Not active for 14+ days" value={active.reduce((a, c) => a + c.inactive14, 0)} note="Course enrolments, across active courses" tone={active.some((c) => c.inactive14) ? "warn" : "good"} />
      </div>
      <TimeSavedCard />
      <Card className="mb-6 p-5">
        <WeeklyBars title="New students per week" rows={data.weekly} series={[{ key: "byCode", label: "With a code", className: "bg-moss" }, { key: "byInvitation", label: "By invitation", className: "bg-lime" }]} />
      </Card>
      <Card className="mb-6 overflow-hidden">
        <h2 className="border-b border-line px-5 py-3 text-[15px] font-bold">Courses</h2>
        {data.courses.length === 0 ? <p className="p-5 text-[14px] text-muted">No courses yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[14px]">
              <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-5 py-2.5 font-semibold">Course</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Students</th>
                  <th className="px-5 py-2.5 font-semibold">Completion</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Opened everything</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Active this week</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Inactive 14+ days</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Exam average</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.courses.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3">
                      <Link href={`/institution/courses/${c.id}`} className="font-semibold hover:underline">{c.name}</Link>
                      <div className="text-[12px] text-muted">{[c.courseCode, c.department].filter(Boolean).join(" · ")} {c.status === "archived" && <Badge tone="amber">Archived</Badge>}</div>
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.students}</td>
                    <td className="w-48 px-5 py-3">
                      {c.published === 0 ? <span className="text-[13px] text-muted">Nothing published</span> : (
                        <div className="flex items-center gap-2"><Meter className="flex-1" value={Math.round(Number(c.completion ?? 0) * 100)} max={100} /><span className="w-10 text-right text-[13px] tabular-nums">{pct(c.completion)}</span></div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.completed}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.active7}</td>
                    <td className={`px-5 py-3 text-right tabular-nums ${c.inactive14 ? "text-[#9a5a1d]" : ""}`}>{c.inactive14}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{pct(c.avgScore)}<span className="text-[12px] text-muted">{c.examsTaken ? ` (${c.examsTaken})` : ""}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data.codes.length > 0 && (
        <Card className="overflow-hidden">
          <h2 className="border-b border-line px-5 py-3 text-[15px] font-bold">Enrollment codes</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
                <tr><th className="px-5 py-2.5 font-semibold">Code</th><th className="px-5 py-2.5 text-right font-semibold">Students joined</th><th className="px-5 py-2.5 text-right font-semibold">Last 30 days</th><th className="px-5 py-2.5 text-right font-semibold">Still active</th><th className="px-5 py-2.5 font-semibold">State</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.codes.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3"><div className="font-semibold">{c.label}</div><div className="font-mono text-[12px] text-muted">{c.code}{c.courseName ? ` · ${c.courseName}` : ""}</div></td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.joined}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.joined30}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.active14}</td>
                    <td className="px-5 py-3">{c.revokedAt ? <Badge tone="coral">Revoked</Badge> : c.expiresAt && new Date(c.expiresAt) < new Date() ? <Badge tone="amber">Expired {fmtDate(c.expiresAt)}</Badge> : <Badge tone="mint">Open</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-5 py-3 text-[12px] text-muted">&quot;Still active&quot; counts students who joined with the code and used Algojua in the last 14 days.</p>
        </Card>
      )}
    </div>
  );
}
