"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Button, ErrorNote, Input, Label } from "@/components/ui";
import { AuthShell } from "@/components/AuthShell";
import { SocialSignIn } from "@/components/SocialSignIn";
import { socialErrorMessage } from "@/lib/identity/social-errors";

/** Only same-site paths are allowed as a redirect target (no "//", backslashes or control characters). */
function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(next) || /^\/[\/\s%]/.test(next)) return "/app";
  try {
    const u = new URL(next, "https://algojua.invalid");
    return u.origin === "https://algojua.invalid" ? `${u.pathname}${u.search}${u.hash}` : "/app";
  } catch {
    return "/app";
  }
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
  // Back from Google or Microsoft with an error (sso=1), or from an email link that had expired.
  const linkError = params.get("error")
    ? params.get("sso") ? socialErrorMessage(params.get("error")) : "That link has expired or was already used. Sign in to get a new one."
    : null;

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
      else if (e.code === "BANNED_USER") setError("This account has been suspended. Contact Algojua support.");
      else setError(e.message);
      setBusy(false);
    }
  }

  return (
    <>
    <SocialSignIn next={next} back={`/login?next=${encodeURIComponent(next)}`} divider="or with your email" />
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label className="block">
        <Label>Email</Label>
        <Input type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
      </label>
      <label className="block">
        <Label>Password</Label>
        <div className="relative">
          <Input type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="pr-12" />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute inset-y-0 right-0.5 my-auto grid size-11 place-items-center rounded-lg text-muted hover:bg-sage hover:text-ink"
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </label>
      <p className="-mt-2 text-right text-[13px]">
        <Link href="/forgot-password" className="inline-block py-2.5 font-semibold text-moss underline-offset-4 hover:underline">Forgot your password?</Link>
      </p>
      {linkError && !error && <ErrorNote>{linkError}</ErrorNote>}
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" size="lg" loading={busy} className="w-full">
        Sign in
      </Button>
    </form>
    </>
  );
}

export default function LoginPage() {
  return (
    <AuthShell
      title="Welcome back"
      subtitle={
        <>
          New to Algojua?{" "}
          <Link href="/signup" className="font-semibold text-moss underline-offset-4 hover:underline">
            Create an account
          </Link>
        </>
      }
      copy={{
        kicker: "Welcome back.",
        heading: "Your class notes are waiting, and so is your tutor.",
        points: ["Answers that point to the page they came from", "Flashcards that come back when you're about to forget", "Practice exams in the style of past papers"],
      }}
    >
      <Suspense fallback={<div className="h-64" />}>
        <LoginForm />
      </Suspense>
      <p className="mt-6 rounded-2xl border border-line bg-cream/60 px-4 py-3 text-center text-[13px] text-ink-3">
        Running Algojua for an organisation?{" "}
        <Link href="/institution/login" className="font-semibold text-moss underline-offset-4 hover:underline">
          Sign in to the organisation portal
        </Link>
      </p>
    </AuthShell>
  );
}
