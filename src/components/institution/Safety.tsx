"use client";
import { useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { CardHead } from "@/components/settings-cards";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Label, Modal, Segmented, Spinner, Textarea } from "@/components/ui";

export const CATEGORY_LABEL: Record<string, string> = {
  self_harm: "Self-harm or suicide",
  abuse_danger: "Being hurt or in danger",
  threat_violence: "Threat to hurt someone",
  sexual: "Sexual content",
  hate_bullying: "Hate or bullying",
  violence: "Violent talk",
  profanity: "Swearing",
  rule_breaking: "Trying to break the tutor's rules",
  personal_info: "Shared personal details",
};
const SOURCE_LABEL: Record<string, string> = { chat: "Tutor chat", voice: "Voice", lesson: "Whiteboard question", answer: "Written answer", writing: "Writing", debate: "Debate", lab: "Lab", image: "Image", other: "Other" };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

interface FlagRow {
  id: string;
  createdAt: string;
  category: string;
  severity: "urgent" | "notice";
  status: "open" | "handled" | "cleared";
  source: string;
  firstViewedAt: string | null;
  studentName: string;
  courseName: string | null;
}
interface FlagDetail extends FlagRow {
  excerpt: string;
  context: { role: string; content: string }[];
  detector: string;
  confidence: number | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  studentId: string;
  studentEmail: string;
  pause: { until: string | null; appealText: string | null; appealAt: string | null } | null;
}

/** The portal's list of flags, newest first with open urgent ones on top, and one flag opened from it. */
export function SafetyFlags({ initialFlag }: { initialFlag: string | null }) {
  const [status, setStatus] = useState<"open" | "handled" | "cleared" | "all">("open");
  const [severity, setSeverity] = useState<"all" | "urgent" | "notice">("all");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(initialFlag);
  const { data, error, mutate } = useApi<{ flags: FlagRow[]; total: number; perPage: number; counts: { openUrgent: number; openNotice: number } }>(
    `/api/institution/safety/flags?status=${status}&severity=${severity}&page=${page}`,
  );
  return (
    <>
      {data && data.counts.openUrgent > 0 && (
        <p className="mb-4 flex items-center gap-2 rounded-xl bg-coral/10 px-4 py-3 text-[14px] font-semibold text-coral" data-testid="open-urgent">
          <ShieldAlert className="size-4 shrink-0" />
          {data.counts.openUrgent === 1 ? "1 urgent flag is waiting for someone to check in." : `${data.counts.openUrgent} urgent flags are waiting for someone to check in.`}
        </p>
      )}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <Segmented
            value={status}
            onChange={(v) => { setStatus(v); setPage(0); }}
            options={[{ value: "open", label: "Open" }, { value: "handled", label: "Handled" }, { value: "cleared", label: "Cleared" }, { value: "all", label: "All" }]}
          />
          <Segmented
            value={severity}
            onChange={(v) => { setSeverity(v); setPage(0); }}
            options={[{ value: "all", label: "Any" }, { value: "urgent", label: "Urgent" }, { value: "notice", label: "Notice" }]}
          />
        </div>
        {error ? (
          <div className="p-4"><ErrorNote>{error.message}</ErrorNote></div>
        ) : !data ? (
          <div className="p-6"><Spinner /></div>
        ) : !data.flags.length ? (
          <div className="p-6">
            <EmptyState icon={<ShieldCheck className="size-5" />} title={status === "open" ? "Nothing needs a look" : "No flags here"}>
              Flagged messages show here as soon as they are sent.
            </EmptyState>
          </div>
        ) : (
          <ul className="divide-y divide-line" data-testid="safety-flags">
            {data.flags.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setOpen(f.id)} className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-cream/50">
                  <Badge tone={f.severity === "urgent" ? "coral" : "amber"}>{f.severity === "urgent" ? "Urgent" : "Notice"}</Badge>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{f.studentName}</span>
                    <span className="block truncate text-[12.5px] text-muted">
                      {CATEGORY_LABEL[f.category] ?? f.category} · {SOURCE_LABEL[f.source] ?? f.source}{f.courseName ? ` · ${f.courseName}` : ""}
                    </span>
                  </span>
                  <span className="text-[12.5px] text-muted">{when(f.createdAt)}</span>
                  {f.status !== "open" ? <Badge>{f.status === "handled" ? "Handled" : "Cleared"}</Badge> : !f.firstViewedAt && <Badge tone="ink">Not opened</Badge>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {data && data.total > data.perPage && (
          <div className="flex items-center gap-2 border-t border-line px-4 py-2 text-[12.5px] text-muted">
            <span>Page {page + 1} of {Math.ceil(data.total / data.perPage)}</span>
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Newer</Button>
            <Button size="sm" variant="outline" disabled={(page + 1) * data.perPage >= data.total} onClick={() => setPage((p) => p + 1)}>Older</Button>
          </div>
        )}
      </Card>
      {open && <FlagModal id={open} onClose={() => setOpen(null)} onChange={() => void mutate()} />}
    </>
  );
}

function FlagModal({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  const { data, error, mutate } = useApi<{ flag: FlagDetail; otherFlags: number }>(`/api/institution/safety/flags/${id}`);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      await mutate();
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  }
  const f = data?.flag;
  return (
    <Modal open onClose={onClose} title={f ? `${f.severity === "urgent" ? "Urgent" : "Notice"}: ${CATEGORY_LABEL[f.category] ?? f.category}` : "Flag"} wide>
      {error ? <ErrorNote>{error.message}</ErrorNote> : !f ? <Spinner /> : (
        <div className="grid gap-4 text-[14px]" data-testid="flag-detail">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
            <span><strong className="text-ink">{f.studentName}</strong> ({f.studentEmail})</span>
            {f.courseName && <span>{f.courseName}</span>}
            <span>{SOURCE_LABEL[f.source] ?? f.source}</span>
            <span>{when(f.createdAt)}</span>
            <span>Found by {f.detector === "both" ? "the word lists and the AI check" : f.detector === "rules" ? "the word lists" : `the AI check${f.confidence !== null ? ` (${Math.round(f.confidence * 100)}% sure)` : ""}`}</span>
          </div>
          <div>
            <Label>What was written, with the messages before it</Label>
            <ol className="grid gap-2">
              {f.context.map((t, i) => (
                <li key={i} className={cn("rounded-xl px-3 py-2", i === f.context.length - 1 ? "border border-coral/30 bg-coral/5" : "bg-cream")}>
                  <span className="mb-0.5 block text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t.role === "user" ? "Student" : "Tutor"}</span>
                  <span className="whitespace-pre-wrap">{t.content}</span>
                </li>
              ))}
            </ol>
            <p className="mt-1.5 text-[12px] text-muted">Phone numbers, emails and ID numbers are hidden. This copy stays even if the student deletes the chat. Opening it is recorded in the activity log.</p>
          </div>
          {data.otherFlags > 0 && <p className="text-[13px] text-muted">This student has {data.otherFlags} other {data.otherFlags === 1 ? "flag" : "flags"}.</p>}
          {f.pause && (
            <div className="rounded-xl bg-amber/15 px-3 py-2 text-[13.5px] text-[#7a4a1d]">
              Tutor paused {f.pause.until ? `until ${when(f.pause.until)}` : "until lifted"}.
              {f.pause.appealText && <span className="mt-1 block text-ink" data-testid="appeal-text">Appeal: “{f.pause.appealText}”</span>}
              <Button size="sm" variant="outline" className="mt-2" loading={busy === "lift"} onClick={() => act("lift", () => api(`/api/institution/safety/pauses/${f.studentId}`, { method: "DELETE" }))}>Lift the pause</Button>
            </div>
          )}
          {f.status !== "open" ? (
            <p className="rounded-xl bg-sage/60 px-3 py-2 text-[13.5px]">
              {f.status === "handled" ? "Handled" : "Cleared as a false alarm"} by {f.reviewedByName ?? "staff"}{f.reviewedAt ? ` on ${when(f.reviewedAt)}` : ""}.{f.reviewNote ? ` Note: ${f.reviewNote}` : ""}
            </p>
          ) : (
            <div className="grid gap-2">
              <label className="grid gap-1"><Label hint="needed to mark it handled">What you did</Label><Textarea rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Met the student with the school counsellor on Monday." /></label>
              <div className="flex flex-wrap gap-2">
                <Button loading={busy === "handled"} disabled={note.trim().length < 3} onClick={() => act("handled", () => api(`/api/institution/safety/flags/${id}`, { method: "PATCH", body: { status: "handled", note: note.trim() } }))}>Mark handled</Button>
                <Button variant="outline" loading={busy === "cleared"} onClick={() => act("cleared", () => api(`/api/institution/safety/flags/${id}`, { method: "PATCH", body: { status: "cleared", note: note.trim() || undefined } }))}>Clear: false alarm</Button>
              </div>
            </div>
          )}
          {!f.pause && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <span className="text-[13px] text-muted">Pause this student&apos;s tutor:</span>
              {([["1 day", 1], ["7 days", 7], ["Until I lift it", null]] as const).map(([label, days]) => (
                <Button key={label} size="sm" variant="ghost" loading={busy === `pause-${label}`} onClick={() => act(`pause-${label}`, () => api("/api/institution/safety/pauses", { body: { userId: f.studentId, days, flagId: id } }))}>{label}</Button>
              ))}
            </div>
          )}
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
    </Modal>
  );
}

/** Settings: who gets safety alerts. Owners and admins always do; the contacts are the people who check in. */
export function SafetyContactsCard() {
  const { data, mutate } = useApi<{ contacts: string[]; staff: { id: string; name: string; email: string; role: string }[]; kind: string; canEdit: boolean }>("/api/institution/safety/settings");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return <Card className="p-5"><Spinner /></Card>;
  const value = picked ?? data.contacts;
  const changed = JSON.stringify([...value].sort()) !== JSON.stringify([...data.contacts].sort());
  return (
    <Card className="p-5 sm:p-6" data-testid="safety-contacts">
      <CardHead icon={<ShieldAlert className="size-5" />} title="Safety contacts">
        Staff who are told at once when a student&apos;s message to the tutor is worrying, and who check in with them.
      </CardHead>
      {!data.contacts.length && (
        <p className="mb-3 rounded-xl bg-amber/15 px-3 py-2 text-[13.5px] text-[#7a4a1d]">
          {data.kind === "school" ? "Name at least one safety contact before students use the tutor; two is better. " : "No safety contact is named yet. "}
          Until then, alerts go to owners and admins only.
        </p>
      )}
      <ul className="grid max-h-72 gap-1 overflow-y-auto">
        {data.staff.map((s) => (
          <li key={s.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-cream/60">
              <input type="checkbox" className="size-5 accent-moss" disabled={!data.canEdit} checked={value.includes(s.id)} onChange={(e) => { setMsg(null); setPicked(e.target.checked ? [...value, s.id] : value.filter((x) => x !== s.id)); }} />
              <span className="min-w-0"><span className="block truncate font-semibold">{s.name}</span><span className="block truncate text-[12px] text-muted">{s.email}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12.5px] text-muted">Every flag is also visible to owners and admins, so no one person can hide one.</p>
      {data.canEdit && (
        <Button className="mt-3" variant="outline" loading={busy} disabled={!changed || value.length > 10} onClick={async () => {
          setBusy(true); setErr(null);
          try { await api("/api/institution/safety/settings", { method: "PUT", body: { contacts: value } }); await mutate(); setPicked(null); setMsg("Saved."); } catch (e) { setErr((e as Error).message); }
          setBusy(false);
        }}>Save safety contacts</Button>
      )}
      <ErrorNote>{err}</ErrorNote>
      {msg && <p className="mt-2 text-[13px] text-moss" role="status">{msg}</p>}
    </Card>
  );
}
