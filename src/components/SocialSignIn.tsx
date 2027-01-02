"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client/api";
import { ErrorNote } from "@/components/ui";

type Provider = "google" | "microsoft";

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z" />
      <path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6.1C1 16.4 0 20.1 0 24s1 7.6 2.6 10.8l7.8-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" className="size-5" aria-hidden>
      <path fill="#F25022" d="M1 1h9v9H1z" />
      <path fill="#7FBA00" d="M11 1h9v9h-9z" />
      <path fill="#00A4EF" d="M1 11h9v9H1z" />
      <path fill="#FFB900" d="M11 11h9v9h-9z" />
    </svg>
  );
}

const LABEL: Record<Provider, string> = { google: "Continue with Google", microsoft: "Continue with Microsoft" };

/**
 * Google and Microsoft sign-in buttons, shown only when the server has their app keys. `next` is where to go after
 * signing in (a same-site path); `back` is the page to come back to if it fails. New accounts open the welcome page.
 */
export function SocialSignIn({ next, back, code, divider = "or" }: { next: string; back: string; code?: string; divider?: string }) {
  const { data } = useApi<{ providers: Provider[] }>("/api/auth-options");
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const providers = data?.providers ?? [];
  if (!providers.length) return null;
  async function go(provider: Provider) {
    setBusy(provider);
    setError(null);
    const sep = back.includes("?") ? "&" : "?";
    try {
      const res = await api<{ url?: string }>("/api/auth/sign-in/social", {
        body: {
          provider,
          callbackURL: next,
          // A new account from an invitation goes back to the invitation (which asks for the year of birth if needed),
          // any other new account to the welcome page, where a school code can be typed.
          newUserCallbackURL: next.startsWith("/invite/") ? next : code ? `/app/welcome?code=${encodeURIComponent(code)}` : "/app/welcome",
          errorCallbackURL: `${back}${sep}sso=1`,
          disableRedirect: true,
        },
      });
      if (!res.url) throw new Error("No sign-in address came back.");
      window.location.assign(res.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't start that sign-in. Try again.");
      setBusy(null);
    }
  }
  return (
    <div className="space-y-2" data-testid="social-sign-in">
      {providers.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => void go(p)}
          disabled={busy !== null}
          className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-line bg-paper px-4 text-[15px] font-semibold text-ink transition hover:border-ink/30 hover:bg-cream disabled:opacity-60"
        >
          {p === "google" ? <GoogleMark /> : <MicrosoftMark />}
          {busy === p ? "Opening…" : LABEL[p]}
        </button>
      ))}
      <ErrorNote>{error}</ErrorNote>
      <div className="flex items-center gap-3 py-1 text-[12px] font-semibold uppercase tracking-wide text-muted" aria-hidden>
        <span className="h-px flex-1 bg-line" />
        {divider}
        <span className="h-px flex-1 bg-line" />
      </div>
    </div>
  );
}
