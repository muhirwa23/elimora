"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PenLine, Plus } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { Badge, Button } from "@/components/ui";
import { TASK_KIND_LABEL, type Stage, type TaskKind } from "@/lib/writing/text";
import { TaskModal } from "./TaskModal";
import { dueLabel, STAGE_LABEL } from "./types";

interface Row {
  id: string;
  title: string;
  kind: TaskKind;
  dueAt: string | null;
  closed: boolean;
  published?: boolean;
  inProgress?: number;
  submitted?: number;
  toMark?: number;
  students?: number;
  stage?: Stage | null;
  submittedAt?: string | null;
  markedAt?: string | null;
  late?: boolean;
}

function studentStatus(r: Row) {
  if (r.markedAt) return <Badge tone="mint">Marked</Badge>;
  if (r.submittedAt) return <Badge tone="mint">{r.late ? "Handed in late" : "Handed in"}</Badge>;
  if (r.closed) return <Badge tone="coral">Closed</Badge>;
  if (r.stage) return <Badge tone="amber">{STAGE_LABEL[r.stage]}</Badge>;
  return <Badge tone="sage">Not started</Badge>;
}

/** The course page's writing tasks. Shown in class courses only. */
export function WritingSection({ spaceId, manage, docs, Section }: {
  spaceId: string;
  manage: boolean;
  docs: { id: string; title: string }[];
  Section: (p: { id?: string; title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode }) => React.ReactElement;
}) {
  const router = useRouter();
  const { data, mutate } = useApi<{ tasks: Row[] }>(`/api/spaces/${spaceId}/writing`);
  const [open, setOpen] = useState(false);
  const tasks = data?.tasks ?? [];
  if (!manage && data && tasks.length === 0) return null;
  return (
    <Section
      id="writing"
      title="Writing"
      hint={manage ? "Essays and reports students plan and write here, with a coach that asks questions and never writes for them." : "Writing tasks from your lecturer. Your work saves as you type."}
      action={manage && <Button size="sm" variant="outline" onClick={() => setOpen(true)} icon={<Plus className="size-4" />}>New writing task</Button>}
    >
      {tasks.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-cream/60 px-4 py-5 text-[14px] text-muted">
          {data ? "No writing tasks yet. Set one and students can plan, draft and get feedback here." : "Loading…"}
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
          {tasks.map((t) => (
            <li key={t.id}>
              <Link href={`/app/writing/${t.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-cream">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sage text-moss"><PenLine className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold">{t.title}</div>
                  <div className="text-[12px] text-muted">
                    {TASK_KIND_LABEL[t.kind]}
                    {t.dueAt ? ` · ${dueLabel(t.dueAt)}` : ""}
                    {manage && t.published ? ` · ${t.submitted ?? 0} of ${t.students ?? 0} handed in` : ""}
                    {manage && (t.toMark ?? 0) > 0 ? ` · ${t.toMark} to mark` : ""}
                  </div>
                </div>
                {manage ? (t.closed ? <Badge tone="coral">Closed</Badge> : t.published ? <Badge tone="mint">Given out</Badge> : <Badge tone="sage">Draft</Badge>) : studentStatus(t)}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {manage && open && (
        <TaskModal open={open} onClose={() => setOpen(false)} spaceId={spaceId} docs={docs}
          onSaved={(id) => { setOpen(false); void mutate(); router.push(`/app/writing/${id}`); }} />
      )}
    </Section>
  );
}
