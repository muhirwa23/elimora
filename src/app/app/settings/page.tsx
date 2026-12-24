"use client";
import { useState, type ReactNode } from "react";
import { mutate as globalMutate } from "swr";
import { Check, Copy, Cpu, KeyRound, Plus, ShieldCheck, Trash2, UserRound, Users } from "lucide-react";
import { api, useApi, useMe, type Me } from "@/lib/client/api";
import { Badge, Button, Card, cn, ErrorNote, Input, Label, Spinner } from "@/components/ui";
import { CardHead } from "@/components/settings-cards";
import Link from "next/link";


const ACCESS_LABEL: Record<string, string> = {
  owner: "Created the institution", invitation: "Invited", org_code: "Joined with a code",
  sponsored_code: "Sponsored place", admin_created: "Added by the institution",
};

function AccountCard({ me }: { me: Me }) {
  const [name, setName] = useState(me.user.name);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<UserRound className="size-5" />} title="Your account">
        Signed in as {me.user.email}. {me.user.plan === "free" ? "You're on the free personal plan." : null}
      </CardHead>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim().length < 2) return setError("Add your name.");
          setSaving(true);
          setError(null);
          try {
            await api("/api/auth/update-user", { body: { name: name.trim() } });
            await globalMutate("/api/me");
            setSaved(true);
          } catch (err) {
            setError((err as Error).message);
          }
          setSaving(false);
        }}
      >
        <label className="block min-w-48 flex-1">
          <Label>Name</Label>
          <Input value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} maxLength={80} autoComplete="name" />
        </label>
        <Button type="submit" variant="outline" loading={saving} disabled={name.trim() === me.user.name}>{saved ? "Saved" : "Save"}</Button>
      </form>
      <ErrorNote>{error}</ErrorNote>
      <h3 className="mb-2 mt-5 text-[13px] font-bold text-ink-3">Institutions</h3>
      {me.memberships.length === 0 ? (
        <p className="rounded-xl bg-cream/80 px-3.5 py-3 text-[14px] text-muted">You study on your own. Join a school, university or sponsored programme with a code from your home page.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
          {me.memberships.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-3">
              <div className="min-w-0 flex-1 basis-48">
                <div className="truncate text-[14px] font-semibold">{m.institutionName}</div>
                <div className="truncate text-[12px] text-muted">{m.roleLabel} · {ACCESS_LABEL[m.accessSource] ?? m.accessSource}</div>
              </div>
              {m.status === "active" ? <Badge tone="mint">Active</Badge> : <Badge tone="amber">{m.status === "institution_suspended" ? "Institution paused" : m.status === "licence_ended" ? "Licence ended" : m.status === "suspended" ? "Suspended" : "Closed"}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PasswordCard() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<KeyRound className="size-5" />} title="Password">Changing it signs you out on your other devices.</CardHead>
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next.length < 8) return setMsg({ ok: false, text: "Use at least 8 characters for the new password." });
          setBusy(true);
          setMsg(null);
          try {
            await api("/api/auth/change-password", { body: { currentPassword: current, newPassword: next, revokeOtherSessions: true } });
            setCurrent("");
            setNext("");
            setMsg({ ok: true, text: "Password changed." });
          } catch (err) {
            const t = (err as Error).message;
            setMsg({ ok: false, text: /invalid password/i.test(t) ? "Your current password isn't right." : t });
          }
          setBusy(false);
        }}
      >
        <label className="block">
          <Label>Current password</Label>
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label className="block">
          <Label>New password</Label>
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <Button type="submit" variant="outline" loading={busy}>Change</Button>
      </form>
      {msg && <p className={cn("mt-3 rounded-xl px-3 py-2 text-sm", msg.ok ? "bg-mint/40 text-ink" : "bg-coral/10 text-coral")} role="status">{msg.text}</p>}
    </Card>
  );
}

function PrivacyCard({ institutions }: { institutions: string[] }) {
  const points = [
    "Your own library is private: nobody at an institution can open it.",
    institutions.length
      ? `Staff at ${institutions.join(" and ")} see your progress in their courses, never your personal library.`
      : "You don't belong to an institution, so no school or university sees your activity.",
    "Your name and email are never sent to the AI model, only your question and the passages of material it needs.",
    "For students under 16, a parent or guardian's consent is recorded before the AI tutor opens.",
  ];
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<ShieldCheck className="size-5" />} title="Data and privacy" />
      <ul className="space-y-2">
        {points.map((p) => (
          <li key={p} className="flex gap-2.5 text-[14px]">
            <Check className="mt-0.5 size-4 shrink-0 text-moss" />
            {p}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function SettingsPage() {
  const { data: me } = useMe();
  if (!me) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-5">
      <header className="mb-2">
        <h1 className="text-[28px] font-extrabold">Account</h1>
      </header>
      {me.hasStaffRole && (
        <Link href="/institution" className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-ink px-4 py-3.5 text-paper">
          <span>
            <span className="block text-[15px] font-bold">Institution portal</span>
            <span className="block text-[13px] text-paper/70">People, courses, codes, licence and the AI model are managed there.</span>
          </span>
          <span className="rounded-lg bg-lime px-3 py-1.5 text-[13px] font-bold text-ink">Open</span>
        </Link>
      )}
      <AccountCard me={me} />
      <PasswordCard />
      <PrivacyCard institutions={me.memberships.filter((m) => m.status === "active" && m.role === "student").map((m) => m.institutionName)} />
    </div>
  );
}
