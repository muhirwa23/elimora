"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { api, useApi } from "@/lib/client/api";
import { AuthCard } from "@/components/AuthCard";
import { Button, ErrorNote, Input, Label, Spinner } from "@/components/ui";

const ROLE: Record<string, string> = {
  owner: "its administrator",
  admin: "an institution admin", coordinator: "a head of department", course_admin: "a course administrator",
  teacher: "a teacher", contributor: "a material contributor", student: "a student",
};

interface Invite { institutionName: string; institutionKind: string; role: string; email: string; status: string; signedIn: boolean; matchesUser: boolean; department?: string | null }

export default function InvitePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error } = useApi<Invite>(`/api/invitations/${id}`);
  const [birthYear, setBirthYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const here = `/invite/${id}`;

  if (error) return <AuthCard title="Invitation not found"><p>This invitation doesn&apos;t exist. Ask the person who invited you to send it again.</p></AuthCard>;
  if (!data) return <AuthCard title="Opening your invitation"><Spinner /></AuthCard>;
  const needYear = data.role === "student" && data.institutionKind === "school";

  if (data.status !== "pending") {
    return (
      <AuthCard title={data.status === "accepted" ? "Already accepted" : "This invitation is no longer valid"}>
        <p>{data.status === "accepted" ? "You can sign in to continue." : "It has expired or was cancelled. Ask for a new one."}</p>
        <Link href="/login" className="font-semibold text-moss hover:underline">Go to sign in</Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={`Join ${data.institutionName}`}>
      <p>You&apos;re invited to join <strong className="text-ink">{data.institutionName}</strong> on Algojua as {ROLE[data.role] ?? data.role}{data.role === "coordinator" && data.department ? <> for <strong className="text-ink">{data.department}</strong></> : null}. The invitation was sent to <strong className="text-ink">{data.email}</strong>.</p>
      {!data.signedIn ? (
        <div className="space-y-2">
          <p>New to Algojua? Create an account with that email first. Already have one? Sign in with it.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" onClick={() => router.push(`/signup?next=${encodeURIComponent(here)}&email=${encodeURIComponent(data.email)}`)}>Create an account</Button>
            <Button size="lg" variant="outline" onClick={() => router.push(`/login?next=${encodeURIComponent(here)}`)}>I already have one: sign in</Button>
          </div>
        </div>
      ) : !data.matchesUser ? (
        <ErrorNote>You&apos;re signed in with a different email. Sign out, then sign in with the address the invitation was sent to.</ErrorNote>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setErr(null);
            if (needYear && !/^\d{4}$/.test(birthYear)) return setErr("Add your year of birth.");
            setBusy(true);
            try {
              await api(`/api/invitations/${id}`, { body: needYear ? { birthYear: Number(birthYear) } : {} });
              // Staff go to the organisation portal; students to their courses.
              router.push(data.role === "student" ? "/app" : "/institution");
            } catch (e2) {
              setErr((e2 as Error).message);
              setBusy(false);
            }
          }}
        >
          {needYear && (
            <label className="block">
              <Label>Year of birth</Label>
              <Input inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, "").slice(0, 4))} />
            </label>
          )}
          <ErrorNote>{err}</ErrorNote>
          <Button type="submit" size="lg" loading={busy}>Accept invitation</Button>
        </form>
      )}
    </AuthCard>
  );
}
