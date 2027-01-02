"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { mutate as globalMutate } from "swr";
import {
  Activity, BadgeCheck, BookOpen, CalendarDays, ChartColumn, Building2, ChevronsUpDown, GraduationCap, KeyRound, LayoutDashboard, LogOut, Mail, Menu, Settings, ShieldCheck, UserCog, X, ShieldAlert } from "lucide-react";
import { api } from "@/lib/client/api";
import { leaveDevice } from "@/lib/client/offline";
import { useOverview, type Overview } from "@/lib/client/institution";
import { Button, cn, ErrorNote, Logo, Spinner } from "@/components/ui";

interface NavItem { href: string; label: string; icon: ReactNode; show: (p: Overview["permissions"]) => boolean }

const NAV: NavItem[] = [
  { href: "/institution", label: "Dashboard", icon: <LayoutDashboard className="size-[18px]" />, show: () => true },
  { href: "/institution/this-week", label: "This week", icon: <CalendarDays className="size-[18px]" />, show: (p) => p.monitor },
  { href: "/institution/courses", label: "Courses", icon: <BookOpen className="size-[18px]" />, show: () => true },
  { href: "/institution/students", label: "Students", icon: <GraduationCap className="size-[18px]" />, show: (p) => p.reports },
  { href: "/institution/staff", label: "Staff", icon: <UserCog className="size-[18px]" />, show: (p) => p.manageStaff },
  { href: "/institution/safety", label: "Safety", icon: <ShieldAlert className="size-[18px]" />, show: (p) => !!p.safety },
  { href: "/institution/reports", label: "Reports", icon: <ChartColumn className="size-[18px]" />, show: (p) => p.monitor },
  { href: "/institution/codes", label: "Enrollment codes", icon: <KeyRound className="size-[18px]" />, show: (p) => p.codes },
  { href: "/institution/invitations", label: "Invitations", icon: <Mail className="size-[18px]" />, show: (p) => p.manageStaff || p.manageStudents },
  { href: "/institution/licence", label: "Licence", icon: <BadgeCheck className="size-[18px]" />, show: (p) => p.licence },
  { href: "/institution/activity", label: "Activity log", icon: <Activity className="size-[18px]" />, show: (p) => p.audit },
  { href: "/institution/settings", label: "Settings", icon: <Settings className="size-[18px]" />, show: (p) => p.settings },
];

function Switcher({ data }: { data: Overview }) {
  const [open, setOpen] = useState(false);
  if (data.institutions.length < 2) return null;
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-paper/70 hover:bg-white/10" aria-expanded={open}>
        Switch <ChevronsUpDown className="size-3.5" />
      </button>
      {open && (
        <ul className="absolute left-0 z-30 mt-1 w-60 overflow-hidden rounded-xl border border-line bg-paper py-1 text-ink shadow-lg">
          {data.institutions.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                className={cn("block w-full px-3 py-2 text-left text-[14px] hover:bg-sage", i.id === data.institution.id && "font-bold")}
                onClick={async () => {
                  await api("/api/institution/switch", { body: { institutionId: i.id } });
                  setOpen(false);
                  await globalMutate(() => true);
                }}
              >
                {i.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Sidebar({ data, onNavigate }: { data: Overview; onNavigate?: () => void }) {
  const path = usePathname();
  const router = useRouter();
  return (
    <div className="flex h-full flex-col bg-ink px-3 py-4 text-paper">
      <div className="flex items-center justify-between px-2">
        <Link href="/institution" onClick={onNavigate}><Logo light className="text-[18px]" /></Link>
        <span className="rounded-md bg-lime px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">Admin</span>
      </div>
      <div className="mt-5 rounded-xl bg-white/5 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Building2 className="size-4 shrink-0 text-lime" />
          <span className="truncate text-[14px] font-bold" title={data.institution.name}>{data.institution.name}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between">
          <span className="text-[12px] text-paper/60">{data.roleLabel}</span>
          <Switcher data={data} />
        </div>
      </div>
      <nav className="mt-4 flex-1 space-y-0.5" aria-label="Institution">
        {NAV.filter((n) => n.show(data.permissions)).map((n) => {
          const active = n.href === "/institution" ? path === n.href : path.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn("flex items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] font-medium transition",
                active ? "bg-lime text-ink" : "text-paper/80 hover:bg-white/10 hover:text-paper")}
            >
              {n.icon}
              {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="space-y-0.5 border-t border-white/10 pt-3">
        <Link href="/app" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] text-paper/80 hover:bg-white/10">
          <BookOpen className="size-[18px]" /> My learning space
        </Link>
        <button
          type="button"
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] text-paper/80 hover:bg-white/10"
          onClick={async () => {
            // Sends what's still waiting, then clears this device, so the next person here sees none of it.
            await leaveDevice();
            await api("/api/auth/sign-out", { body: {} }).catch(() => {});
            router.push("/institution/login");
          }}
        >
          <LogOut className="size-[18px]" /> Sign out
        </button>
      </div>
    </div>
  );
}

export function InstitutionShell({ children }: { children: ReactNode }) {
  const { data, error } = useOverview();
  const [menu, setMenu] = useState(false);
  if (error) {
    return (
      <div className="grid min-h-screen place-items-center bg-cream px-5">
        <div className="max-w-md rounded-3xl border border-line bg-paper p-7 text-center">
          <ShieldCheck className="mx-auto size-8 text-moss" />
          <h1 className="mt-3 text-[22px] font-extrabold">No staff access</h1>
          <ErrorNote>{error.status === 403 ? "This account has no staff role at any institution." : error.message}</ErrorNote>
          <div className="mt-4 flex justify-center gap-2">
            <Link href="/app"><Button>Open my learning space</Button></Link>
          </div>
        </div>
      </div>
    );
  }
  if (!data) return <div className="grid min-h-screen place-items-center bg-cream"><Spinner /></div>;
  return (
    <div className="min-h-screen bg-cream lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block"><Sidebar data={data} /></aside>
      <header className="sticky top-0 z-20 flex items-center justify-between bg-ink px-4 py-3 text-paper lg:hidden">
        <button type="button" onClick={() => setMenu(true)} aria-label="Open menu" className="rounded-lg p-1.5 hover:bg-white/10"><Menu className="size-5" /></button>
        <span className="truncate px-3 text-[15px] font-bold">{data.institution.name}</span>
        <span className="rounded-md bg-lime px-1.5 py-0.5 text-[10px] font-bold uppercase text-ink">Admin</span>
      </header>
      {menu && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-ink/50" onClick={() => setMenu(false)} />
          <div className="absolute inset-y-0 left-0 w-72">
            <Sidebar data={data} onNavigate={() => setMenu(false)} />
            <button type="button" onClick={() => setMenu(false)} aria-label="Close menu" className="absolute -right-11 top-3 rounded-lg bg-ink p-1.5 text-paper hover:bg-ink-3"><X className="size-5" /></button>
          </div>
        </div>
      )}
      <main className="min-w-0 px-4 py-6 sm:px-8 lg:py-8">{children}</main>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[26px] font-extrabold leading-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
