"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { fmtDate } from "@/lib/client/institution";
import { Meter } from "@/components/institution/charts";
import { Badge, Card, Input, Segmented, Spinner } from "@/components/ui";
import { STATE_BADGE } from "@/components/platform";

interface Row {
  id: string; name: string; kind: string; status: "active" | "suspended"; createdAt: string; activeStudents: number; activeStaff: number;
  seats: number; licenceEnds: string | null; licenceState: "active" | "grace" | "ended" | "none"; openRequests: number; active7: number;
}
type Filter = "all" | "requests" | "attention" | "suspended";

export default function PlatformHome() {
  const { data } = useApi<{ institutions: Row[] }>("/api/platform/institutions");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [now] = useState(() => Date.now());
  const rows = useMemo(() => (data?.institutions ?? []).filter((i) => {
    if (q.trim() && !i.name.toLowerCase().includes(q.trim().toLowerCase())) return false;
    if (filter === "requests") return i.openRequests > 0;
    if (filter === "suspended") return i.status === "suspended";
    if (filter === "attention") return i.licenceState !== "active" || (i.seats > 0 && i.activeStudents / i.seats >= 0.9)
      || (!!i.licenceEnds && Date.parse(i.licenceEnds) - now < 30 * 864e5);
    return true;
  }), [data, q, filter, now]);
  if (!data) return <Spinner />;
  return (
    <div className="animate-fade-in">
      <h1 className="text-[26px] font-extrabold">Institutions</h1>
      <p className="mb-5 text-[14px] text-muted">Every institution on Elimora, its licence and how many places it uses.</p>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search institutions" aria-label="Search institutions" className="pl-9" />
          </div>
          <Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "requests", label: "Requests" }, { value: "attention", label: "Needs attention" }, { value: "suspended", label: "Paused" }]} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-[14px]">
            <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5 font-semibold">Institution</th><th className="px-4 py-2.5 font-semibold">Licence</th><th className="px-4 py-2.5 font-semibold">Places used</th><th className="px-4 py-2.5 text-right font-semibold">Staff</th><th className="px-4 py-2.5 text-right font-semibold">Active this week</th><th className="px-4 py-2.5 font-semibold">Requests</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((i) => (
                <tr key={i.id} className="hover:bg-cream/40">
                  <td className="px-4 py-3">
                    <Link href={`/platform/institutions/${i.id}`} className="font-semibold hover:underline">{i.name}</Link>
                    <div className="text-[12px] text-muted"><span className="capitalize">{i.kind}</span> · since {fmtDate(i.createdAt)} {i.status === "suspended" && <Badge tone="coral">Paused</Badge>}</div>
                  </td>
                  <td className="px-4 py-3"><Badge tone={STATE_BADGE[i.licenceState].tone}>{STATE_BADGE[i.licenceState].label}</Badge><div className="mt-0.5 text-[12px] text-muted">{i.licenceEnds ? `until ${fmtDate(i.licenceEnds)}` : ""}</div></td>
                  <td className="w-52 px-4 py-3"><div className="flex items-center gap-2"><Meter className="flex-1" value={i.activeStudents} max={Math.max(i.seats, 1)} /><span className="text-[13px] tabular-nums">{i.activeStudents}/{i.seats}</span></div></td>
                  <td className="px-4 py-3 text-right tabular-nums">{i.activeStaff}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{i.active7}</td>
                  <td className="px-4 py-3">{i.openRequests ? <Badge tone="lime">{i.openRequests} waiting</Badge> : <span className="text-muted">—</span>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">No institutions match.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
