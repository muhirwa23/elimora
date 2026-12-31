"use client";
import Link from "next/link";
import { leaveDevice } from "@/lib/client/offline";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { LogOut } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Button, Card, Logo, Spinner } from "@/components/ui";

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const { data, error } = useApi<{ institutions: { openRequests: number }[] }>("/api/platform/institutions");
  const { data: orgs } = useApi<{ requests: unknown[] }>(error ? null : "/api/platform/organisation-requests");
  if (error?.status === 404) {
    return (
      <main className="grid min-h-screen place-items-center bg-cream px-4">
        <Card className="max-w-md p-7 text-center">
          <h1 className="text-[20px] font-extrabold">This page is for the Algojua team</h1>
          <p className="mt-2 text-[14px] text-muted">Your account doesn&apos;t have team access.</p>
          <Link href="/app" className="mt-5 inline-block"><Button>Go to my learning space</Button></Link>
        </Card>
      </main>
    );
  }
  const open = data?.institutions.reduce((a, i) => a + i.openRequests, 0) ?? 0;
  return (
    <div className="min-h-screen bg-cream">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-ink text-paper">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/platform" className="flex items-center gap-2"><Logo light className="text-[17px]" /><span className="rounded-md bg-lime px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-ink">Team console</span></Link>
          <nav className="flex flex-1 gap-1 text-[14px]">
            <Link href="/platform" className={`rounded-lg px-3 py-1.5 ${path === "/platform" || path.startsWith("/platform/institutions") ? "bg-white/10" : "text-paper/75 hover:bg-white/10"}`}>
              Institutions{open > 0 && <span className="ml-1.5 rounded-full bg-lime px-1.5 text-[11px] font-bold text-ink">{open}</span>}
            </Link>
            <Link href="/platform/organisations" className={`rounded-lg px-3 py-1.5 ${path.startsWith("/platform/organisations") ? "bg-white/10" : "text-paper/75 hover:bg-white/10"}`}>
              New organisations{(orgs?.requests.length ?? 0) > 0 && <span className="ml-1.5 rounded-full bg-lime px-1.5 text-[11px] font-bold text-ink">{orgs!.requests.length}</span>}
            </Link>
            <Link href="/platform/ai-usage" className={`rounded-lg px-3 py-1.5 ${path.startsWith("/platform/ai-usage") ? "bg-white/10" : "text-paper/75 hover:bg-white/10"}`}>
              AI usage
            </Link>
            <Link href="/platform/evals" className={`rounded-lg px-3 py-1.5 ${path.startsWith("/platform/evals") ? "bg-white/10" : "text-paper/75 hover:bg-white/10"}`}>
              Answer check
            </Link>
          </nav>
          <button type="button" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-paper/80 hover:bg-white/10"
            onClick={async () => { await leaveDevice(); await api("/api/auth/sign-out", { method: "POST", body: {} }).catch(() => {}); router.push("/platform/login"); }}>
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{data ? children : error ? <p className="text-coral">{error.message}</p> : <Spinner />}</main>
    </div>
  );
}
