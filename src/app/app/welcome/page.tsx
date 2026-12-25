"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, useMe } from "@/lib/client/api";
import { Button, Card, ErrorNote, Spinner } from "@/components/ui";

/** First stop after confirming an email: joins the institution from the sign-up code, then hands over to the home page. */
export default function WelcomePage() {
  const { data: me, mutate } = useMe();
  const [joined, setJoined] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!me || started.current) return;
    started.current = true;
    (async () => {
      if (me.user.pendingCode) {
        try {
          const r = await api<{ institutionName: string }>("/api/enroll", { body: { code: me.user.pendingCode } });
          setJoined(r.institutionName);
        } catch (e) {
          setError((e as Error).message);
        }
      }
      await api("/api/me/onboarding", { body: {} }).catch(() => {});
      void mutate();
    })();
  }, [me, mutate]);

  if (!me) return <div className="grid min-h-[50vh] place-items-center"><Spinner /></div>;
  return (
    <div className="mx-auto max-w-xl px-5 py-10">
      <Card className="space-y-4 p-6">
        <h1 className="text-[24px] font-extrabold">Welcome to Algojua, {me.user.name.split(" ")[0]}</h1>
        {joined && <p className="rounded-xl bg-mint/40 px-3 py-2 text-[15px]" role="status">You&apos;ve joined <strong>{joined}</strong>. Your courses are on your home page.</p>}
        <ErrorNote>{error ? `We couldn't use your enrollment code: ${error} You can enter a new code from your home page.` : null}</ErrorNote>
        <p className="text-[15px] text-ink-3">Add your own notes or books to your library, or open a course your institution shares with you.</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/app"><Button>Go to my home page</Button></Link>
          {me.hasStaffRole && <Link href="/institution"><Button variant="outline">Open the institution portal</Button></Link>}
        </div>
      </Card>
    </div>
  );
}
