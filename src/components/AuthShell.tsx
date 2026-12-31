// The frame shared by sign-in, create account and the organisation request page: the form on one side, a short
// brand panel on the other (hidden on phones, where the form comes first).
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui";

export interface BrandCopy {
  kicker: string;
  heading: string;
  points: string[];
}

function BrandPanel({ copy }: { copy: BrandCopy }) {
  return (
    <aside className="relative hidden overflow-hidden bg-ink p-10 text-paper lg:flex lg:flex-col lg:justify-between">
      <Link href="/" aria-label="Algojua home">
        <Logo light />
      </Link>
      <div className="max-w-md">
        <p className="font-hand text-[28px] leading-tight text-lime">{copy.kicker}</p>
        <h2 className="mt-3 text-[30px] font-extrabold leading-tight">{copy.heading}</h2>
        <ul className="mt-6 space-y-3 text-[15px] text-paper/80">
          {copy.points.map((t) => (
            <li key={t} className="flex items-start gap-3">
              <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-lime" />
              {t}
            </li>
          ))}
        </ul>
      </div>
      <p className="text-[13px] text-paper/50">Made in Kigali for students and lecturers.</p>
      <svg aria-hidden className="pointer-events-none absolute -bottom-10 -right-10 w-80 opacity-20" viewBox="0 0 200 200" fill="none">
        <path d="M20 160h40c20 0 15-40 35-40h15c20 0 15-45 35-45h10c20 0 15-35 35-45" stroke="#d5f07b" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </aside>
  );
}

export function AuthShell({ title, subtitle, children, footer, copy, wide }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; copy: BrandCopy; wide?: boolean }) {
  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1fr_minmax(420px,44%)]">
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="lg:hidden">
          <Link href="/" aria-label="Algojua home">
            <Logo />
          </Link>
        </div>
        <div className={`mx-auto flex w-full flex-1 flex-col justify-center py-8 sm:py-12 ${wide ? "max-w-lg" : "max-w-sm"}`}>
          <h1 className="text-[28px] font-extrabold leading-tight">{title}</h1>
          {subtitle && <p className="mb-7 mt-1.5 text-[15px] text-muted">{subtitle}</p>}
          {children}
        </div>
        <div className="mx-auto w-full max-w-lg text-center text-[12px] text-muted">
          {footer}
          <p className={footer ? "mt-2" : undefined}>
            <Link prefetch={false} href="/privacy" className="inline-flex min-h-11 items-center underline-offset-2 hover:text-ink hover:underline">
              Privacy
            </Link>
          </p>
        </div>
      </main>
      <BrandPanel copy={copy} />
    </div>
  );
}
