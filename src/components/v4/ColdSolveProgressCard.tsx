"use client";

/**
 * Algojua v5.1 Sprint 4: home card "Your cold-solve progress".
 * Same method family, same difficulty band, this week vs last week; a comparison only appears when
 * both weeks have at least 5 cold attempts. Always labelled "Self-tested, not proctored".
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Snowflake } from "lucide-react";
import { api } from "@/lib/client/api";

interface Comparison {
  methodFamily: string;
  difficultyBand: "foundation" | "standard" | "stretch";
  thisWeekCount: number;
  lastWeekCount: number;
  displayReady: boolean;
  trend: "up" | "flat" | "down" | null;
  summary: string;
}

interface Progress {
  label: string;
  minRequired: number;
  thisWeekCount: number;
  lastWeekCount: number;
  comparisons: Comparison[];
  summary: string;
}

function familyLabel(family: string): string {
  return family.replace(/[_-]+/g, " ");
}

export function ColdSolveProgressCard() {
  const [state, setState] = useState<"loading" | "hidden" | "ready">("loading");
  const [progress, setProgress] = useState<Progress | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ enabled: boolean; progress?: Progress }>("/api/v4/daily-cold?view=progress")
      .then((r) => {
        if (cancelled) return;
        if (!r.enabled || !r.progress) return setState("hidden");
        setProgress(r.progress);
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("hidden");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state !== "ready" || !progress) return null;

  return (
    <section
      aria-labelledby="cold-solve-progress-title"
      className="mt-6 w-full max-w-full overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper p-5 shadow-[var(--shadow-soft)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sage text-moss">
            <Snowflake className="size-5" />
          </span>
          <h2 id="cold-solve-progress-title" className="font-display text-[17px] font-extrabold leading-tight text-ink">
            Your cold-solve progress
          </h2>
        </div>
        <span className="rounded-full border border-line bg-cream px-2.5 py-0.5 text-[12px] font-semibold text-ink-3">
          {progress.label || "Self-tested, not proctored"}
        </span>
      </div>

      <p className="mt-3 text-[14px] text-ink-3">{progress.summary}</p>

      {progress.comparisons.length > 0 && (
        <ul className="mt-3 space-y-2">
          {progress.comparisons.map((c) => (
            <li key={c.methodFamily + c.difficultyBand} className="rounded-xl border border-line bg-cream/60 px-3 py-2 text-[13px] text-ink">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="font-semibold capitalize">{familyLabel(c.methodFamily)}</span>
                <span className="text-[12px] text-muted">{c.difficultyBand} difficulty</span>
              </div>
              <p className="mt-0.5 text-ink-3">
                {c.displayReady
                  ? c.summary
                  : `${c.thisWeekCount} cold this week · ${c.lastWeekCount} last week · comparison shows at ${progress.minRequired} in each week`}
              </p>
            </li>
          ))}
        </ul>
      )}

      <Link
        href="/app/daily"
        className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 text-sm font-semibold text-paper transition hover:bg-ink-3 sm:w-auto"
      >
        Start 10-min Daily Cold Session <ArrowRight className="size-4" />
      </Link>
    </section>
  );
}
