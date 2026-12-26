"use client";
// "Algojua for your organisation": a school, university or programme asks for access. Nothing is charged here; the
// Algojua team agrees a plan with them, sets the organisation up, and its administrator gets an email to create
// their own login for the organisation portal.
import Link from "next/link";
import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api } from "@/lib/client/api";
import { AuthShell } from "@/components/AuthShell";
import { Button, ErrorNote, Input, Label, Textarea } from "@/components/ui";

type Kind = "university" | "school" | "organisation" | "programme";
const KINDS: { value: Kind; label: string }[] = [
  { value: "university", label: "University" },
  { value: "school", label: "Secondary school" },
  { value: "organisation", label: "Training organisation" },
  { value: "programme", label: "Sponsored programme" },
];

const STEPS = [
  "Tell us about your organisation below.",
  "We agree a plan with you: how many students, and for how long.",
  "We set your organisation up, and you get an email to create your administrator login.",
  "From the organisation portal, you add staff and courses and give students enrollment codes.",
];

export default function OrganisationsPage() {
  const [organisationName, setOrganisationName] = useState("");
  const [kind, setKind] = useState<Kind>("university");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [students, setStudents] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (organisationName.trim().length < 2) return setError("Add your organisation's name.");
    if (contactName.trim().length < 2) return setError("Add your name.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Check your work email address.");
    if (phone && !/^[+\d\s()-]{6,40}$/.test(phone.trim())) return setError("Check the phone number, or leave it out.");
    const n = students ? Number(students) : undefined;
    if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 100000)) return setError("Check the number of students.");
    setError(null);
    setBusy(true);
    try {
      await api("/api/organisation-requests", {
        body: {
          organisationName: organisationName.trim(),
          kind,
          contactName: contactName.trim(),
          email: email.trim(),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(n ? { students: n } : {}),
          ...(message.trim() ? { message: message.trim() } : {}),
        },
      });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const copy = {
    kicker: "For schools and universities.",
    heading: "Lecturers share their notes. Every student gets a tutor that knows them.",
    points: ["An organisation portal for staff, courses and students", "Enrollment codes so students join in seconds", "Reports on how your students are learning"],
  };

  if (sent) {
    return (
      <AuthShell title="Thank you, we've got your request" copy={copy} wide>
        <div className="rounded-2xl border border-line bg-cream/50 p-5" role="status" data-testid="org-request-sent">
          <CheckCircle2 className="size-7 text-moss" aria-hidden />
          <p className="mt-3 text-[15px] text-ink-2">
            The Algojua team will contact you at <strong>{email.trim()}</strong> about a plan for {organisationName.trim()}. We&apos;ve sent you a copy of this request.
          </p>
          <p className="mt-3 text-[14px] text-ink-3">Once it&apos;s agreed, you&apos;ll get an email with a link to create your administrator login.</p>
        </div>
        <Link href="/" className="mt-6 text-[14px] font-semibold text-moss underline-offset-4 hover:underline">
          Back to the home page
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Algojua for your organisation"
      subtitle={
        <>
          Already set up?{" "}
          <Link href="/institution/login" className="font-semibold text-moss underline-offset-4 hover:underline">
            Sign in to the organisation portal
          </Link>
        </>
      }
      copy={copy}
      wide
    >
      <ol className="mb-6 grid gap-2 rounded-2xl border border-line bg-cream/50 p-4 text-[13.5px] text-ink-3">
        {STEPS.map((t, i) => (
          <li key={t} className="flex items-start gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-lime">{i + 1}</span>
            {t}
          </li>
        ))}
      </ol>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <label className="block">
          <Label>Organisation name</Label>
          <Input value={organisationName} onChange={(e) => setOrganisationName(e.target.value)} placeholder="e.g. Hillside Academy" maxLength={120} autoComplete="organization" />
        </label>
        <label className="block">
          <Label>Type of organisation</Label>
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-[15px]">
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <Label>Your name</Label>
            <Input value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="name" maxLength={80} />
          </label>
          <label className="block">
            <Label hint="optional">Phone</Label>
            <Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" maxLength={40} placeholder="+250 …" />
          </label>
        </div>
        <label className="block">
          <Label>Work email</Label>
          <Input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={160} />
        </label>
        <label className="block">
          <Label hint="about how many">Students</Label>
          <Input inputMode="numeric" value={students} onChange={(e) => setStudents(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="e.g. 400" />
        </label>
        <label className="block">
          <Label hint="optional">Anything we should know</Label>
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={1000} placeholder="Courses, start date, questions" />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" size="lg" loading={busy} className="w-full">
          Send request
        </Button>
        <p className="text-center text-[12.5px] text-ink-3">Nothing is charged here. We&apos;ll contact you to agree a plan first.</p>
      </form>
    </AuthShell>
  );
}
