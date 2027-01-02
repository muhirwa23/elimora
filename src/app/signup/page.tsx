"use client";
import { mayBeUnderConsentAge } from "@/lib/age";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Building2, Eye, EyeOff } from "lucide-react";
import { api } from "@/lib/client/api";
import { AuthShell } from "@/components/AuthShell";
import { SocialSignIn } from "@/components/SocialSignIn";
import { Button, cn, ErrorNote, Input, Label } from "@/components/ui";

interface CodeInfo {
  institutionName: string;
  institutionKind: string;
  purpose: string;
  courseName: string | null;
  needsBirthYear: boolean;
}

/** A rough guide to a password's strength, shown as it is typed (the server only requires 8 characters). */
function strength(p: string): { score: 0 | 1 | 2 | 3; label: string } {
  if (!p) return { score: 0, label: "" };
  if (p.length < 8) return { score: 0, label: "Too short" };
  let s = 1;
  if (p.length >= 12) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p) && /[\d\W]/.test(p)) s++;
  const score = Math.min(3, s) as 1 | 2 | 3;
  return { score, label: ["", "Fair", "Good", "Strong"][score] };
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  const s = strength(value);
  return (
    <div>
      <label className="block">
        <Label hint="at least 8 characters">Password</Label>
        <div className="relative">
          <Input
            type={show ? "text" : "password"}
            autoComplete="new-password"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            minLength={8}
            className="pr-12"
            aria-describedby="password-strength"
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="absolute inset-y-0 right-0.5 my-auto grid size-11 place-items-center rounded-lg text-muted hover:bg-sage hover:text-ink"
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </label>
      {value && (
        <div id="password-strength" className="mt-1.5 flex items-center gap-2" aria-live="polite">
          <div className="grid flex-1 grid-cols-3 gap-1" aria-hidden>
            {[1, 2, 3].map((i) => (
              <span key={i} className={cn("h-1 rounded-full", s.score >= i ? (s.score === 1 ? "bg-amber" : "bg-moss") : "bg-line")} />
            ))}
          </div>
          <span className="w-16 text-right text-[12px] text-ink-3">{s.label}</span>
        </div>
      )}
    </div>
  );
}

function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  // A code in the link (from a school's invitation) is kept; everyone else is asked for one after confirming their email.
  const code = (params.get("code") || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);
  const [info, setInfo] = useState<{
    data: CodeInfo | null;
    error: string | null;
  } | null>(null);
  const [name, setName] = useState("");
  // An invitation link passes the invited address, the one the invitation can be accepted with. Visitors who
  // aren't signed in only see it partly hidden (dots in place of most letters), so then it's a reminder, not a filled-in field.
  const invited = (params.get("email") || "").trim().slice(0, 160);
  const invitedHidden = invited.includes("•");
  const invitedEmail = invited && !invitedHidden ? invited : "";
  const [email, setEmail] = useState(invitedEmail);
  const [password, setPassword] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thisYear = new Date().getFullYear();
  // With only a birth year, someone born 16 years back may still be 15 (see src/lib/age.ts).
  const maybeChild = birthYear.length === 4 && mayBeUnderConsentAge(Number(birthYear));

  useEffect(() => {
    if (code.length < 4) return;
    api<CodeInfo>(`/api/codes/${encodeURIComponent(code)}`)
      .then((data) => setInfo({ data, error: null }))
      .catch((err) => setInfo({ data: null, error: (err as Error).message }));
  }, [code]);
  // A code from the link is sent unless its lookup said it can't be used, so a slow or rate-limited lookup
  // never quietly turns a school sign-up into a personal one. The server checks the code again.
  const codeRefused = Boolean(info?.error) && !/too many/i.test(info?.error ?? "");
  const usesCode = Boolean(code) && !codeRefused;

  function validate(): string | null {
    if (name.trim().length < 2) return "Add your name.";
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return "Check your email address.";
    if (password.length < 8) return "Use at least 8 characters for your password.";
    if (usesCode && info?.data?.needsBirthYear && !birthYear) return "Add your year of birth. Schools need it to protect students under 16.";
    if (birthYear && (!/^\d{4}$/.test(birthYear) || Number(birthYear) < 1930 || Number(birthYear) > thisYear - 5)) return "Check your year of birth.";
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = validate();
    if (problem) return setError(problem);
    setError(null);
    setBusy(true);
    const common = { name: name.trim(), email: email.trim(), password };
    const next = params.get("next");
    const body = usesCode
      ? {
          mode: "code",
          code,
          ...(birthYear ? { birthYear: Number(birthYear) } : {}),
          ...common,
        }
      : { mode: "personal", ...common };
    try {
      await api("/api/register", {
        body: { ...body, ...(next ? { next } : {}) },
      });
      router.push(`/check-email?email=${encodeURIComponent(email.trim())}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  // Google or Microsoft: an invitation or other same-site page to go back to, and the school code from the link.
  const rawNext = params.get("next");
  const socialNext = rawNext && /^\/(?![\/\\])[\w\-\/?=&.%]*$/.test(rawNext) ? rawNext : "/app";
  return (
    <>
      <SocialSignIn next={socialNext} back={`/login?next=${encodeURIComponent(socialNext)}`} code={usesCode ? code : undefined} divider="or with your email" />
      <form onSubmit={submit} className="space-y-4" noValidate>
        {code && info?.data && (
          <p className="rounded-xl bg-mint/40 px-3 py-2.5 text-[13.5px]" role="status">
            You&apos;ll join <strong>{info.data.institutionName}</strong>
            {info.data.courseName ? (
              <>
                {" "}
                in <strong>{info.data.courseName}</strong>
              </>
            ) : null}{" "}
            after you confirm your email.
          </p>
        )}
        {code && info?.error && (
          <p className="rounded-xl bg-coral/10 px-3 py-2.5 text-[13.5px] text-coral" role="alert">
            The code in your link didn&apos;t work: {info.error} You can still create your account and add a code afterwards.
          </p>
        )}
        <label className="block">
          <Label>Your name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} autoFocus />
        </label>
        <label className="block">
          <Label>Email</Label>
          <Input
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            maxLength={160}
            placeholder="you@example.com"
            readOnly={Boolean(invitedEmail)}
            aria-describedby={invited ? "email-invited" : undefined}
            className={invitedEmail ? "bg-cream text-ink-2" : undefined}
          />
          {invitedEmail && (
            <span id="email-invited" className="mt-1 block text-[12.5px] text-ink-3">
              This is the address your invitation was sent to.
            </span>
          )}
          {invitedHidden && (
            <span id="email-invited" className="mt-1 block text-[12.5px] text-ink-3">
              Use the address your invitation was sent to: {invited}
            </span>
          )}
        </label>
        <PasswordField value={password} onChange={setPassword} />

        {usesCode && (info?.data?.needsBirthYear || birthYear) && (
          <div>
            <label className="block">
              <Label>Year of birth</Label>
              <Input
                inputMode="numeric"
                placeholder={String(thisYear - 17)}
                value={birthYear}
                onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, "").slice(0, 4))}
                autoComplete="bday-year"
              />
            </label>
            <p className={cn("mt-1.5 text-[12px]", maybeChild ? "rounded-lg bg-amber/15 px-2.5 py-1.5 text-[#7a4a1d]" : "text-muted")}>
              {maybeChild
                ? "You can join and read your course material now. Your school records a parent's or guardian's consent before the AI tutor opens for you."
                : "Students under 16 need a parent's or guardian's consent, recorded by their school, before using the AI tutor."}
            </p>
          </div>
        )}

        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" size="lg" loading={busy} className="w-full">
          Create my account
        </Button>
        <p className="text-center text-[12.5px] text-ink-3">
          We&apos;ll email you a link to confirm your address. Then you can add an enrollment code from your school or organisation, or carry on by yourself.
        </p>
      </form>
      {/* Someone arriving from an invitation or another page is already on their way somewhere. */}
      {!params.get("next") && (
        <Link
          href="/organisations"
          className="mt-6 flex items-start gap-3 rounded-2xl border border-line bg-cream/60 px-4 py-3 text-[13.5px] text-ink-3 hover:border-ink/25"
        >
          <Building2 className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
          <span>
            Buying Algojua for a school, university or programme? <span className="font-semibold text-moss">Request access for your organisation</span>
          </span>
        </Link>
      )}
    </>
  );
}

export default function SignupPage() {
  return (
    <AuthShell
      title="Create your account"
      subtitle={
        <>
          Already have one?{" "}
          <Link href="/login" className="font-semibold text-moss underline-offset-4 hover:underline">
            Sign in
          </Link>
        </>
      }
      copy={{
        kicker: "Upload once, learn all term.",
        heading: "A tutor that learns from your notes, and learns about you.",
        points: [
          "Answers that point to the page they came from",
          "Lessons on a whiteboard, with labs to try it yourself",
          "Practice that comes back to what you got wrong",
        ],
      }}
    >
      <Suspense fallback={<div className="h-96" />}>
        <SignupForm />
      </Suspense>
    </AuthShell>
  );
}
