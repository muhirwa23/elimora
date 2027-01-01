"use client";
import useSWR, { type SWRConfiguration } from "swr";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"),
    headers: opts.form ? undefined : opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    credentials: "same-origin",
  });
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return { error: text.slice(0, 200) }; } })() : {};
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/")) {
      const p = location.pathname;
      const login = p.startsWith("/institution") ? "/institution/login" : p.startsWith("/platform") ? "/platform/login" : p.startsWith("/app") ? "/login" : null;
      // A full page load on purpose: the session has ended, so every cached screen and SWR cache should be dropped.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      if (login && !p.startsWith(login)) location.href = `${login}?next=${encodeURIComponent(`${p}${location.search}`)}`;
    }
    const d = data as { error?: string; message?: string; code?: string };
    throw new ApiError(res.status, d.error || d.message || `Request failed (${res.status})`, d.code);
  }
  return data as T;
}

export const fetcher = <T,>(path: string) => api<T>(path);

export function useApi<T>(path: string | null, config?: SWRConfiguration<T>) {
  return useSWR<T>(path, fetcher, { revalidateOnFocus: false, ...config });
}

/** Reads an NDJSON stream line by line. */
export async function streamNdjson(path: string, body: unknown, onEvent: (ev: Record<string, unknown>) => void, signal?: AbortSignal) {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error || "Request failed");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
  if (buf.trim()) onEvent(JSON.parse(buf));
}

export interface Me {
  user: {
    id: string; name: string; email: string; role: "admin" | "lecturer" | "student"; language: string; plan: string;
    platformRole: string; birthYear: number | null; onboarded: boolean; pendingCode: string | null; needsGuardianConsent: boolean;
  };
  memberships: {
    id: string; institutionId: string; institutionName: string; institutionKind: string; role: string; roleLabel: string;
    status: "active" | "suspended" | "deactivated" | "institution_suspended" | "licence_ended"; accessSource: string;
  }[];
  hasStaffRole: boolean;
  institution: { id: string | null; name: string; kind: "university" | "school" | "organisation" | "programme" | "personal"; staffCode: string | null };
  can: { createCourse: boolean };
  ai: { connected: boolean; models: { id: string; label: string }[]; defaultModel: string | null };
  streak: { weeks: number; daysThisWeek: number; goal: number };
  /** The largest file the server takes, in MB (4 on Vercel, 50 on the Docker set-up). */
  uploadLimitMb?: number;
}

export const useMe = () => useApi<Me>("/api/me");
