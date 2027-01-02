"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MessagesSquare, Plus, Trash2 } from "lucide-react";
import { api, ApiError, useApi } from "@/lib/client/api";
import { Badge, Button, ErrorNote, Textarea } from "@/components/ui";
import { MOTION_MAX_CHARS, type Side } from "@/lib/debate/text";
import { SIDE_LABEL } from "./types";

interface Motion { id: string; text: string; warning?: string | null; sourceDocumentIds?: string[] }
interface Mine { id: string; motionText: string; side: Side; status: string; createdAt: string }
interface Data { motions: Motion[]; allowStudentMotions: boolean; manage: boolean; sessions: Mine[]; left: number }

/** The course page's debate practice: lecturers set motions; students pick one and a side, or write their own if allowed. */
export function DebateSection({ spaceId, docs, Section }: {
  spaceId: string;
  docs: { id: string; title: string }[];
  Section: (p: { id?: string; title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode }) => React.ReactElement;
}) {
  const router = useRouter();
  const { data, mutate } = useApi<Data>(`/api/spaces/${spaceId}/debate/motions`);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [rounds, setRounds] = useState<3 | 5>(3);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [safety, setSafety] = useState<string | null>(null);
  if (!data) return null;
  const manage = data.manage;
  if (!manage && data.motions.length === 0 && !data.allowStudentMotions && data.sessions.length === 0) return null;

  const addMotion = async () => {
    setBusy("add");
    setError(null);
    try {
      await api(`/api/spaces/${spaceId}/debate/motions`, { body: { text, sourceDocumentIds: files } });
      setText("");
      setFiles([]);
      await mutate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the motion.");
    } finally {
      setBusy(null);
    }
  };
  const start = async (body: { motionId?: string; motionText?: string; side: Side }) => {
    setBusy(`${body.motionId ?? "own"}:${body.side}`);
    setError(null);
    setSafety(null);
    try {
      const r = await api<{ session?: { id: string }; safetyReply?: string }>(`/api/spaces/${spaceId}/debate`, { body: { ...body, rounds } });
      if (r.safetyReply) setSafety(r.safetyReply);
      else if (r.session) router.push(`/app/debate/${r.session.id}`);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Couldn't start the debate.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      id="debate"
      title="Debate practice"
      hint={manage ? "Students argue a motion against an AI opponent that uses this course's files, then get feedback. Practice only, no marks." : "Argue a motion against an AI opponent that uses your course files, then get feedback. Practice only, no marks."}
    >
      <div className="grid gap-3" data-testid="debate-section">
        {error && <ErrorNote>{error}</ErrorNote>}
        {safety && <p className="whitespace-pre-wrap rounded-lg border border-amber bg-amber/10 px-3 py-2 text-[13.5px]">{safety}</p>}
        {data.motions.length > 0 && (
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
            {data.motions.map((m) => (
              <li key={m.id} className="grid gap-2 px-4 py-3">
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sage text-moss"><MessagesSquare className="size-4" /></span>
                  <p className="min-w-0 flex-1 text-[14px] font-semibold">{m.text}</p>
                  {manage && (
                    <button type="button" aria-label={`Remove the motion: ${m.text}`} className="grid size-11 place-items-center rounded-lg text-muted hover:bg-cream hover:text-coral"
                      onClick={async () => {
                        setError(null);
                        try { await api(`/api/spaces/${spaceId}/debate/motions?id=${m.id}`, { method: "DELETE" }); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't remove the motion."); }
                        await mutate();
                      }}>
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
                {manage && m.warning && <p className="rounded-lg bg-coral/10 px-3 py-2 text-[13px]" data-testid="motion-warning">{m.warning}</p>}
                {!manage && (
                  <div className="flex flex-wrap gap-2 pl-12">
                    {(["for", "against"] as const).map((side) => (
                      <Button key={side} size="sm" variant="outline" className="min-h-11" loading={busy === `${m.id}:${side}`} disabled={!!busy || data.left === 0} onClick={() => void start({ motionId: m.id, side })}>
                        Argue {side}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {manage ? (
          <div className="grid gap-2 rounded-[var(--radius-card)] border border-line bg-paper p-4">
            <label className="text-[13px] font-semibold" htmlFor="new-motion">New motion</label>
            <Textarea id="new-motion" rows={2} maxLength={MOTION_MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)}
              placeholder="This house believes mobile money has done more for Rwanda's economy than banks" />
            {docs.length > 0 && (
              <fieldset className="grid gap-1">
                <legend className="text-[12px] text-muted">Files the opponent may draw on (none ticked: all the course files)</legend>
                {docs.map((d) => (
                  <label key={d.id} className="flex min-h-11 items-center gap-2 text-[13px]">
                    <input type="checkbox" checked={files.includes(d.id)} onChange={(e) => setFiles((f) => (e.target.checked ? [...f, d.id] : f.filter((x) => x !== d.id)))} />
                    {d.title}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" className="min-h-11" icon={<Plus className="size-4" />} loading={busy === "add"} disabled={text.trim().length < 8 || !!busy} onClick={() => void addMotion()}>Add motion</Button>
              <label className="flex min-h-11 items-center gap-2 text-[13px]">
                <input type="checkbox" checked={data.allowStudentMotions}
                  onChange={async (e) => {
                    setError(null);
                    try { await api(`/api/spaces/${spaceId}/debate/motions`, { method: "PUT", body: { allowStudentMotions: e.target.checked } }); } catch (err) { setError(err instanceof Error ? err.message : "Couldn't change this."); }
                    await mutate();
                  }} />
                Let students write their own motions (each one is checked first)
              </label>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted">
              <label className="flex items-center gap-2">
                Length
                <select className="min-h-11 rounded-lg border border-line bg-paper px-2" value={rounds} onChange={(e) => setRounds(Number(e.target.value) as 3 | 5)} aria-label="Debate length">
                  <option value={3}>Short: 3 rounds</option>
                  <option value={5}>Long: 5 rounds</option>
                </select>
              </label>
              <span data-testid="debates-left">{data.left === 1 ? "1 debate left today" : `${data.left} debates left today`}</span>
            </div>
            {data.allowStudentMotions && (
              <div className="grid gap-2 rounded-[var(--radius-card)] border border-line bg-paper p-4">
                <label className="text-[13px] font-semibold" htmlFor="own-motion">Suggest your own motion</label>
                <Textarea id="own-motion" rows={2} maxLength={MOTION_MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)} placeholder="This house would…" />
                <div className="flex flex-wrap gap-2">
                  {(["for", "against"] as const).map((side) => (
                    <Button key={side} size="sm" variant="outline" className="min-h-11" loading={busy === `own:${side}`} disabled={text.trim().length < 8 || !!busy || data.left === 0} onClick={() => void start({ motionText: text, side })}>
                      Argue {side}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {data.sessions.length > 0 && (
              <div className="grid gap-1">
                <p className="text-[12px] font-semibold text-muted">Your debates</p>
                <ul className="grid gap-1">
                  {data.sessions.map((s) => (
                    <li key={s.id}>
                      <Link href={`/app/debate/${s.id}`} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-[13px] hover:bg-cream">
                        <span className="min-w-0 flex-1 truncate">{s.motionText}</span>
                        <span className="text-muted">{SIDE_LABEL[s.side]}</span>
                        <Badge tone={s.status === "finished" ? "mint" : "amber"}>{s.status === "finished" ? "Feedback ready" : s.status === "open" ? "Carry on" : "Stopped"}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Section>
  );
}
