import Link from "next/link";
import type { ReactNode } from "react";
import { Building2, ShieldCheck, Users } from "lucide-react";
import { Logo } from "@/components/ui";

/** Sign-in and set-up pages of the institution portal: a calm administrative frame, distinct from the learner pages. */
export function InstitutionAuthFrame({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-screen bg-cream lg:grid-cols-[minmax(380px,40%)_1fr]">
      <aside className="hidden flex-col justify-between border-r border-line bg-paper p-10 lg:flex">
        <Link href="/" aria-label="Elimora home" className="flex items-center gap-2">
          <Logo />
          <span className="rounded-md bg-ink px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-lime">Institutions</span>
        </Link>
        <div className="space-y-5">
          <h2 className="text-[26px] font-extrabold leading-tight">Run courses, people and licences for your whole institution.</h2>
          <ul className="space-y-4 text-[14px] text-ink-3">
            <li className="flex gap-3"><Users className="mt-0.5 size-5 shrink-0 text-moss" />Invite staff with the right role, enrol students with codes and see who is active.</li>
            <li className="flex gap-3"><Building2 className="mt-0.5 size-5 shrink-0 text-moss" />Publish material to the courses and groups you choose.</li>
            <li className="flex gap-3"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-moss" />Your institution&apos;s data stays separate from every other institution.</li>
          </ul>
        </div>
        <p className="text-[12px] text-muted">Learner? <Link href="/login" className="font-semibold text-moss hover:underline">Sign in to your learning space</Link></p>
      </aside>
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center gap-2 lg:hidden">
          <Logo />
          <span className="rounded-md bg-ink px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-lime">Institutions</span>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <h1 className="text-[28px] font-extrabold">{title}</h1>
          {subtitle && <p className="mb-7 mt-1 text-[15px] text-muted">{subtitle}</p>}
          {children}
        </div>
        <p className="text-center text-[12px] text-muted lg:hidden">Learner? <Link href="/login" className="font-semibold text-moss">Sign in here</Link></p>
      </main>
    </div>
  );
}
