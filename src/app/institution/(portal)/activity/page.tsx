"use client";
import { useState } from "react";
import { useApi } from "@/lib/client/api";
import { fmtDate } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { Button, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";
import { actorText, studentViewText } from "@/lib/privacy/view-text";

interface Entry {
  id: number; action: string; detail: Record<string, unknown>; createdAt: string; actor: string | null; actorEmail: string | null;
  /** The student or course a line is about, when the log names one (shown to admins who can read the log). */
  studentName?: string | null; spaceName?: string | null;
}

const TEXT: Record<string, string> = {
  "attempt.mark": "Marked a student's written answers",
  "report.export_courses": "Exported the course report",
  "institution.create": "Created the institution", "institution.update": "Updated the institution's details", "invitation.create": "Sent an invitation",
  "invitation.accept": "Accepted an invitation", "invitation.cancel": "Cancelled an invitation", "code.create": "Created an enrollment code",
  "code.revoke": "Switched off an enrollment code", "code.redeem": "Joined with an enrollment code", "code.rotate": "Renewed a course code",
  "member.suspended": "Suspended an account", "member.active": "Re-activated an account", "member.deactivated": "Closed an account",
  "member.role": "Changed a role", "ai_provider.save": "Updated the AI model settings", "ai_provider.delete": "Removed the AI model",
  "guardian_consent.record": "Recorded a guardian's consent", "document.add": "Added material", "report.export": "Exported the student list",
  "student.view": "Viewed students' work",
};

function entryText(e: Entry): string {
  if (e.action === "student.view") return studentViewText(e.detail, e);
  const base = (TEXT[e.action] ?? e.action).toLowerCase();
  return (e.action === "guardian_consent.record" || e.action === "attempt.mark") && e.studentName ? `${base} for ${e.studentName}` : base;
}

function Page({ before, last }: { before: number | null; last: (id: number | null) => void }) {
  const { data, error } = useApi<{ entries: Entry[] }>(`/api/institution/audit${before ? `?before=${before}` : ""}`, {
    onSuccess: (d) => last(d.entries.length === 100 ? d.entries[99].id : null),
  });
  if (error) return <div className="p-4"><ErrorNote>{error.message}</ErrorNote></div>;
  if (!data) return <div className="p-6"><Spinner /></div>;
  if (!data.entries.length && !before) return <div className="p-6"><EmptyState title="Nothing recorded yet">Changes to people, codes and settings, and staff looking at student records, appear here.</EmptyState></div>;
  return (
    <>
      {data.entries.map((e) => (
        <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-[14px]">
          <span><strong>{actorText(e.actor, e.detail)}</strong> <span className="text-ink-3">{entryText(e)}</span>
            {typeof e.detail.role === "string" && <span className="text-muted"> ({String(e.detail.role)})</span>}
            {typeof e.detail.to === "string" && <span className="text-muted"> to {String(e.detail.to)}</span>}
          </span>
          <span className="text-[12px] text-muted">{fmtDate(e.createdAt, true)}</span>
        </li>
      ))}
    </>
  );
}

export default function ActivityPage() {
  const [pages, setPages] = useState<(number | null)[]>([null]);
  const [next, setNext] = useState<number | null>(null);
  return (
    <div className="animate-fade-in">
      <PageHeader title="Activity log" description="Who changed what at your institution, and which staff looked at student records. A look is listed once every 30 minutes." />
      <Card className="overflow-hidden">
        <ul className="divide-y divide-line">{pages.map((b) => <Page key={String(b)} before={b} last={setNext} />)}</ul>
        {next && <div className="border-t border-line p-3 text-center"><Button variant="ghost" onClick={() => { setPages((p) => [...p, next]); setNext(null); }}>Show older</Button></div>}
      </Card>
    </div>
  );
}
