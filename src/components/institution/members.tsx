"use client";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button } from "@/components/ui";

export interface MemberRow {
  id: string; userId: string; name: string; email: string; role: string; status: "active" | "suspended" | "deactivated";
  accessSource: string; joinedAt: string; joinedWithCode: string | null; codeLabel: string | null; birthYear: number | null;
  needsGuardianConsent: boolean; guardianConsentAt: string | null; lastActive: string | null;
}

export function StatusBadge({ status }: { status: string }) {
  return status === "active" ? <Badge tone="mint">Active</Badge> : status === "suspended" ? <Badge tone="amber">Suspended</Badge> : <Badge tone="coral">Closed</Badge>;
}

export function MemberActions({ m, onChange }: { m: MemberRow; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = async (status: string) => {
    if (status === "deactivated" && !confirm(`Close ${m.name}'s account at this institution? They lose access to its courses. You can re-activate it later.`)) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/institution/members/${m.id}`, { method: "PATCH", body: { status } });
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {m.status === "active" ? (
        <>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => set("suspended")}>Suspend</Button>
          <Button size="sm" variant="ghost" onClick={() => set("deactivated")}>Close</Button>
        </>
      ) : (
        <Button size="sm" variant="outline" loading={busy} onClick={() => set("active")}>Re-activate</Button>
      )}
      {err && <span className="w-full text-right text-[12px] text-coral" role="alert">{err}</span>}
    </span>
  );
}

