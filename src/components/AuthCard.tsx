import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui";

/** A single centred card for short account steps (check email, reset password, invitations). */
export function AuthCard({ title, children, footer }: { title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-cream px-5 py-6 sm:px-10">
      <Link href="/" aria-label="Elimora home" className="self-start">
        <Logo />
      </Link>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
        <div className="rounded-3xl border border-line bg-paper p-6 shadow-sm sm:p-8">
          <h1 className="text-[24px] font-extrabold leading-tight">{title}</h1>
          <div className="mt-3 space-y-4 text-[15px] text-ink-3">{children}</div>
        </div>
        {footer && <div className="mt-5 text-center text-[14px] text-muted">{footer}</div>}
      </main>
    </div>
  );
}
