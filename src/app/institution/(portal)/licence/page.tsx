"use client";
import { useState } from "react";
import { BadgeCheck, CalendarClock, KeyRound, Send } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { fmtDate } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { Meter, Stat } from "@/components/institution/charts";
import { Badge, Button, Card, ErrorNote, Input, Label, Spinner, Textarea } from "@/components/ui";

interface Licence { id: string; plan: string; seats: number; startsOn: string; endsOn: string; status: string; notes: string | null; current: boolean }
interface LicenceData {
  state: "active" | "grace" | "ended" | "none";
  seats: { seats: number; used: number; available: number };
  licences: Licence[];
  endsOn: string | null; daysLeft: number | null; graceUntil: string | null; nextStarts: string | null; graceDays: number;
  codes: { id: string; label: string; code: string; purpose: string; uses: number; maxUses: number | null; expiresAt: string | null; courseName: string | null; activeStudents: number }[];
  joins: { month: string; joined: number; byCode: number; byInvitation: number }[];
  requests: { id: string; seats: number; message: string | null; status: "open" | "done" | "declined"; response: string | null; createdAt: string; requestedBy: string | null }[];
  canRequest: boolean;
}
const PLAN: Record<string, string> = { trial: "Trial", pilot: "Pilot", standard: "Standard" };

export default function LicencePage() {
  const { data, error, mutate } = useApi<LicenceData>("/api/institution/licence");
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <Spinner />;
  const { seats } = data;
  const usedPct = seats.seats ? seats.used / seats.seats : 0;
  return (
    <div className="animate-fade-in">
      <PageHeader title="Licence and places" description="How many students your licence covers, how many places are in use, and how students are joining." />
      <StateBanner data={data} />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Card className="col-span-2 p-5">
          <div className="text-[13px] font-semibold text-muted">Student places in use</div>
          <div className="mt-1 font-display text-[34px] font-extrabold leading-none">{seats.used}<span className="text-[18px] text-muted"> / {seats.seats}</span></div>
          <Meter className="mt-3" value={seats.used} max={Math.max(seats.seats, 1)} />
          <p className="mt-2 text-[13px] text-muted">
            {seats.seats === 0 ? "No active licence, so no new students can join."
              : seats.available === 0 ? "Every place is taken. New students can't join until you add places or close inactive accounts."
              : `${seats.available} place${seats.available === 1 ? "" : "s"} left (${Math.round(usedPct * 100)}% used). Closing a student's account frees their place.`}
          </p>
        </Card>
        <Stat label="Licence ends" value={data.endsOn ? fmtDate(data.endsOn) : "—"} note={data.daysLeft != null ? `${data.daysLeft} day${data.daysLeft === 1 ? "" : "s"} left` : data.graceUntil ? `Grace until ${fmtDate(data.graceUntil)}` : undefined} tone={data.daysLeft != null && data.daysLeft <= 14 ? "warn" : undefined} />
        <Stat label="Students joined in the last 6 months" value={data.joins.reduce((a, j) => a + j.joined, 0)} note={`${data.joins.reduce((a, j) => a + j.byCode, 0)} with a code`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <h2 className="border-b border-line px-5 py-3 text-[15px] font-bold">Licences</h2>
            {data.licences.length === 0 ? <p className="p-5 text-[14px] text-muted">No licence yet.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-[14px]">
                  <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
                    <tr><th className="px-5 py-2.5 font-semibold">Plan</th><th className="px-5 py-2.5 text-right font-semibold">Places</th><th className="px-5 py-2.5 font-semibold">Period</th><th className="px-5 py-2.5 font-semibold">Status</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.licences.map((l) => (
                      <tr key={l.id}>
                        <td className="px-5 py-3 font-semibold">{PLAN[l.plan] ?? l.plan}</td>
                        <td className="px-5 py-3 text-right tabular-nums">{l.seats}</td>
                        <td className="px-5 py-3">{fmtDate(l.startsOn)} – {fmtDate(l.endsOn)}</td>
                        <td className="px-5 py-3">{l.current ? <Badge tone="mint">In force</Badge> : l.status !== "active" ? <Badge tone="coral">{l.status === "suspended" ? "Paused" : "Cancelled"}</Badge> : l.startsOn > new Date().toISOString().slice(0, 10) ? <Badge tone="sage">Starts later</Badge> : <Badge tone="amber">Ended</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card className="overflow-hidden">
            <h2 className="flex items-center gap-2 border-b border-line px-5 py-3 text-[15px] font-bold"><KeyRound className="size-4" /> Places taken by open codes</h2>
            {data.codes.length === 0 ? <p className="p-5 text-[14px] text-muted">No open enrollment codes.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-[14px]">
                  <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
                    <tr><th className="px-5 py-2.5 font-semibold">Code</th><th className="px-5 py-2.5 text-right font-semibold">Used</th><th className="px-5 py-2.5 text-right font-semibold">Joined the institution with it</th><th className="px-5 py-2.5 font-semibold">Expires</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.codes.map((c) => (
                      <tr key={c.id}>
                        <td className="px-5 py-3"><div className="font-semibold">{c.label}</div><div className="font-mono text-[12px] text-muted">{c.code}{c.courseName ? ` · ${c.courseName}` : ""}</div></td>
                        <td className="px-5 py-3 text-right tabular-nums">{c.uses}{c.maxUses ? ` / ${c.maxUses}` : ""}</td>
                        <td className="px-5 py-3 text-right tabular-nums">{c.activeStudents}</td>
                        <td className="px-5 py-3">{c.expiresAt ? fmtDate(c.expiresAt) : "Never"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="border-t border-line px-5 py-3 text-[12px] text-muted">A code&apos;s use limit caps how many students it can bring in. Every student still needs a free place on the licence.</p>
          </Card>
        </div>
        <div className="space-y-6">
          {data.canRequest && <RequestForm data={data} onSent={() => mutate()} />}
          {data.requests.length > 0 && (
            <Card className="overflow-hidden">
              <h2 className="border-b border-line px-5 py-3 text-[15px] font-bold">Your requests</h2>
              <ul className="divide-y divide-line">
                {data.requests.map((r) => (
                  <li key={r.id} className="px-5 py-3 text-[14px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{r.seats} places</span>
                      <Badge tone={r.status === "open" ? "amber" : r.status === "done" ? "mint" : "coral"}>{r.status === "open" ? "Waiting" : r.status === "done" ? "Answered" : "Declined"}</Badge>
                    </div>
                    <div className="text-[12px] text-muted">{fmtDate(r.createdAt)}{r.requestedBy ? ` by ${r.requestedBy}` : ""}</div>
                    {r.response && <p className="mt-1 text-[13px]">Elimora: {r.response}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function StateBanner({ data }: { data: LicenceData }) {
  const tone = "mb-5 flex items-start gap-3 rounded-xl border px-4 py-3 text-[14px]";
  if (data.state === "active") {
    if (data.daysLeft != null && data.daysLeft <= 30) return <div className={`${tone} border-amber/40 bg-amber/10`}><CalendarClock className="mt-0.5 size-4 shrink-0" />Your licence ends on {fmtDate(data.endsOn)}. Ask for a renewal so classes aren&apos;t interrupted.</div>;
    return <div className={`${tone} border-mint bg-mint/40`}><BadgeCheck className="mt-0.5 size-4 shrink-0" />Your licence is in force until {fmtDate(data.endsOn)}.</div>;
  }
  if (data.state === "grace") return <div className={`${tone} border-coral/40 bg-coral/10`}><CalendarClock className="mt-0.5 size-4 shrink-0" />Your licence has ended. Students keep access until {fmtDate(data.graceUntil)}, but nobody new can join. Ask for a renewal to keep classes going.</div>;
  return <div className={`${tone} border-coral/40 bg-coral/10`}><CalendarClock className="mt-0.5 size-4 shrink-0" />{data.state === "none" ? "Your institution has no licence yet." : "Your licence has ended, so students can't open your courses."} Staff can still use this portal and export reports.{data.nextStarts ? ` A new licence starts on ${fmtDate(data.nextStarts)}.` : ""}</div>;
}

function RequestForm({ data, onSent }: { data: LicenceData; onSent: () => void }) {
  const waiting = data.requests.some((r) => r.status === "open");
  const [seats, setSeats] = useState(String(Math.max(data.seats.seats, data.seats.used + 10)));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  return (
    <Card className="p-5">
      <h2 className="text-[15px] font-bold">Ask for more places or a renewal</h2>
      <p className="mt-1 text-[13px] text-muted">Elimora&apos;s team reviews your request and replies by email. Nothing is charged here.</p>
      {waiting || sent ? (
        <p className="mt-4 rounded-xl bg-cream px-4 py-3 text-[14px]">Your request is with Elimora&apos;s team. You&apos;ll get an email when they answer.</p>
      ) : (
        <form className="mt-4 space-y-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr(null);
          try { await api("/api/institution/licence/requests", { method: "POST", body: { seats: Number(seats), message } }); setSent(true); onSent(); }
          catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
        }}>
          <label className="block"><Label hint="In total, for the next period">Student places needed</Label><Input type="number" min={1} max={100000} required value={seats} onChange={(e) => setSeats(e.target.value)} /></label>
          <label className="block"><Label hint="Optional">Note for Elimora</Label><Textarea rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Dates, programmes, anything we should know" /></label>
          {err && <ErrorNote>{err}</ErrorNote>}
          <Button type="submit" loading={busy} icon={<Send className="size-4" />}>Send request</Button>
        </form>
      )}
    </Card>
  );
}
