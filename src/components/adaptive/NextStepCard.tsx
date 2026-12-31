"use client";
// "Your next step": the one thing the tutor suggests doing now in this class, with a plain reason, the evidence
// behind it on request, and two other options. Opening a step tells the server which one was taken.
import { useLabsHere } from "@/lib/client/device";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ChevronDown, Clock, Compass, FlaskConical, SearchCheck } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { cn } from "@/components/ui";

type LabKind = "graph" | "sheet" | "code";

type Action =
  | { type: "lesson"; docId: string; setId: string; section: number }
  | { type: "lab"; docId: string; setId: string; section: number; step: string; labKind: LabKind; labTitle?: string }
  | { type: "practice"; concepts: string[]; target: number; n: number }
  | { type: "fix_mistake"; concept: string; conceptLabel: string }
  | { type: "chat"; docId: string; prompt: string }
  | { type: "doc"; docId: string }
  | { type: "home" };

export interface DifficultyView {
  level: "easy" | "medium" | "hard";
  target: number;
  label: string;
  why: string;
}

export interface StepView {
  kind: string;
  title: string;
  why: string;
  evidence: string[];
  concepts: string[];
  action: Action;
  difficulty?: DifficultyView;
  retention?: { retrievability: number | null; status: "new" | "due" | "fading" | "fresh"; label: string; dueAt?: string | null };
  then?: Action;
  thenLabel?: string;
}

interface NextResponse {
  id: string | null;
  chosen: StepView;
  alternatives: StepView[];
  memory: boolean;
  paused: boolean;
}

function labLabel(kind: LabKind): string {
  if (kind === "graph") return "graph lab";
  if (kind === "sheet") return "spreadsheet lab";
  return "coding lab";
}

/** The button says what happens when it's pressed. */
function actionLabel(a: Action): string {
  switch (a.type) {
    case "lesson":
      return `Open part ${a.section + 1}`;
    case "lab":
      return `Open ${labLabel(a.labKind)}`;
    case "practice":
      return `Start ${a.n} ${a.n === 1 ? "question" : "questions"}`;
    case "fix_mistake":
      return "Spot the tutor's mistake";
    case "chat":
      return "Ask the tutor";
    case "doc":
      return "Open the material";
    default:
      return "Go to home";
  }
}

export function hrefFor(spaceId: string, a: Action, then?: { href: string; label: string }, level?: "easy" | "medium" | "hard"): string {
  switch (a.type) {
    case "lesson":
      return `/app/docs/${a.docId}?set=${a.setId}&section=${a.section}`;
    case "lab":
      return `/app/docs/${a.docId}?set=${a.setId}&section=${a.section}&step=${encodeURIComponent(a.step)}`;
    case "practice": {
      const q = new URLSearchParams({ target: String(a.target), n: String(a.n) });
      if (a.concepts.length) q.set("concepts", a.concepts.join(","));
      if (level) q.set("level", level);
      if (then) {
        q.set("then", then.href);
        q.set("thenLabel", then.label);
      }
      return `/app/spaces/${spaceId}/practice?${q}`;
    }
    case "fix_mistake": {
      const q = new URLSearchParams({ mode: "fix-mistake", concept: a.concept });
      return `/app/spaces/${spaceId}/practice?${q}`;
    }
    case "chat":
      return `/app/docs/${a.docId}?ask=${encodeURIComponent(a.prompt)}`;
    case "doc":
      return `/app/docs/${a.docId}`;
    default:
      return "/app";
  }
}

function stepHref(spaceId: string, s: StepView): string {
  // A warm-up leads straight on to the lesson part it prepares for.
  const then = s.then ? { href: hrefFor(spaceId, s.then), label: s.thenLabel ?? "the lesson" } : undefined;
  return hrefFor(spaceId, s.action, then, s.difficulty?.level);
}

function taken(id: string | null, choice: number) {
  if (!id) return;
  void fetch(`/api/recommendations/${id}/taken`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ choice }),
    credentials: "same-origin",
    keepalive: true,
  }).catch(() => undefined);
}

export function NextStepCard({ spaceId, className }: { spaceId: string; className?: string }) {
  // Asked once the device is known: a phone gets no lab steps (labs open on a laptop, desktop or tablet).
  const labsHere = useLabsHere();
  const { data } = useApi<NextResponse>(labsHere === null ? null : `/api/spaces/${spaceId}/next${labsHere ? "" : "?labs=0"}`);
  const [why, setWhy] = useState(false);
  if (!data) return null;
  const { chosen, alternatives } = data;
  const evidence = chosen.evidence.filter(Boolean);
  return (
    <section
      className={cn("rounded-2xl border border-moss/25 bg-sage/40 p-4 sm:p-5", className)}
      data-testid="next-step"
      data-kind={chosen.kind}
      aria-labelledby="next-step-label next-step-title"
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div id="next-step-label" className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-moss">
          {chosen.action.type === "lab" ? <FlaskConical className="size-4" aria-hidden /> : chosen.action.type === "fix_mistake" ? <SearchCheck className="size-4" aria-hidden /> : <Compass className="size-4" aria-hidden />} Your next step
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {chosen.retention && (chosen.retention.status === "due" || chosen.retention.status === "fading") && (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-50/90 px-2.5 py-0.5 text-[11.5px] font-semibold text-amber-900"
              data-testid="next-step-retention"
              data-status={chosen.retention.status}
            >
              <Clock className="size-3" aria-hidden />
              {chosen.retention.label}
              {chosen.retention.retrievability !== null ? ` · ${Math.round(chosen.retention.retrievability * 100)}% recall` : ""}
            </span>
          )}
        {chosen.difficulty && (
          <span
            className="inline-flex items-center rounded-full border border-moss/20 bg-paper/80 px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-2"
            title={chosen.difficulty.why}
            data-testid="next-step-difficulty"
            data-level={chosen.difficulty.level}
          >
            {chosen.difficulty.label}
          </span>
        )}
        </div>
      </div>
      <h2 id="next-step-title" className="text-[18px] font-bold leading-snug text-ink">
        {chosen.title}
      </h2>
      <p className="mt-1 text-[14px] leading-relaxed text-ink-2" data-testid="next-step-reason">
        {chosen.why}
      </p>
      {!data.memory && (
        <p className="mt-1 text-[12.5px] text-ink-3">
          {data.paused ? "Your memory is paused, so this follows the course order." : "Memory stays off until a parent or guardian agrees, so this follows the course order."}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          href={stepHref(spaceId, chosen)}
          onClick={() => taken(data.id, 0)}
          className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-ink px-4 text-[14px] font-semibold text-paper hover:bg-ink-3 sm:h-10 sm:w-auto"
          data-testid="next-step-go"
        >
          {actionLabel(chosen.action)} <ArrowRight className="size-4" aria-hidden />
        </Link>
        {evidence.length > 0 && (
          <button
            type="button"
            onClick={() => setWhy((v) => !v)}
            aria-expanded={why}
            aria-controls="next-step-why"
            className="inline-flex h-11 items-center gap-1 rounded-xl px-3 text-[13px] font-semibold text-ink-3 hover:bg-sage sm:h-10"
          >
            Why this? <ChevronDown className={cn("size-4 transition-transform", why && "rotate-180")} aria-hidden />
          </button>
        )}
      </div>
      {why && evidence.length > 0 && (
        <ul id="next-step-why" className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] text-ink-3" data-testid="next-step-why">
          {evidence.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {alternatives.length > 0 && (
        <div className="mt-3 border-t border-moss/15 pt-2">
          <h3 className="text-[12px] font-semibold text-ink-3">Or instead</h3>
          <ul className="mt-1 flex flex-col">
            {alternatives.map((a, i) => (
              <li key={`${a.kind}:${a.concepts.join()}`}>
                <Link
                  href={stepHref(spaceId, a)}
                  onClick={() => taken(data.id, i + 1)}
                  className="group flex min-h-11 w-full items-center justify-between gap-2 rounded-lg py-1.5 text-[14px] font-semibold text-ink hover:text-moss"
                  data-testid="next-step-alt"
                >
                  <span>{a.title}</span>
                  <ArrowRight className="size-4 shrink-0 opacity-50 group-hover:opacity-100" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
