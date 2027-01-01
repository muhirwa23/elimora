"use client";
import Link from "next/link";
import { OfflineBanner } from "@/components/offline/OfflineBanner";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BarChart3, BookOpen, Brain, Flame, Home, Layers, LogOut, Menu, Plus, Settings, X, GraduationCap, Building2 } from "lucide-react";
import { api, useApi, useMe } from "@/lib/client/api";
import { leaveDevice, useOfflineUser } from "@/lib/client/offline";
import { cn, Logo, Spinner } from "./ui";

interface SpaceLite {
  id: string;
  name: string;
  kind: "class" | "personal";
  access: "manage" | "learn";
}

function NavLink({ href, icon, children, active, onClick }: { href: string; icon: ReactNode; children: ReactNode; active: boolean; onClick?: () => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        "flex items-center gap-2.5 rounded-xl px-3 py-2 text-[14px] font-medium transition",
        active ? "bg-ink text-paper" : "text-ink-3 hover:bg-sage hover:text-ink",
      )}
    >
      <span className={cn("shrink-0", active ? "text-lime" : "text-moss")}>{icon}</span>
      <span className="truncate">{children}</span>
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { data: me, error } = useMe();
  // Work kept on this device belongs to whoever is signed in: set before any page below reads a draft.
  useOfflineUser(me?.user.id);
  const { data: spaces } = useApi<{ spaces: SpaceLite[] }>(me ? "/api/spaces" : null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  if (error) {
    return <div className="grid min-h-screen place-items-center text-muted">Signing you in again…</div>;
  }
  if (!me) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Spinner />
      </div>
    );
  }
  const nav = (
    <nav className="flex h-full flex-col gap-1 p-3">
      <div className="flex items-center justify-between px-2 pb-4 pt-2">
        <Link href="/app" onClick={close}>
          <Logo />
        </Link>
        <button className="rounded-lg p-1.5 lg:hidden" onClick={close} aria-label="Close menu">
          <X className="size-5" />
        </button>
      </div>
      <NavLink href="/app" icon={<Home className="size-[18px]" />} active={path === "/app"} onClick={close}>
        Home
      </NavLink>
      <NavLink href="/app/review" icon={<Layers className="size-[18px]" />} active={path.startsWith("/app/review")} onClick={close}>
        Review cards
      </NavLink>
      <NavLink href="/app/progress" icon={<BarChart3 className="size-[18px]" />} active={path.startsWith("/app/progress")} onClick={close}>
        My progress
      </NavLink>
      <NavLink href="/app/memory" icon={<Brain className="size-[18px]" />} active={path.startsWith("/app/memory")} onClick={close}>
        What I remember
      </NavLink>
      <div className="mt-5 flex items-center justify-between px-3 pb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
        Spaces
        <Link href="/app?new=space" onClick={close} className="rounded-md p-1 text-moss hover:bg-sage" aria-label="New space">
          <Plus className="size-3.5" />
        </Link>
      </div>
      <div className="scroll-thin -mx-1 flex-1 overflow-y-auto px-1">
        {spaces?.spaces.map((s) => (
          <NavLink
            key={s.id}
            href={`/app/spaces/${s.id}`}
            icon={s.kind === "class" ? <GraduationCap className="size-[18px]" /> : <BookOpen className="size-[18px]" />}
            active={path.startsWith(`/app/spaces/${s.id}`)}
            onClick={close}
          >
            {s.name}
          </NavLink>
        ))}
      </div>
      <div className="mt-2 rounded-xl bg-sage/70 p-3">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <Flame className="size-4 text-amber" />
          {me.streak.weeks > 0 ? `${me.streak.weeks}-week streak` : "Start a streak"}
        </div>
        <div className="mt-1.5 flex gap-1">
          {Array.from({ length: me.streak.goal }, (_, i) => (
            <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < me.streak.daysThisWeek ? "bg-moss" : "bg-paper")} />
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-muted">Study {me.streak.goal} days a week to keep it going.</p>
      </div>
      <div className="mt-2 border-t border-line pt-2">
        {me.hasStaffRole && (
          <NavLink href="/institution" icon={<Building2 className="size-[18px]" />} active={false} onClick={close}>
            Institution portal
          </NavLink>
        )}
        <NavLink href="/app/settings" icon={<Settings className="size-[18px]" />} active={path.startsWith("/app/settings")} onClick={close}>
          Account
        </NavLink>
        <button
          onClick={async () => {
            // Sends what's still waiting, then clears this device, so the next person here sees none of it.
            await leaveDevice();
            await api("/api/auth/sign-out", { body: {} }).catch(() => {});
            router.push("/login");
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[14px] font-medium text-ink-3 hover:bg-sage"
        >
          <LogOut className="size-[18px] text-moss" /> Sign out
        </button>
        <div className="px-3 pt-2 text-[11px] leading-tight text-muted">
          <div className="truncate font-semibold text-ink-3">{me.user.name}</div>
          <div className="truncate">{me.memberships.filter((m) => m.status === "active").map((m) => m.institutionName).join(", ") || "Personal account"}</div>
        </div>
      </div>
    </nav>
  );

  const fullBleed = path.startsWith("/app/docs/") || path.startsWith("/app/attempts/");
  return (
    <div className="flex min-h-screen bg-cream/50">
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 border-r border-line bg-paper lg:block">{nav}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={close} />
          <aside className="absolute inset-y-0 left-0 w-[270px] animate-rise bg-paper shadow-[var(--shadow-lift)]">{nav}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-paper/90 px-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-lg p-2 hover:bg-sage" aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <Link href="/app">
            <Logo className="text-[18px]" />
          </Link>
        </header>
        {me.user.needsGuardianConsent && (
          <div className="border-b border-amber/40 bg-amber/15 px-4 py-2 text-center text-[13px] text-[#7a4a1d]">
            Your school is waiting for a parent or guardian&apos;s consent. You can read your class material now; the AI tutor opens once it&apos;s recorded.
          </div>
        )}
        <main className={cn("min-w-0 flex-1", !fullBleed && "mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-9")}>{children}</main>
      </div>
      {/* "You're offline" note; also sends work saved on this device once the connection is back. A timed exam shows
          its own save status in its top bar, so the note stays out of the way there (it still sends kept work). */}
      <OfflineBanner quiet={path?.startsWith("/app/attempts/")} />
    </div>
  );
}
