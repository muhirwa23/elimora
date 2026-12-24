"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Button, ErrorNote, Input, Label, Logo } from "@/components/ui";

/** Only same-site paths are allowed as a redirect target. */
function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/app";
  return next;
}

function BrandPanel() {
  return (
    <aside className="relative hidden overflow-hidden bg-ink p-10 text-paper lg:flex lg:flex-col lg:justify-between">
      <Link href="/" aria-label="Elimora home">
        <Logo light />
      </Link>
      <div className="max-w-md">
        <p className="font-hand text-[28px] leading-tight text-lime">Welcome back.</p>
        <h2 className="mt-3 text-[30px] font-extrabold leading-tight">Your class notes are waiting, and so is your tutor.</h2>
        <ul className="mt-6 space-y-2.5 text-[15px] text-paper/80">
          <li className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-lime" />Answers that point to the page they came from</li>
          <li className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-lime" />Flashcards that come back when you&apos;re about to forget</li>
          <li className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-lime" />Practice exams in the style of past papers</li>
        </ul>
      </div>
      <p className="text-[13px] text-paper/50">Made in Kigali for students and lecturers.</p>
      <svg aria-hidden className="pointer-events-none absolute -bottom-10 -right-10 w-80 opacity-20" viewBox="0 0 200 200" fill="none">
        <path d="M20 160h40c20 0 15-40 35-40h15c20 0 15-45 35-45h10c20 0 15-35 35-45" stroke="#d5f07b" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </aside>
  );
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linkError = params.get("error")
    ? "That link has expired or was already used. Sign in to get a new one."
    : params.get("reset") === "done" ? null : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter the email you signed up with.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      await api("/api/auth/sign-in/email", { body: { email: email.trim(), password, callbackURL: next } });
      router.push(next);
      router.refresh();
    } catch (err) {
      const e = err as ApiError;
      if (e.code === "EMAIL_NOT_VERIFIED") setError("Confirm your email first. We've sent you a new link.");
      else if (e.status === 401 || e.code === "INVALID_EMAIL_OR_PASSWORD") setError("That email and password don't match. Check them, or reset your password.");
      else if (e.code === "BANNED_USER") setError("This account has been suspended. Contact Elimora support.");
      else setError(e.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label className="block">
        <Label>Email</Label>
        <Input type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@school.rw" autoFocus />
      </label>
      <label className="block">
        <Label>Password</Label>
        <div className="relative">
          <Input type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="pr-11" />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute inset-y-0 right-1 my-auto grid size-9 place-items-center rounded-lg text-muted hover:bg-sage hover:text-ink"
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </label>
      {linkError && !error && <ErrorNote>{linkError}</ErrorNote>}
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" size="lg" loading={busy} className="w-full">
        Sign in
      </Button>
      <p className="text-center text-[14px]">
        <Link href="/forgot-password" className="font-semibold text-moss underline-offset-4 hover:underline">Forgot your password?</Link>
      </p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1fr_minmax(420px,44%)]">
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="lg:hidden">
          <Link href="/" aria-label="Elimora home">
            <Logo />
          </Link>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-[28px] font-extrabold">Sign in</h1>
          <p className="mb-7 mt-1 text-[15px] text-muted">
            New here?{" "}
            <Link href="/signup" className="font-semibold text-moss underline-offset-4 hover:underline">
              Create an account
            </Link>
          </p>
          <Suspense fallback={<div className="h-64" />}>
            <LoginForm />
          </Suspense>
        </div>
        <p className="text-center text-[12px] text-muted">Your school&apos;s data is kept private and used only to help you learn.</p>
      </main>
      <BrandPanel />
    </div>
  );
}
