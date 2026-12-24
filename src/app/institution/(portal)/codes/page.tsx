"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Check, Copy, KeyRound, Plus } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { fmtDate, useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Label, Modal, Spinner } from "@/components/ui";

interface Code {
  id: string; code: string; label: string; purpose: "student" | "sponsored"; courseId: string | null; courseName: string | null;
  maxUses: number | null; uses: number; expiresAt: string | null; revokedAt: string | null; createdAt: string; redemptions: number;
  state: "active" | "revoked" | "expired" | "used_up";
}
interface Redemption { redeemedAt: string; userId: string; name: string; email: string; status: string | null }

const STATE: Record<Code["state"], { label: string; tone: "mint" | "amber" | "coral" | "sage" }> = {
  active: { label: "Active", tone: "mint" }, expired: { label: "Expired", tone: "amber" }, used_up: { label: "Used up", tone: "amber" }, revoked: { label: "Switched off", tone: "coral" },
};

function CopyCode({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={async () => { await navigator.clipboard.writeText(code).catch(() => {}); setDone(true); setTimeout(() => setDone(false), 1500); }}
      className="inline-flex items-center gap-1.5 rounded-lg bg-sage px-2 py-1 font-display text-[15px] font-extrabold tracking-[0.14em] hover:bg-mint" aria-label={`Copy code ${code}`}>
      {code}{done ? <Check className="size-3.5" /> : <Copy className="size-3.5 text-moss" />}
    </button>
  );
}

function NewCodeModal({ open, onClose, onDone, programme }: { open: boolean; onClose: () => void; onDone: () => void; programme: boolean }) {
  const { data: spaces } = useApi<{ spaces: { id: string; name: string; kind: string; access: string }[] }>(open ? "/api/spaces" : null);
  const [label, setLabel] = useState("");
  const [courseId, setCourseId] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const reset = () => { setLabel(""); setCourseId(""); setMaxUses(""); setExpires(""); setCreated(null); setError(null); };
  return (
    <Modal open={open} onClose={() => { reset(); onClose(); }} title="New enrollment code">
      {created ? (
        <div className="space-y-4 text-center">
          <p className="text-[14px] text-muted">Share this code. Learners enter it when they sign up, or later from their home page.</p>
          <div className="font-display text-[34px] font-extrabold tracking-[0.2em]">{created}</div>
          <Button className="w-full" onClick={() => { reset(); onClose(); }}>Done</Button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          if (label.trim().length < 2) return setError("Give the code a name, like the class or intake it's for.");
          if (maxUses && (!/^\d+$/.test(maxUses) || Number(maxUses) < 1)) return setError("The use limit must be a whole number.");
          setBusy(true); setError(null);
          try {
            const r = await api<{ code: string }>("/api/institution/codes", {
              body: {
                label: label.trim(), purpose: programme ? "sponsored" : "student", courseId: courseId || null,
                maxUses: maxUses ? Number(maxUses) : null, expiresAt: expires ? new Date(`${expires}T23:59:59+02:00`).toISOString() : null,
              },
            });
            setCreated(r.code); onDone();
          } catch (err) { setError((err as Error).message); }
          setBusy(false);
        }}>
          <label className="block"><Label>Name</Label><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. 2027 Year 1 intake" maxLength={80} /></label>
          <label className="block"><Label hint="optional">Also enrol in a course</Label>
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-[15px]">
              <option value="">No course, just the institution</option>
              {spaces?.spaces.filter((s) => s.kind === "class" && s.access === "manage").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><Label hint="optional">Use limit</Label><Input inputMode="numeric" value={maxUses} onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ""))} placeholder="No limit" /></label>
            <label className="block"><Label hint="optional">Expires on</Label><Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
          </div>
          {programme && <p className="rounded-xl bg-sage px-3 py-2 text-[13px]">Learners who use this code join as sponsored learners of your programme.</p>}
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" loading={busy} className="w-full">Create code</Button>
        </form>
      )}
    </Modal>
  );
}

function Redemptions({ code, onClose }: { code: Code; onClose: () => void }) {
  const { data, error } = useApi<{ redemptions: Redemption[] }>(`/api/institution/codes/${code.id}`);
  return (
    <Modal open onClose={onClose} title={`Who joined with ${code.code}`} wide>
      {error ? <ErrorNote>{error.message}</ErrorNote> : !data ? <Spinner /> : data.redemptions.length === 0 ? <p className="text-[14px] text-muted">Nobody has used this code yet.</p> : (
        <ul className="max-h-96 divide-y divide-line overflow-auto rounded-xl border border-line">
          {data.redemptions.map((r) => (
            <li key={r.userId} className="flex items-center justify-between gap-3 px-3 py-2 text-[14px]">
              <span className="min-w-0"><span className="block truncate font-semibold">{r.name}</span><span className="block truncate text-[12px] text-muted">{r.email}</span></span>
              <span className="shrink-0 text-[12px] text-muted">{fmtDate(r.redeemedAt, true)}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function CodesPage() {
  const params = useSearchParams();
  const { data: ov } = useOverview();
  const { data, error, mutate } = useApi<{ codes: Code[] }>("/api/institution/codes");
  const [open, setOpen] = useState(params.get("new") === "1");
  const [view, setView] = useState<Code | null>(null);
  if (!ov) return <Spinner />;
  return (
    <div className="animate-fade-in">
      <PageHeader title="Enrollment codes" description="Learners join your institution, and optionally a course, with a code. Set a use limit or expiry date, and switch a code off at any time."
        actions={<Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New code</Button>} />
      <Card className="overflow-hidden">
        {error ? <div className="p-4"><ErrorNote>{error.message}</ErrorNote></div> : !data ? <div className="p-6"><Spinner /></div> : data.codes.length === 0 ? (
          <div className="p-6"><EmptyState icon={<KeyRound className="size-6" />} title="No codes yet" action={<Button onClick={() => setOpen(true)}>Create the first code</Button>}>Create a code for each intake, class or programme.</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[14px]">
              <thead className="bg-cream/70 text-[12px] text-muted"><tr><th className="px-4 py-2 font-semibold">Code</th><th className="px-3 py-2 font-semibold">For</th><th className="px-3 py-2 font-semibold">Used</th><th className="px-3 py-2 font-semibold">Expires</th><th className="px-3 py-2 font-semibold">Status</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.codes.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5"><CopyCode code={c.code} /></td>
                    <td className="w-[34%] max-w-0 px-3 py-2.5"><span className="block truncate font-semibold">{c.label}</span><span className="block truncate text-[12px] text-muted">{c.courseName ? `Course: ${c.courseName}` : "Institution only"}{c.purpose === "sponsored" ? " · sponsored" : ""}</span></td>
                    <td className="px-3 py-2.5"><button type="button" className="font-semibold text-moss hover:underline" onClick={() => setView(c)}>{c.uses}{c.maxUses ? ` of ${c.maxUses}` : ""}</button></td>
                    <td className="px-3 py-2.5 text-[13px]">{c.expiresAt ? fmtDate(c.expiresAt) : "Never"}</td>
                    <td className="px-3 py-2.5"><Badge tone={STATE[c.state].tone}>{STATE[c.state].label}</Badge></td>
                    <td className="px-4 py-2.5 text-right">
                      {c.state !== "revoked" && <Button size="sm" variant="ghost" onClick={async () => {
                        if (!confirm(`Switch off ${c.code}? Nobody new can join with it. People who already joined stay.`)) return;
                        await api(`/api/institution/codes/${c.id}`, { method: "DELETE" }); void mutate();
                      }}>Switch off</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <NewCodeModal open={open} onClose={() => setOpen(false)} onDone={() => void mutate()} programme={ov.institution.kind === "programme"} />
      {view && <Redemptions code={view} onClose={() => setView(null)} />}
    </div>
  );
}

export default function Page() { return <Suspense><CodesPage /></Suspense>; }
