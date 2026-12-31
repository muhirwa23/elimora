"use client";
import { useState } from "react";
import { mutate as globalMutate } from "swr";
import { Check, Download, KeyRound, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { api, useMe, type ApiError, type Me } from "@/lib/client/api";
import { clearOfflineData, leaveDevice } from "@/lib/client/offline";
import { Badge, Button, Card, cn, ErrorNote, Input, Label, Modal, Spinner } from "@/components/ui";
import { CardHead } from "@/components/settings-cards";
import Link from "next/link";


const ACCESS_LABEL: Record<string, string> = {
  owner: "Created the institution", invitation: "Invited", org_code: "Joined with a code",
  sponsored_code: "Joined a programme with a code", admin_created: "Added by the institution",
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
        <p className="rounded-xl bg-cream/80 px-3.5 py-3 text-[14px] text-muted">You study on your own. Join a school, university or programme with Join with a code on your home page.</p>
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

function PrivacyCard({ me, institutions }: { me: Me; institutions: string[] }) {
  const points = [
    "Your own library is private: nobody at an institution can open it.",
    institutions.length
      ? `Staff at ${institutions.join(" and ")} see your progress in their courses, never your personal library.`
      : "You don't belong to an institution, so no school or university sees your activity.",
    "The lecturer of a course can read the questions you ask the tutor in that course.",
    "Your name and email are never sent to the AI model, only your question and the passages of material it needs.",
    "For students under 16, a parent or guardian's consent is recorded before the AI tutor opens.",
  ];
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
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
      <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
        <Button
          variant="outline"
          className="h-11"
          icon={<Download className="size-4" />}
          loading={downloading}
          onClick={async () => {
            setDownloading(true);
            setDownloadError(null);
            try {
              await downloadMyData();
            } catch (err) {
              setDownloadError((err as Error).message);
            }
            setDownloading(false);
          }}
        >
          Download my data
        </Button>
        <Button variant="ghost" className="h-11 text-[#a8391f] hover:bg-coral/10" icon={<Trash2 className="size-4" />} onClick={() => setDeleting(true)}>
          Delete my account
        </Button>
      </div>
      <p className="mt-2 text-[12px] text-muted">The download is a JSON file with your profile, chats, answers, scores and what the tutor remembers about you.</p>
      <Link href="/privacy" className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-moss underline">Read the full privacy notice</Link>
      {downloadError && <div className="mt-3"><ErrorNote>{downloadError}</ErrorNote></div>}
      <DeleteAccountModal open={deleting} onClose={() => setDeleting(false)} email={me.user.email} />
    </Card>
  );
}

/** Fetches the export and saves it, so a refusal (too many downloads, signed out) shows as a message, not a broken file. */
async function downloadMyData() {
  const res = await fetch("/api/me/export", { credentials: "same-origin" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 401) throw new Error("Please sign in again, then download your data.");
    throw new Error(body.error || "The download didn't work. Please try again.");
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "algojua-my-data.json";
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function DeleteAccountModal({ open, onClose, email }: { open: boolean; onClose: () => void; email: string }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; reauth?: boolean } | null>(null);
  const matches = typed.trim().toLowerCase() === email.toLowerCase();
  const close = () => {
    if (busy) return;
    setTyped("");
    setError(null);
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title="Delete your account?">
      <div className="space-y-3 text-[14px]">
        <div>
          <h3 className="mb-1 font-bold">Deleted for good</h3>
          <p className="text-ink-2">Your profile and sign-in, your own library and its files, your chats, answers and scores, what the tutor remembers about you, your highlights, and your place in every course and organisation.</p>
        </div>
        <div>
          <h3 className="mb-1 font-bold">What stays</h3>
          <p className="text-ink-2">Courses belong to your school or university, so they stay. Course material you uploaded as a lecturer stays in the course, with your name removed from it. The organisation&apos;s records keep that an account left, without your name or email.</p>
        </div>
        <p className="rounded-xl bg-cream/80 px-3.5 py-2.5 text-ink-2">This can&apos;t be undone. Download your data first if you want a copy.</p>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!matches) return setError({ text: "Type your email exactly as it is shown." });
            setBusy(true);
            setError(null);
            try {
              await api("/api/me/account/delete", { body: { confirm: typed.trim() } });
              // Nothing of a deleted account stays on this device.
              clearOfflineData();
              // A full page load on purpose: the account is gone, so every cached screen should be dropped.
              location.href = "/";
              return;
            } catch (err) {
              const e2 = err as ApiError;
              setError({ text: e2.message, reauth: e2.code === "reauth_required" });
            }
            setBusy(false);
          }}
        >
          <label className="block">
            <Label>Type <span className="font-bold text-ink">{email}</span> to confirm</Label>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} inputMode="email" />
          </label>
          {error && <ErrorNote>{error.text}</ErrorNote>}
          {error?.reauth && (
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full"
              onClick={async () => {
                await leaveDevice();
                await api("/api/auth/sign-out", { body: {} }).catch(() => {});
                location.href = `/login?next=${encodeURIComponent("/app/settings")}`;
              }}
            >
              Sign in again
            </Button>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="h-11" onClick={close} disabled={busy}>Keep my account</Button>
            <Button type="submit" variant="danger" className="h-11" loading={busy} disabled={!matches}>Delete my account for good</Button>
          </div>
        </form>
      </div>
    </Modal>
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
      <PrivacyCard me={me} institutions={me.memberships.filter((m) => m.status === "active" && m.role === "student").map((m) => m.institutionName)} />
    </div>
  );
}
