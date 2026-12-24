"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api } from "@/lib/client/api";
import { AuthCard } from "@/components/AuthCard";
import { Button, ErrorNote, Input, Label } from "@/components/ui";

function Body() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get("token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!token || params.get("error")) {
    return (
      <AuthCard title="This link doesn't work any more">
        <p>Reset links work once and expire after an hour.</p>
        <Link href="/forgot-password" className="font-semibold text-moss hover:underline">Send a new link</Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password">
      <form
        className="space-y-4"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          if (password.length < 8) return setError("Use at least 8 characters.");
          if (password !== confirm) return setError("The two passwords don't match.");
          setBusy(true);
          try {
            await api("/api/auth/reset-password", { body: { newPassword: password, token } });
            router.push("/login?reset=done");
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label className="block">
          <Label hint="at least 8 characters">New password</Label>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </label>
        <label className="block">
          <Label>Type it again</Label>
          <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" loading={busy} className="w-full">Save password</Button>
        <p className="text-[13px] text-muted">You&apos;ll be signed out on your other devices.</p>
      </form>
    </AuthCard>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><Body /></Suspense>;
}
