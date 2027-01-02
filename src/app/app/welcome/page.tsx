"use client";
// The first stop after confirming an email. A code from the sign-up link is used straight away; otherwise the new
// user says whether they have an enrollment code (their school, university or programme's plan) or are learning on
// their own. Either way they can add a code later from their home page.
import { mayBeUnderConsentAge } from "@/lib/age";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Check, KeyRound, Sparkles, UserRound } from "lucide-react";
import { api, useMe } from "@/lib/client/api";
import { Button, Card, cn, ErrorNote, Input, Label, Spinner } from "@/components/ui";

interface CodeInfo {
  institutionName: string;
  institutionKind: string;
  purpose: string;
  courseName: string | null;
  needsBirthYear: boolean;
}
type Step = "choose" | "code" | "self" | "joined";

const tidy = (v: string) =>
  v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);

function Choice({ icon, title, text, onClick, testId }: { icon: ReactNode; title: string; text: string; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="group flex w-full items-start gap-3.5 rounded-2xl border border-line bg-paper p-4 text-left transition hover:border-ink/40 hover:bg-sage/30 focus-visible:outline-2 focus-visible:outline-ink"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sage text-moss group-hover:bg-ink group-hover:text-lime">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-bold text-ink">{title}</span>
        <span className="mt-0.5 block text-[13.5px] leading-relaxed text-ink-3">{text}</span>
      </span>
      <ArrowRight className="mt-3 size-4 shrink-0 text-muted group-hover:text-ink" aria-hidden />
    </button>
  );
}

function Back({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back
    </button>
  );
}

export default function WelcomePage() {
  const router = useRouter();
  const { data: me, mutate } = useMe();
  // A school code in the link (a Google or Microsoft sign-up from a code link lands here with it) opens the code step.
  const [linked] = useState(() => (typeof window === "undefined" ? "" : tidy(new URLSearchParams(window.location.search).get("code") ?? "")));
  const [step, setStep] = useState<Step>(linked.length >= 4 ? "code" : "choose");
  const [code, setCode] = useState(linked);
  const [raw, setRaw] = useState(linked);
  const [info, setInfo] = useState<{
    code: string;
    data: CodeInfo | null;
    error: string | null;
  } | null>(null);
  const [birthYear, setBirthYear] = useState("");
  const [joined, setJoined] = useState<{
    name: string;
    courseId: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkCode, setLinkCode] = useState<"done" | "failed" | null>(null);
  const started = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstStep = useRef(true);
  // A step change removes the button that had focus; move focus to the new step's heading so screen readers follow.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    if (step !== "code") heading.current?.focus();
  }, [step]);
  const thisYear = new Date().getFullYear();
  // With only a birth year, someone born 16 years back may still be 15 (see src/lib/age.ts).
  const maybeChild = birthYear.length === 4 && mayBeUnderConsentAge(Number(birthYear));

  // A code from the sign-up link joins at once.
  useEffect(() => {
    if (!me || started.current) return;
    started.current = true;
    if (!me.user.pendingCode) return;
    api<{ institutionName: string; courseId: string | null }>("/api/enroll", {
      body: { code: me.user.pendingCode },
    })
      .then(async (r) => {
        setJoined({ name: r.institutionName, courseId: r.courseId ?? null });
        setStep("joined");
        setLinkCode("done");
        await api("/api/me/onboarding", { body: {} }).catch(() => {});
        void mutate();
      })
      .catch((e) => {
        setLinkCode("failed");
        setError(`We couldn't use the code from your sign-up link: ${(e as Error).message} You can type a code below, or carry on by yourself.`);
      });
  }, [me, mutate]);

  // Say which organisation a code belongs to as it is typed.
  useEffect(() => {
    if (step !== "code" || code.length < 4) return;
    const t = setTimeout(() => {
      api<CodeInfo>(`/api/codes/${encodeURIComponent(code)}`)
        .then((data) => setInfo({ code, data, error: null }))
        .catch((err) => setInfo({ code, data: null, error: (err as Error).message }));
    }, 350);
    return () => clearTimeout(t);
  }, [code, step]);
  const codeInfo = info && info.code === code ? info : null;
  const needsYear = Boolean(codeInfo?.data?.needsBirthYear) && me?.user.birthYear == null;
  // The lookup only helps; Join stays on unless the lookup said the code can't be used, so a busy school network
  // that hits the lookup limit doesn't stop anyone joining. The server checks the code again either way.
  const lookupRefused = Boolean(codeInfo?.error) && !/too many/i.test(codeInfo?.error ?? "");
  const canJoin = code.length >= 6 && !lookupRefused;
  const confusable = /[0O1IL]/i.test(raw);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (code.length < 4) return setError("Enter the code you were given.");
    if (needsYear && !/^\d{4}$/.test(birthYear)) return setError("Add your year of birth. Schools need it to protect students under 16.");
    setBusy(true);
    try {
      const r = await api<{ institutionName: string; courseId: string | null }>("/api/enroll", {
        body: {
          code,
          ...(needsYear ? { birthYear: Number(birthYear) } : {}),
        },
      });
      await api("/api/me/onboarding", { body: {} }).catch(() => {});
      setJoined({ name: r.institutionName, courseId: r.courseId ?? null });
      setStep("joined");
      void mutate();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function goAlone() {
    setBusy(true);
    await api("/api/me/onboarding", { body: {} }).catch(() => {});
    void mutate();
    router.push("/app");
  }

  // While the sign-up link's code is being used.
  const linkWorking = Boolean(me?.user.pendingCode) && linkCode === null;
  if (!me || linkWorking)
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  const first = me.user.name.split(" ")[0];

  return (
    <div className="mx-auto w-full max-w-xl px-1 py-6 sm:py-10">
      <div className="mb-5 flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-moss">
        <Sparkles className="size-4" aria-hidden /> Getting started
      </div>
      <Card className="p-5 sm:p-7" data-testid="welcome" data-step={step}>
        {step === "choose" && (
          <>
            <h1 ref={heading} tabIndex={-1} className="outline-none text-[26px] font-extrabold leading-tight">
              Welcome to Algojua, {first}
            </h1>
            <p className="mt-1.5 text-[15px] text-ink-3">Do you have an enrollment code from your school, university or programme?</p>
            <ErrorNote>{error}</ErrorNote>
            <div className="mt-5 grid gap-3">
              <Choice
                testId="welcome-has-code"
                icon={<KeyRound className="size-5" />}
                title="Yes, I have a code"
                text="Join your organisation and get the courses and tools it has set up for you."
                onClick={() => {
                  setStep("code");
                  setError(null);
                }}
              />
              <Choice
                testId="welcome-no-code"
                icon={<UserRound className="size-5" />}
                title="No, I'm learning on my own"
                text="Use Algojua with your own notes, books and videos."
                onClick={() => {
                  setStep("self");
                  setError(null);
                }}
              />
            </div>
            <p className="mt-5 text-[13px] text-ink-3">
              Not sure? Choose No for now. You can add a code later with <strong className="text-ink-2">Join with a code</strong> on your home page.
            </p>
          </>
        )}

        {step === "code" && (
          <form onSubmit={join} noValidate>
            <Back
              onClick={() => {
                setStep("choose");
                setError(null);
              }}
            />
            <h1 ref={heading} tabIndex={-1} className="outline-none mt-1 text-[24px] font-extrabold leading-tight">
              Enter your enrollment code
            </h1>
            <p className="mt-1.5 text-[14.5px] text-ink-3">Your school, university or programme gives you this code. It has 6 to 12 letters and numbers.</p>
            <label className="mt-5 block">
              <Label>Enrollment code</Label>
              <Input
                value={code}
                onChange={(e) => {
                  setRaw(e.target.value);
                  setCode(tidy(e.target.value));
                }}
                placeholder="e.g. K7M2QXPA"
                autoCapitalize="characters"
                autoComplete="off"
                autoFocus
                className="font-display text-[18px] font-bold tracking-[0.18em]"
                aria-describedby="code-status"
                aria-invalid={Boolean(codeInfo?.error) || undefined}
              />
            </label>
            <div id="code-status" aria-live="polite" className="mt-2 min-h-6">
              {codeInfo?.data && (
                <p className="flex items-start gap-2 rounded-xl bg-mint/40 px-3 py-2 text-[13.5px]" data-testid="welcome-code-ok">
                  <Check className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
                  <span>
                    You&apos;ll join <strong>{codeInfo.data.institutionName}</strong>
                    {codeInfo.data.courseName ? (
                      <>
                        {" "}
                        in <strong>{codeInfo.data.courseName}</strong>
                      </>
                    ) : null}
                    .
                  </span>
                </p>
              )}
              {codeInfo?.error && (
                <p className="rounded-xl bg-coral/10 px-3 py-2 text-[13.5px] text-[#a8391f]" data-testid="welcome-code-error">
                  {codeInfo.error}
                </p>
              )}
              {confusable && !codeInfo?.data && (
                <p className="mt-1.5 text-[13px] text-ink-3">Codes don&apos;t use 0, O, 1, I or L. Check the letter on your paper.</p>
              )}
            </div>
            {needsYear && (
              <div className="mt-3">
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
                <p className={cn("mt-1.5 text-[12px]", maybeChild ? "rounded-lg bg-amber/15 px-2.5 py-1.5 text-[#7a4a1d]" : "text-ink-3")}>
                  {maybeChild
                    ? "You can join and read your course material now. Your school records a parent's or guardian's consent before the AI tutor opens for you."
                    : "Schools ask for this to protect students under 16."}
                </p>
              </div>
            )}
            <ErrorNote>{error}</ErrorNote>
            <Button type="submit" size="lg" loading={busy} disabled={!canJoin} className="mt-4 w-full">
              {codeInfo?.data ? `Join ${codeInfo.data.institutionName}` : "Join"}
            </Button>
            {!canJoin && !codeInfo?.error && <p className="mt-2 text-center text-[13px] text-ink-3">Type the full code to continue.</p>}
            <p className="mt-4 text-[13px] text-ink-3">
              No code yet?{" "}
              <button
                type="button"
                className="inline-flex min-h-11 items-center font-semibold text-moss underline-offset-4 hover:underline"
                onClick={() => setStep("self")}
              >
                Carry on by yourself
              </button>{" "}
              and add it later with Join with a code on your home page.
            </p>
          </form>
        )}

        {step === "self" && (
          <>
            <Back onClick={() => setStep("choose")} />
            <h1 ref={heading} tabIndex={-1} className="outline-none mt-1 text-[24px] font-extrabold leading-tight">
              Learning on your own
            </h1>
            <p className="mt-1.5 text-[14.5px] text-ink-3">
              You&apos;ll learn from material you add yourself. If you get a code later, add it and keep everything you&apos;ve made.
            </p>
            <ul className="mt-5 grid gap-2.5 text-[14.5px] text-ink-2">
              {[
                "Your own library: upload notes, books, slides or a YouTube video",
                "Ask questions and get answers that point to the page",
                "Whiteboard lessons, quizzes and flashcards made from your material",
                "A tutor that remembers what you got wrong and brings it back",
              ].map((t) => (
                <li key={t} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
            <Button size="lg" loading={busy} onClick={goAlone} className="mt-6 w-full" data-testid="welcome-start-alone" icon={<BookOpen className="size-4" />}>
              Start learning
            </Button>
            <p className="mt-4 text-[13px] text-ink-3">
              Got a code later? Use <strong className="text-ink-2">Join with a code</strong> on your home page.
            </p>
          </>
        )}

        {step === "joined" && joined && (
          <>
            <span className="grid size-12 place-items-center rounded-2xl bg-mint/60 text-moss" aria-hidden>
              <Check className="size-6" />
            </span>
            <h1 ref={heading} tabIndex={-1} className="outline-none mt-4 text-[24px] font-extrabold leading-tight" data-testid="welcome-joined">
              You&apos;ve joined {joined.name}
            </h1>
            <p className="mt-1.5 text-[14.5px] text-ink-3">
              Your lecturers add you to their courses. When they do, the courses show on your home page, next to your own library.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              {joined.courseId ? (
                <Link href={`/app/spaces/${joined.courseId}`} className="w-full sm:w-auto">
                  <Button size="lg" className="w-full">
                    Open my course
                  </Button>
                </Link>
              ) : null}
              <Link href="/app" className="w-full sm:w-auto">
                <Button size="lg" variant={joined.courseId ? "outline" : "primary"} className="w-full">
                  Go to my home page
                </Button>
              </Link>
            </div>
          </>
        )}
      </Card>
      {me.hasStaffRole && step !== "joined" && (
        <p className="mt-4 text-center text-[13px] text-ink-3">
          Here to run an organisation?{" "}
          <Link href="/institution" className="font-semibold text-moss underline-offset-4 hover:underline">
            Open the organisation portal
          </Link>
        </p>
      )}
    </div>
  );
}
