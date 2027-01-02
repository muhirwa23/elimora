"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api, ApiError } from "@/lib/client/api";
import { InstitutionAuthFrame } from "@/components/institution/AuthFrame";
import { SocialSignIn } from "@/components/SocialSignIn";
import { socialErrorMessage } from "@/lib/identity/social-errors";
import { Button, ErrorNote, Input, Label } from "@/components/ui";

function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/institution";
  return next;
}

function Form() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notStaff, setNotStaff] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotStaff(false);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter your work email.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      await api("/api/auth/sign-in/email", { body: { email: email.trim(), password } });
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.code === "EMAIL_NOT_VERIFIED" ? "Confirm your email first. We've sent you a new link."
        : e2.status === 401 ? "That email and password don't match." : e2.message);
      setBusy(false);
      return;
    }
    // Same identity as the learner portal; this page only admits people with a staff role somewhere.
    try {
      await api("/api/institution/overview");
      router.push(next.startsWith("/institution") || next.startsWith("/invite") ? next : "/institution");
      router.refresh();
    } catch {
      setNotStaff(true);
      setBusy(false);
    }
  }

  const ssoError = params.get("sso") && params.get("error") ? socialErrorMessage(params.get("error")) : null;
  return (
    <>
    <SocialSignIn next={next.startsWith("/institution") || next.startsWith("/invite") ? next : "/institution"} back={`/institution/login?next=${encodeURIComponent(next)}`} divider="or with your work email" />
    {ssoError && <ErrorNote>{ssoError}</ErrorNote>}
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label className="block">
        <Label>Work email</Label>
        <Input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
      </label>
      <label className="block">
        <Label>Password</Label>
        <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <ErrorNote>{error}</ErrorNote>
      {notStaff && (
        <div className="rounded-xl bg-amber/15 px-3 py-2.5 text-[14px] text-[#7a4a1d]" role="alert">
          You&apos;re signed in, but this account has no staff role at any institution.{" "}
          <Link href="/app" className="font-semibold underline">Open your learning space</Link> instead, or ask your organisation to invite you.
        </div>
      )}
      <Button type="submit" size="lg" loading={busy} className="w-full">Sign in to the portal</Button>
      <p className="text-center text-[14px]">
        <Link href="/forgot-password" className="font-semibold text-moss underline-offset-4 hover:underline">Forgot your password?</Link>
      </p>
    </form>
    </>
  );
}

export default function InstitutionLoginPage() {
  return (
    <InstitutionAuthFrame
      title="Organisation portal"
      subtitle={<>For administrators, teachers and staff. New organisation? <Link href="/organisations" className="font-semibold text-moss underline-offset-4 hover:underline">Request access</Link></>}
    >
      <Suspense fallback={<div className="h-64" />}>
        <Form />
      </Suspense>
    </InstitutionAuthFrame>
  );
}
