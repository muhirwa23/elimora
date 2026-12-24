"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { InstitutionAuthFrame } from "@/components/institution/AuthFrame";
import { Button, ErrorNote, Input, Label, Segmented } from "@/components/ui";

type Kind = "university" | "school" | "organisation" | "programme";
const KINDS: { value: Kind; label: string }[] = [
  { value: "university", label: "University" },
  { value: "school", label: "Secondary school" },
  { value: "organisation", label: "Training organisation" },
  { value: "programme", label: "Sponsored programme" },
];

export default function InstitutionSignupPage() {
  const router = useRouter();
  const [institutionName, setInstitutionName] = useState("");
  const [kind, setKind] = useState<Kind>("university");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (institutionName.trim().length < 2) return setError("Add the institution's name.");
    if (name.trim().length < 2) return setError("Add your name.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Check your work email address.");
    if (password.length < 8) return setError("Use at least 8 characters for your password.");
    setError(null);
    setBusy(true);
    try {
      await api("/api/register", {
        body: { mode: "institution", institutionName: institutionName.trim(), kind, name: name.trim(), email: email.trim(), password, next: "/institution" },
      });
      router.push(`/check-email?email=${encodeURIComponent(email.trim())}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <InstitutionAuthFrame
      title="Set up your institution"
      subtitle={<>Already set up? <Link href="/institution/login" className="font-semibold text-moss underline-offset-4 hover:underline">Sign in to the institution portal</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <label className="block">
          <Label>Institution name</Label>
          <Input value={institutionName} onChange={(e) => setInstitutionName(e.target.value)} placeholder="e.g. Hillside Academy" maxLength={120} autoComplete="organization" />
        </label>
        <div>
          <Label>Type</Label>
          <Segmented<Kind> value={kind} onChange={setKind} options={KINDS} />
        </div>
        <label className="block">
          <Label>Your name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
        </label>
        <label className="block">
          <Label>Work email</Label>
          <Input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={160} />
        </label>
        <label className="block">
          <Label hint="at least 8 characters">Password</Label>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" size="lg" loading={busy} className="w-full">Create institution account</Button>
        <p className="text-[12px] text-muted">You become the institution&apos;s owner. New institutions start with a 60-day trial for 50 students.</p>
      </form>
    </InstitutionAuthFrame>
  );
}
