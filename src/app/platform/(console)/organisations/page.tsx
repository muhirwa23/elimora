"use client";
// The Algojua team's list of organisations asking for Algojua, and the set-up form used once a purchase is agreed:
// the organisation, its licence and an invitation for its administrator.
import Link from "next/link";
import { useState } from "react";
import { Building2, Plus } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { fmtDate } from "@/lib/client/institution";
import { Badge, Button, Card, ErrorNote, Input, Label, Modal, Segmented, Spinner, Textarea } from "@/components/ui";

type Kind = "university" | "school" | "organisation" | "programme";
const KIND_LABEL: Record<Kind, string> = { university: "University", school: "Secondary school", organisation: "Training organisation", programme: "Sponsored programme" };

interface Req {
  id: string; organisationName: string; kind: Kind; contactName: string; email: string; phone: string | null; students: number | null; message: string | null;
  status: "open" | "done" | "declined"; institutionId: string | null; institutionName: string | null; createdAt: string;
}

const today = () => new Date().toISOString().slice(0, 10);
const plusYear = (d: string) => new Date(Date.parse(d) + 364 * 864e5).toISOString().slice(0, 10);

export default function OrganisationsConsole() {
  const [all, setAll] = useState(false);
  const { data, error, mutate } = useApi<{ requests: Req[] }>(`/api/platform/organisation-requests${all ? "?status=all" : ""}`);
  const [setUp, setSetUp] = useState<Partial<Req> | null>(null);
  const [done, setDone] = useState<{ name: string; email: string; institutionId: string; invitationSent: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <Spinner />;

  async function decline(r: Req) {
    if (!confirm(`Close the request from ${r.organisationName} without setting it up?`)) return;
    setErr(null);
    try {
      await api(`/api/platform/organisation-requests/${r.id}`, { method: "PATCH", body: { status: "declined" } });
      void mutate();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold">New organisations</h1>
          <p className="text-[14px] text-muted">Requests from the website. Once a purchase is agreed, set the organisation up and its administrator gets an email to create their login.</p>
        </div>
        <Button icon={<Plus className="size-4" />} onClick={() => setSetUp({})}>Set up an organisation</Button>
      </div>
      {done && (
        <div className="mb-4 rounded-2xl border border-moss/30 bg-mint/30 px-4 py-3 text-[14px]" role="status" data-testid="org-setup-done">
          {done.invitationSent ? (
            <>{done.name} is set up. An invitation went to <strong>{done.email}</strong> to create their administrator login.{" "}</>
          ) : (
            <>{done.name} is set up, but the invitation email to <strong>{done.email}</strong> didn&apos;t go out. Open it and use Send the invitation again; don&apos;t set it up a second time.{" "}</>
          )}
          <Link href={`/platform/institutions/${done.institutionId}`} className="font-semibold text-moss underline-offset-4 hover:underline">Open {done.name}</Link>
        </div>
      )}
      {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line p-3">
          <Segmented value={all ? "all" : "open"} onChange={(v) => setAll(v === "all")} options={[{ value: "open", label: "Waiting" }, { value: "all", label: "All" }]} />
        </div>
        {data.requests.length === 0 ? (
          <p className="p-6 text-center text-[14px] text-muted">{all ? "No requests yet." : "No requests waiting."}</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 px-5 py-4 text-[14px]" data-testid="org-request">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sage text-moss"><Building2 className="size-5" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{r.organisationName}</span>
                    <span className="text-[12px] text-muted">{KIND_LABEL[r.kind]}</span>
                    {r.status !== "open" && <Badge tone={r.status === "done" ? "mint" : "coral"}>{r.status === "done" ? "Set up" : "Closed"}</Badge>}
                  </div>
                  <div className="text-[13px] text-ink-3">
                    {r.contactName} · {r.email}{r.phone ? ` · ${r.phone}` : ""} · {r.students ? `about ${r.students} students` : "students not given"} · {fmtDate(r.createdAt, true)}
                  </div>
                  {r.message && <p className="mt-1 whitespace-pre-wrap text-[13px]">{r.message}</p>}
                  {r.institutionId && (
                    <Link href={`/platform/institutions/${r.institutionId}`} className="mt-1 inline-block text-[13px] font-semibold text-moss hover:underline">Open {r.institutionName ?? "the organisation"}</Link>
                  )}
                </div>
                {r.status === "open" && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setSetUp(r)}>Set up</Button>
                    <Button size="sm" variant="ghost" onClick={() => decline(r)}>Close</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {setUp && (
        <SetUpForm
          preset={setUp}
          onClose={() => setSetUp(null)}
          onDone={(d) => {
            setSetUp(null);
            setDone(d);
            void mutate();
          }}
        />
      )}
    </div>
  );
}

function SetUpForm({ preset, onClose, onDone }: { preset: Partial<Req>; onClose: () => void; onDone: (d: { name: string; email: string; institutionId: string; invitationSent: boolean }) => void }) {
  const [name, setName] = useState(preset.organisationName ?? "");
  const [kind, setKind] = useState<Kind>(preset.kind ?? "university");
  const [adminEmail, setAdminEmail] = useState(preset.email ?? "");
  const [plan, setPlan] = useState<"pilot" | "standard">("standard");
  const [seats, setSeats] = useState(String(preset.students ?? 100));
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState(plusYear(today()));
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (name.trim().length < 2) return setErr("Add the organisation's name.");
    if (!/^\S+@\S+\.\S+$/.test(adminEmail.trim())) return setErr("Check the administrator's email.");
    const n = Number(seats);
    if (!Number.isInteger(n) || n < 1) return setErr("Add the number of student places.");
    if (endsOn < startsOn) return setErr("The end date must be on or after the start date.");
    setBusy(true);
    try {
      const r = await api<{ institutionId: string; invitationSent: boolean }>("/api/platform/organisations", {
        body: { name: name.trim(), kind, adminEmail: adminEmail.trim(), plan, seats: n, startsOn, endsOn, ...(notes.trim() ? { notes: notes.trim() } : {}), ...(preset.id ? { requestId: preset.id } : {}) },
      });
      onDone({ name: name.trim(), email: adminEmail.trim(), institutionId: r.institutionId, invitationSent: r.invitationSent });
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Set up an organisation" wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-[13.5px] text-ink-3">Use this once the purchase is agreed. The administrator gets an email to create their own login; no password is sent.</p>
        <label className="block">
          <Label>Organisation name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </label>
        <label className="block">
          <Label>Type</Label>
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-[15px]">
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="block">
          <Label>Administrator&apos;s email</Label>
          <Input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} maxLength={160} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label>Plan</Label>
            <Segmented value={plan} onChange={setPlan} options={[{ value: "standard", label: "Standard" }, { value: "pilot", label: "Pilot" }]} />
          </div>
          <label className="block">
            <Label>Student places</Label>
            <Input inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>
          <label className="block">
            <Label>Starts</Label>
            <Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </label>
          <label className="block">
            <Label>Ends</Label>
            <Input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </label>
        </div>
        <label className="block">
          <Label hint="only the team sees this">Notes</Label>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={500} placeholder="Invoice number, agreed price, contact" />
        </label>
        <ErrorNote>{err}</ErrorNote>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Set up and invite</Button>
        </div>
      </form>
    </Modal>
  );
}
