"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BookOpen, Plus, Search } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { CourseForm, type Teacher } from "@/components/institution/courses";
import { PageHeader } from "@/components/institution/Shell";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Spinner } from "@/components/ui";

interface CourseRow {
  id: string; name: string; courseCode: string | null; department: string | null; programme: string | null; level: string | null;
  status: "active" | "archived"; students: number; published: number; drafts: number; teachers: string[]; active7: number;
}

export default function CoursesPage() {
  const { data, error, mutate } = useApi<{ courses: CourseRow[]; canCreate: boolean; teachers: Teacher[]; department?: string | null }>("/api/institution/courses");
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.courses ?? []).filter((c) => (showArchived || c.status === "active")
      && (!t || [c.name, c.courseCode, c.department, c.programme, ...c.teachers].some((v) => (v ?? "").toLowerCase().includes(t))));
  }, [data, q, showArchived]);
  const archived = (data?.courses ?? []).filter((c) => c.status === "archived").length;

  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <Spinner />;
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Courses"
        description={data.department
          ? `Courses in ${data.department}, their teachers and students, and how much of their material is published. New courses go in ${data.department}.`
          : "Courses, their teachers and students, and how much of their material is published."}
        actions={data.canCreate && <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New course</Button>}
      />
      {data.courses.length === 0 ? (
        <Card className="p-6">
          <EmptyState icon={<BookOpen className="size-6" />} title={data.canCreate ? "No courses yet" : "You aren't assigned to a course yet"}
            action={data.canCreate && <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>Create the first course</Button>}>
            {data.canCreate ? "Create a course, assign its teachers, then upload and publish material for its students."
              : "When a course administrator adds you to a course, it shows here."}
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
            <div className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by course, code, department or teacher" className="pl-9" aria-label="Search courses" />
            </div>
            {archived > 0 && (
              <label className="flex items-center gap-2 text-[13px] text-muted">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="size-4 accent-ink" />
                Show archived ({archived})
              </label>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[14px]">
              <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Course</th>
                  <th className="px-4 py-2.5 font-semibold">Department</th>
                  <th className="px-4 py-2.5 font-semibold">Teachers</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Students</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Active this week</th>
                  <th className="px-4 py-2.5 font-semibold">Material</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-cream/40">
                    <td className="px-4 py-3">
                      <Link href={`/institution/courses/${c.id}`} className="font-semibold hover:underline">{c.name}</Link>
                      <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                        {c.courseCode && <span className="font-mono">{c.courseCode}</span>}
                        {c.level && <span>{c.level}</span>}
                        {c.status === "archived" && <Badge tone="amber">Archived</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted">{[c.department, c.programme].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="px-4 py-3">{c.teachers.length ? c.teachers.join(", ") : <span className="text-amber-700">No teacher yet</span>}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{c.students}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{c.active7}</td>
                    <td className="px-4 py-3 text-[13px]">
                      {c.published} published{c.drafts > 0 && <span className="text-muted"> · {c.drafts} draft{c.drafts === 1 ? "" : "s"}</span>}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">No courses match.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <CourseForm open={creating} onClose={() => setCreating(false)} teachers={data.teachers} onSaved={() => mutate()} />
    </div>
  );
}

