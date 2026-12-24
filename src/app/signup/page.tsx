"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { Building2, Eye, EyeOff, KeyRound, UserRound } from "lucide-react";
import { api } from "@/lib/client/api";
import { Button, cn, ErrorNote, Input, Label, Logo, Segmented } from "@/components/ui";

type Mode = "institution" | "join" | "personal";

const MODES: { value: Mode; title: string; text: string; icon: ReactNode }[] = [
  { value: "institution", title: "My school or university", text: "Set up Elimora for your institution. You'll be its admin.", icon: <Building2 className="size-5" /> },
  { value: "join", title: "Join with a code", text: "Got a code from a lecturer or your admin? Use it here.", icon: <KeyRound className="size-5" /> },
  { value: "personal", title: "Just me", text: "Study on your own with your own books and notes.", icon: <UserRound className="size-5" /> },
];

function BrandPanel() {
  return (
    <aside className="relative hidden overflow-hidden bg-ink p-10 text-paper lg:flex lg:flex-col lg:justify-between">
      <Link href="/" aria-label="Elimora home">
        <Logo light />
      </Link>
      <div className="max-w-md">
        <p className="font-hand text-[28px] leading-tight text-lime">Upload once, learn all term.</p>
        <h2 className="mt-3 text-[30px] font-extrabold leading-tight">Lecturers share their notes. Every student gets a tutor that knows them.</h2>
        <ol className="mt-6 space-y-3 text-[15px] text-paper/80">
          {["Create your school or join a class", "Add notes, slides and past papers", "Ask, practise and revise from your own material"].map((t, i) => (
            <li key={t} className="flex items-start gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-lime text-[12px] font-bold text-ink">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>
      </div>
      <p className="text-[13px] text-paper/50">Made in Kigali for students and lecturers.</p>
      <svg aria-hidden className="pointer-events-none absolute -bottom-10 -right-10 w-80 opacity-20" viewBox="0 0 200 200" fill="none">
        <path d="M20 160h40c20 0 15-40 35-40h15c20 0 15-45 35-45h10c20 0 15-35 35-45" stroke="#d5f07b" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </aside>
  );
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <label className="block">
      <Label hint="at least 8 characters">Password</Label>
      <div className="relative">
        <Input type={show ? "text" : "password"} autoComplete="new-password" value={value} onChange={(e) => onChange(e.target.value)} minLength={8} className="pr-11" />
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
  );
}

function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const presetCode = (params.get("code") || "").toUpperCase().slice(0, 12);
  const [mode, setMode] = useState<Mode>(presetCode ? "join" : "institution");
  const [institutionName, setInstitutionName] = useState("");
  const [kind, setKind] = useState<"university" | "school">("university");
  const [code, setCode] = useState(presetCode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const thisYear = new Date().getFullYear();
  const age = birthYear.length === 4 ? thisYear - Number(birthYear) : null;

  function validate(): string | null {
    if (mode === "institution" && institutionName.trim().length < 2) return "Add the name of your school or university.";
    if (mode === "join" && code.trim().length < 4) return "Enter the code you were given.";
    if (name.trim().length < 2) return "Add your name.";
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return "Enter a valid email address.";
    if (password.length < 8) return "Use at least 8 characters for your password.";
    if (mode === "join" && birthYear && (!/^\d{4}$/.test(birthYear) || Number(birthYear) < 1930 || Number(birthYear) > thisYear)) return "Check your year of birth.";
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = validate();
    setError(problem);
    if (problem) return;
    const common = { name: name.trim(), email: email.trim(), password };
    const body =
      mode === "institution"
        ? { mode, institutionName: institutionName.trim(), kind, ...common }
        : mode === "join"
          ? { mode, code: code.trim().toUpperCase(), ...(birthYear ? { birthYear: Number(birthYear) } : {}), ...common }
          : { mode, ...common };
    setBusy(true);
    try {
      await api("/api/register", { body: { ...body, mode: body.mode === "join" ? "code" : body.mode } });
      router.push(`/check-email?email=${encodeURIComponent(email.trim())}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <fieldset>
        <legend className="mb-2 text-[13px] font-semibold text-ink-3">How will you use Elimora?</legend>
        <div className="grid gap-2" role="radiogroup">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={mode === m.value}
              onClick={() => {
                setMode(m.value);
                setError(null);
              }}
              className={cn(
                "flex items-start gap-3 rounded-2xl border p-3.5 text-left transition",
                mode === m.value ? "border-ink bg-sage/60 ring-2 ring-ink/10" : "border-line bg-paper hover:border-ink/30",
              )}
            >
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", mode === m.value ? "bg-ink text-lime" : "bg-sage text-moss")}>{m.icon}</span>
              <span className="min-w-0">
                <span className="block text-[15px] font-bold">{m.title}</span>
                <span className="block text-[13px] text-muted">{m.text}</span>
              </span>
            </button>
          ))}
        </div>
      </fieldset>

      {mode === "institution" && (
        <div className="space-y-4">
          <label className="block">
            <Label>Name of your institution</Label>
            <Input value={institutionName} onChange={(e) => setInstitutionName(e.target.value)} placeholder="e.g. Hillside Academy" maxLength={120} autoComplete="organization" />
          </label>
          <div>
            <Label>It&apos;s a</Label>
            <Segmented<"university" | "school">
              value={kind}
              onChange={setKind}
              options={[
                { value: "university", label: "University" },
                { value: "school", label: "Secondary school" },
              ]}
            />
          </div>
        </div>
      )}

      {mode === "join" && (
        <div className="space-y-2">
          <label className="block">
            <Label>Code</Label>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ""))}
              placeholder="e.g. K7M2QX"
              maxLength={12}
              autoCapitalize="characters"
              autoComplete="off"
              className="font-display text-[17px] font-bold tracking-[0.18em]"
            />
          </label>
          <p className="text-[12px] text-muted">Use the enrollment code from your school, university or sponsor. Staff accounts are created by invitation from the institution.</p>
        </div>
      )}

      <label className="block">
        <Label>Your name</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
      </label>
      <label className="block">
        <Label>Email</Label>
        <Input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={160} />
      </label>
      <PasswordField value={password} onChange={setPassword} />

      {mode === "join" && (
        <div>
          <label className="block">
            <Label hint="students only">Year of birth</Label>
            <Input
              inputMode="numeric"
              pattern="[0-9]{4}"
              placeholder={String(thisYear - 17)}
              value={birthYear}
              onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, "").slice(0, 4))}
              autoComplete="bday-year"
            />
          </label>
          <p className={cn("mt-1.5 text-[12px]", age !== null && age < 16 ? "rounded-lg bg-amber/15 px-2.5 py-1.5 text-[#7a4a1d]" : "text-muted")}>
            {age !== null && age < 16
              ? "You can join and read your class material now. Your school records a parent's or guardian's consent before the AI tutor opens for you."
              : "Students under 16 need a parent's or guardian's consent, recorded by their school, before using the AI tutor."}
          </p>
        </div>
      )}

      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" size="lg" loading={busy} className="w-full">
        {mode === "institution" ? "Create my institution" : mode === "join" ? "Join" : "Create my account"}
      </Button>
      <p className="text-center text-[12px] text-muted">We store your account on Elimora&apos;s servers and never share your name with the AI model.</p>
    </form>
  );
}

export default function SignupPage() {
  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1fr_minmax(420px,44%)]">
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="lg:hidden">
          <Link href="/" aria-label="Elimora home">
            <Logo />
          </Link>
        </div>
        <div className="mx-auto w-full max-w-md flex-1 py-8 sm:py-12">
          <h1 className="text-[28px] font-extrabold">Create your account</h1>
          <p className="mb-6 mt-1 text-[15px] text-muted">
            Already have one?{" "}
            <Link href="/login" className="font-semibold text-moss underline-offset-4 hover:underline">
              Sign in
            </Link>
          </p>
          <Suspense fallback={<div className="h-96" />}>
            <SignupForm />
          </Suspense>
        </div>
      </main>
      <BrandPanel />
    </div>
  );
}
