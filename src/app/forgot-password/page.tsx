"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { AuthCard } from "@/components/AuthCard";
import { Button, ErrorNote, Input, Label } from "@/components/ui";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  return (
    <AuthCard title="Reset your password" footer={<Link href="/login" className="font-semibold text-moss hover:underline">Back to sign in</Link>}>
      {state === "sent" ? (
        <p role="status">If an account uses <strong className="text-ink">{email}</strong>, a reset link is on its way. It works once and expires in one hour.</p>
      ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter the email you signed up with.");
            setState("busy");
            try {
              await api("/api/auth/request-password-reset", { body: { email: email.trim(), redirectTo: "/reset-password" } });
              setState("sent");
            } catch (err) {
              setError((err as Error).message);
              setState("idle");
            }
          }}
        >
          <p>Enter your email and we&apos;ll send you a link to choose a new password.</p>
          <label className="block">
            <Label>Email</Label>
            <Input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </label>
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" loading={state === "busy"} className="w-full">Send reset link</Button>
        </form>
      )}
    </AuthCard>
  );
}
