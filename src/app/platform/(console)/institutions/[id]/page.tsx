"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Pause, Play, Plus, Trash2 } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { fmtDate } from "@/lib/client/institution";
import { Meter, Stat } from "@/components/institution/charts";
import { STATE_BADGE, type LicenceState } from "@/components/platform";
import { Badge, Button, Card, ErrorNote, Input, Label, Modal, Spinner, Textarea } from "@/components/ui";

interface Licence { id: string; plan: string; seats: number; startsOn: string; endsOn: string; status: "active" | "suspended" | "cancelled"; notes: string | null; current: boolean }
interface Req { id: string; seats: number; message: string | null; status: "open" | "done" | "declined"; response: string | null; createdAt: string; requestedBy: string | null; requestedByEmail: string | null }
interface Detail {
  institution: { id: string; name: string; kind: string; status: "active" | "suspended"; createdAt: string };
  counts: { students: number; staff: number; courses: number; materials: number; active7: number; active30: number };
  admins: { name: string; email: string; role: string }[];
  requests: Req[];
  state: LicenceState; seats: { seats: number; used: number; available: number }; licences: Licence[];
  endsOn: string | null; daysLeft: number | null; graceUntil: string | null;
}
const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

export default function InstitutionConsole() {
  const { id } = useParams<{ id: string }>();
  const { data, error, mutate } = useApi<Detail>(`/api/platform/institutions/${id}`);
  const [issuing, setIssuing] = useState<{ requestId?: string; seats?: number } | null>(null);
  const [editing, setEditing] = useState<Licence | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <Spinner />;
  const { institution: inst } = data;

  async function setStatus(status: "active" | "suspended") {
    const reason = status === "suspended" ? prompt(`Pause ${inst.name}? Nobody there can use Algojua until you reactivate it.\n\nReason (sent to its admins):`) : "";
    if (reason === null) return;
    setErr(null);
    try { await api(`/api/platform/institutions/${id}`, { method: "PATCH", body: { status, reason: reason || undefined } }); mutate(); } catch (e) { setErr((e as Error).message); }
  }
  async function answer(r: Req, status: "done" | "declined") {
    const response = prompt(status === "done" ? "Note to send with the answer (optional):" : "Why is it declined? (sent to them)");
    if (response === null) return;
    setErr(null);
    try { await api(`/api/platform/requests/${r.id}`, { method: "PATCH", body: { status, response: response || undefined } }); mutate(); } catch (e) { setErr((e as Error).message); }
  }

  return (
    <div className="animate-fade-in">
      <Link href="/platform" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink"><ArrowLeft className="size-4" /> All institutions</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold">{inst.name}</h1>
          <p className="text-[14px] text-muted"><span className="capitalize">{inst.kind}</span> · on Algojua since {fmtDate(inst.createdAt)}</p>
          <div className="mt-2 flex gap-2">
            <Badge tone={STATE_BADGE[data.state].tone}>{STATE_BADGE[data.state].label}</Badge>
            {inst.status === "suspended" && <Badge tone="coral">Paused</Badge>}
          </div>
        </div>
        <div className="flex gap-2">
          <Button icon={<Plus className="size-4" />} onClick={() => setIssuing({})}>Issue licence</Button>
          {inst.status === "active"
            ? <Button variant="outline" icon={<Pause className="size-4" />} onClick={() => setStatus("suspended")}>Pause institution</Button>
            : <Button variant="lime" icon={<Play className="size-4" />} onClick={() => setStatus("active")}>Reactivate</Button>}
        </div>
      </div>
      {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4 sm:col-span-2">
          <div className="text-[13px] font-semibold text-muted">Student places</div>
          <div className="mt-1 font-display text-[30px] font-extrabold leading-none">{data.seats.used}<span className="text-[18px] text-muted"> / {data.seats.seats}</span></div>
          <Meter className="mt-3" value={data.seats.used} max={Math.max(data.seats.seats, 1)} />
          <p className="mt-2 text-[12px] text-muted">{data.endsOn ? `Current licence ends ${fmtDate(data.endsOn)} (${data.daysLeft} days)` : data.graceUntil ? `Grace period until ${fmtDate(data.graceUntil)}` : "No licence in force"}</p>
        </Card>
        <Stat label="Staff · courses" value={`${data.counts.staff} · ${data.counts.courses}`} note={`${data.counts.materials} materials`} />
        <Stat label="Active learners" value={data.counts.active7} note={`${data.counts.active30} in the last 30 days`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <Card className="overflow-hidden">
          <h2 className="border-b border-line px-5 py-3 text-[15px] font-bold">Licences</h2>
          {data.licences.length === 0 ? <p className="p-5 text-[14px] text-muted">No licences yet.</p> : (
            <ul className="divide-y divide-line">
              {data.licences.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-[14px]">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold"><span className="capitalize">{l.plan}</span> · {l.seats} places</div>
                    <div className="text-[12px] text-muted">{fmtDate(l.startsOn)} – {fmtDate(l.endsOn)}{l.notes ? ` · ${l.notes}` : ""}</div>
                  </div>
                  {l.current ? <Badge tone="mint">In force</Badge> : l.status !== "active" ? <Badge tone="coral">{l.status === "suspended" ? "Paused" : "Cancelled"}</Badge> : l.startsOn > today() ? <Badge tone="sage">Starts later</Badge> : <Badge tone="amber">Ended</Badge>}
                  <Button size="sm" variant="outline" onClick={() => setEditing(l)}>Change</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <h2 className="border-b border-line px-5 py-3 text-[15px] font-bold">Requests</h2>
            {data.requests.length === 0 ? <p className="p-5 text-[14px] text-muted">No requests.</p> : (
              <ul className="divide-y divide-line">
                {data.requests.map((r) => (
                  <li key={r.id} className="px-5 py-3 text-[14px]">
                    <div className="flex items-center justify-between gap-2"><span className="font-semibold">{r.seats} places</span>
                      <Badge tone={r.status === "open" ? "lime" : r.status === "done" ? "mint" : "coral"}>{r.status === "open" ? "Waiting" : r.status === "done" ? "Answered" : "Declined"}</Badge></div>
                    <div className="text-[12px] text-muted">{fmtDate(r.createdAt, true)} · {r.requestedBy ?? "someone"}{r.requestedByEmail ? ` (${r.requestedByEmail})` : ""}</div>
                    {r.message && <p className="mt-1 whitespace-pre-wrap text-[13px]">{r.message}</p>}
                    {r.response && <p className="mt-1 text-[13px] text-muted">Answer: {r.response}</p>}
                    {r.status === "open" && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => setIssuing({ requestId: r.id, seats: r.seats })}>Issue licence</Button>
                        <Button size="sm" variant="outline" onClick={() => answer(r, "done")}>Mark answered</Button>
                        <Button size="sm" variant="ghost" onClick={() => answer(r, "declined")}>Decline</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <AdministratorCard id={id} />
          <Card className="p-5">
            <h2 className="mb-2 text-[15px] font-bold">Owners and admins</h2>
            <ul className="space-y-1.5 text-[14px]">
              {data.admins.map((a) => <li key={a.email}><span className="font-semibold">{a.name}</span> <span className="text-muted">{a.email} · {a.role}</span></li>)}
            </ul>
          </Card>
          <DeleteOrganisation id={id} name={inst.name} counts={data.counts} />
        </div>
      </div>
      {issuing && <IssueLicence id={id} preset={issuing} current={data.licences.find((l) => l.current) ?? null} onClose={() => setIssuing(null)} onDone={() => mutate()} />}
      {editing && <EditLicence licence={editing} onClose={() => setEditing(null)} onDone={() => mutate()} />}
    </div>
  );
}

function IssueLicence({ id, preset, current, onClose, onDone }: { id: string; preset: { requestId?: string; seats?: number }; current: Licence | null; onClose: () => void; onDone: () => void }) {
  // Answering a request for N places in total: add what is missing, from today, at least until the current licence ends.
  // Without a request: a renewal that starts the day after the current licence ends.
  const answering = preset.seats != null;
  const start = answering || !current ? today() : plusDays(current.endsOn, 1);
  const seats = answering ? Math.max(1, preset.seats! - (current?.seats ?? 0)) : current?.seats ?? 50;
  const end = answering && current && current.endsOn > plusDays(start, 120) ? current.endsOn : plusDays(start, 120);
  const [f, setF] = useState({ plan: "pilot", seats: String(seats), startsOn: start, endsOn: end, notes: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="Issue a licence">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try {
          await api(`/api/platform/institutions/${id}/licences`, { method: "POST", body: { ...f, seats: Number(f.seats), notes: f.notes || undefined, requestId: preset.requestId } });
          onDone(); onClose();
        } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
      }}>
        <label className="block"><Label>Plan</Label>
          <select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })} className="h-10 w-full rounded-xl border border-line bg-paper px-3 text-[14px]">
            <option value="trial">Trial</option><option value="pilot">Pilot</option><option value="standard">Standard</option>
          </select>
        </label>
        <label className="block"><Label>Student places</Label><Input type="number" min={0} max={100000} required value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value })} /></label>
        <label className="block"><Label>Starts</Label><Input type="date" required value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></label>
        <label className="block"><Label>Ends</Label><Input type="date" required min={f.startsOn} value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></label>
        <label className="block sm:col-span-2"><Label hint="Optional, only the team sees it">Notes</Label><Textarea rows={2} maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Invoice number, agreement, contact" /></label>
        {current && <p className="text-[12px] text-muted sm:col-span-2">Places add up while licences overlap: with the current {current.seats} places (until {fmtDate(current.endsOn)}), the total would be {current.seats + (Number(f.seats) || 0)} while both run.{answering ? ` They asked for ${preset.seats} in total.` : ""}</p>}
        {err && <div className="sm:col-span-2"><ErrorNote>{err}</ErrorNote></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Issue licence</Button></div>
      </form>
    </Modal>
  );
}

function EditLicence({ licence, onClose, onDone }: { licence: Licence; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ seats: String(licence.seats), endsOn: licence.endsOn, status: licence.status, notes: licence.notes ?? "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="Change licence">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try { await api(`/api/platform/licences/${licence.id}`, { method: "PATCH", body: { ...f, seats: Number(f.seats) } }); onDone(); onClose(); }
        catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
      }}>
        <label className="block"><Label>Student places</Label><Input type="number" min={0} max={100000} required value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value })} /></label>
        <label className="block"><Label>Ends</Label><Input type="date" required min={licence.startsOn} value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></label>
        <label className="block sm:col-span-2"><Label>Status</Label>
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Licence["status"] })} className="h-10 w-full rounded-xl border border-line bg-paper px-3 text-[14px]">
            <option value="active">Active</option><option value="suspended">Paused</option><option value="cancelled">Cancelled</option>
          </select>
        </label>
        <label className="block sm:col-span-2"><Label hint="Optional">Notes</Label><Textarea rows={2} maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <p className="text-[12px] text-muted sm:col-span-2">Fewer places than students in use never removes anyone; it only stops new students joining.</p>
        {err && <div className="sm:col-span-2"><ErrorNote>{err}</ErrorNote></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

interface OwnerStatus { owner: { name: string; email: string } | null; invitation: { email: string; expiresAt: string; status: string; expired: boolean } | null }

/** Whether the organisation's administrator has created their login yet, and a way to send the invitation again. */
function AdministratorCard({ id }: { id: string }) {
  const { data, mutate } = useApi<OwnerStatus>(`/api/platform/institutions/${id}/owner`);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!data || data.owner) return null;
  const inv = data.invitation;
  const expired = inv?.expired;
  async function resend() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ invitationSent: boolean }>(`/api/platform/institutions/${id}/owner`, { body: email.trim() ? { adminEmail: email.trim() } : {} });
      if (r.invitationSent) setMsg(`Invitation sent to ${email.trim() || inv?.email}.`);
      else setErr("A new invitation was made, but the email didn't go out. Check the mail settings and try again.");
      setEmail("");
      void mutate();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="p-5" data-testid="administrator-card">
      <h2 className="mb-1 text-[15px] font-bold">Administrator</h2>
      <p className="text-[13.5px] text-ink-3">
        {inv
          ? expired
            ? `The invitation to ${inv.email} has ${inv.status === "pending" ? "expired" : "been replaced or used"}.`
            : `Waiting for ${inv.email} to create their login. The link works until ${fmtDate(inv.expiresAt)}.`
          : "No administrator has been invited yet."}
      </p>
      <label className="mt-3 block">
        <Label hint="optional">Send to a different email</Label>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={inv?.email ?? "admin@organisation.rw"} />
      </label>
      <ErrorNote>{err}</ErrorNote>
      {msg && <p className="mt-2 text-[13px] text-moss" role="status">{msg}</p>}
      <Button size="sm" className="mt-3" loading={busy} disabled={!inv && !email.trim()} onClick={resend}>Send the invitation again</Button>
    </Card>
  );
}

function DeleteOrganisation({ id, name, counts }: { id: string; name: string; counts: Detail["counts"] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === name.trim().toLowerCase();
  async function remove() {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/platform/institutions/${id}`, { method: "DELETE", body: { confirmName: typed.trim() } });
      router.push("/platform");
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Card className="border-coral/30 p-5" data-testid="delete-organisation">
      <h2 className="text-[15px] font-bold">Delete this organisation</h2>
      <p className="mt-1 text-[13.5px] text-ink-3">For test organisations. Its courses, material, codes and licences are deleted for good. People keep their own accounts.</p>
      <Button size="sm" variant="outline" className="mt-3" icon={<Trash2 className="size-4" />} onClick={() => setOpen(true)}>Delete organisation</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Delete ${name}?`}>
        <div className="space-y-3 text-[14px]">
          <p>
            This deletes {counts.courses} {counts.courses === 1 ? "course" : "courses"}, {counts.materials} {counts.materials === 1 ? "piece" : "pieces"} of material, and the memberships of {counts.students} {counts.students === 1 ? "student" : "students"} and {counts.staff} staff. It can&apos;t be undone.
          </p>
          <label className="block">
            <Label>Type {name} to confirm</Label>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
          <ErrorNote>{err}</ErrorNote>
          <Button variant="danger" className="w-full" loading={busy} disabled={!matches} onClick={remove}>Delete for good</Button>
        </div>
      </Modal>
    </Card>
  );
}
