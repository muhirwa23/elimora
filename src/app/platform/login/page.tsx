"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Button, Card, ErrorNote, Input, Label, Logo } from "@/components/ui";

function Form() {
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get("next");
  const next = raw && raw.startsWith("/platform") && !raw.startsWith("//") ? raw : "/platform";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) return setError("Enter your email and password.");
    setBusy(true);
    try {
      await api("/api/auth/sign-in/email", { body: { email: email.trim(), password } });
      await api("/api/platform/institutions");
      router.push(next);
      router.refresh();
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.status === 404 ? "This account doesn't have Elimora team access." : e2.status === 401 ? "That email and password don't match." : e2.message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label className="block"><Label>Email</Label><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
      <label className="block"><Label>Password</Label><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button type="submit" loading={busy} className="w-full">Sign in to the console</Button>
    </form>
  );
}

export default function PlatformLogin() {
  return (
    <main className="grid min-h-screen place-items-center bg-ink px-4">
      <Card className="w-full max-w-sm p-7">
        <div className="mb-6 flex items-center gap-2"><Logo /><span className="rounded-md bg-ink px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-lime">Team console</span></div>
        <h1 className="flex items-center gap-2 text-[22px] font-extrabold"><ShieldCheck className="size-5 text-moss" /> Elimora team sign-in</h1>
        <p className="mb-6 mt-1 text-[14px] text-muted">For Elimora staff who manage institutions and licences.</p>
        <Suspense><Form /></Suspense>
      </Card>
    </main>
  );
}
