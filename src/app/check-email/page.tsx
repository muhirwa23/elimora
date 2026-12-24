"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { MailCheck } from "lucide-react";
import { api } from "@/lib/client/api";
import { AuthCard } from "@/components/AuthCard";
import { Button } from "@/components/ui";

function Body() {
  const email = useSearchParams().get("email") || "";
  const [sent, setSent] = useState<"idle" | "busy" | "done">("idle");
  return (
    <AuthCard title="Check your email" footer={<Link href="/login" className="font-semibold text-moss hover:underline">Back to sign in</Link>}>
      <div className="grid size-12 place-items-center rounded-2xl bg-mint/50 text-ink"><MailCheck className="size-6" /></div>
      <p>
        We sent a confirmation link to <strong className="text-ink">{email || "your email address"}</strong>. Open it to finish creating your account.
        The link works for 24 hours.
      </p>
      <p className="text-[13px] text-muted">Can&apos;t find it? Look in your spam folder, or send it again.</p>
      {email && (
        <Button
          variant="outline"
          loading={sent === "busy"}
          disabled={sent === "done"}
          onClick={async () => {
            setSent("busy");
            await api("/api/auth/send-verification-email", { body: { email, callbackURL: "/app/welcome" } }).catch(() => {});
            setSent("done");
          }}
        >
          {sent === "done" ? "Sent again" : "Send the link again"}
        </Button>
      )}
    </AuthCard>
  );
}

export default function CheckEmailPage() {
  return <Suspense><Body /></Suspense>;
}
