"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpenText, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { cn } from "@/components/ui";
import { StudySetView } from "@/components/study/StudySetView";
import { KIND_LABEL, type StudyKind } from "@/lib/study/schemas";
import { parseTabs, shortTitle, type TabRef } from "../lib";
import type { DocResponse } from "../types";
import { TOOL_BY_KIND, ToolGrid } from "./tools";

let tabSeq = 0;
const newKey = () => `t${Date.now().toString(36)}${(tabSeq++).toString(36)}`;

/** Study tools removed in v4 (flashcards, audio recaps) and old chat tabs are never reopened from saved tabs. */
type SetTab = Extract<TabRef, { type: "set" }>;
const RETIRED_KINDS = new Set(["flashcards", "podcast"]);
const isOpenable = (t: TabRef): t is Extract<TabRef, { type: "set" }> => t.type === "set" && !RETIRED_KINDS.has(t.kind);

export interface LearnPanelProps {
  data: DocResponse;
  initialSetId: string | null;
  /** Study tool to create and open on arrival (?tool=). */
  initialTool?: string | null;
  /** What the user typed on the home page, used as the tool's focus (?focus=). */
  initialFocus?: string | null;
  onJumpPage: (page: number) => void;
  /** called after a study set is made, so the document's set list can refresh */
  onSetsChanged?: () => void;
}

/**
 * The Learn panel beside a document: study tools and the study sets made from it.
 * v4 has no open chat: the panel never offers a free-form AI chat box.
 */
export function LearnPanel({ data, initialSetId, initialTool, initialFocus, onJumpPage, onSetsChanged }: LearnPanelProps) {
  const docId = data.document.id;
  const storageKey = `elimora:tabs:${docId}`;
  const [state, setState] = useState<{ tabs: SetTab[]; active: string | null }>(() => {
    let savedRaw: string | null = null;
    // Storage can be unavailable (private mode, blocked site data); the tabs then just start fresh.
    try {
      savedRaw = typeof window === "undefined" ? null : localStorage.getItem(storageKey);
    } catch {
      savedRaw = null;
    }
    const saved = parseTabs(savedRaw);
    const tabs = saved.tabs.filter(isOpenable);
    const active = tabs.some((t) => t.key === saved.active) ? saved.active : null;
    return { tabs, active };
  });
  const { tabs, active } = state;
  const [toast, setToast] = useState<string | null>(null);
  const [busyKind, setBusyKind] = useState<StudyKind | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      /* storage unavailable: tabs just won't be remembered */
    }
  }, [state, storageKey]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const focus = useCallback((key: string | null) => setState((s) => ({ ...s, active: key })), []);

  const openSetTab = useCallback((setId: string, kind: string, title: string) => {
    setState((s) => {
      const existing = s.tabs.find((t) => t.type === "set" && t.setId === setId);
      if (existing) return { ...s, active: existing.key };
      const t: TabRef = { type: "set", key: newKey(), setId, kind, title };
      return { tabs: [...s.tabs, t].slice(-12), active: t.key };
    });
  }, []);

  const openTool = useCallback(
    async (kind: StudyKind, options?: Record<string, unknown>) => {
      if (RETIRED_KINDS.has(kind)) return;
      setBusyKind(kind);
      try {
        const body: Record<string, unknown> = { kind };
        if (options && Object.keys(options).length) body.options = options;
        const res = await api<{ id: string; existing: boolean }>(`/api/documents/${docId}/study-sets`, { body });
        const focusTopic = typeof options?.focus === "string" && options.focus ? `: ${options.focus}` : "";
        openSetTab(res.id, kind, `${KIND_LABEL[kind]}${focusTopic}`);
        if (!res.existing) onSetsChanged?.();
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Could not open that tool.");
      } finally {
        setBusyKind(null);
      }
    },
    [docId, openSetTab, showToast, onSetsChanged],
  );

  const closeTab = (key: string) => {
    setState((s) => {
      const idx = s.tabs.findIndex((t) => t.key === key);
      const rest = s.tabs.filter((t) => t.key !== key);
      const nextActive = s.active === key ? (rest[Math.max(0, idx - 1)]?.key ?? null) : s.active;
      return { tabs: rest, active: nextActive };
    });
  };

  // Deep link ?set=
  const didSet = useRef(false);
  useEffect(() => {
    if (didSet.current || !initialSetId) return;
    didSet.current = true;
    const known = data.studySets.find((s) => s.id === initialSetId);
    openSetTab(initialSetId, known?.kind ?? "summary", known?.title ?? "Study set");
  }, [initialSetId, data.studySets, openSetTab]);

  // Deep link ?tool= (with an optional ?focus= from the home omnibox)
  const didTool = useRef(false);
  useEffect(() => {
    if (didTool.current || !initialTool) return;
    didTool.current = true;
    const focusTopic = initialFocus?.trim();
    void openTool(initialTool as StudyKind, focusTopic ? { focus: focusTopic } : undefined);
  }, [initialTool, initialFocus, openTool]);

  const readyKinds = useMemo(() => new Set(data.studySets.filter((s) => s.status === "ready").map((s) => s.kind as string)), [data.studySets]);
  const recentSets = useMemo(() => data.studySets.filter((s) => !RETIRED_KINDS.has(s.kind) && s.status !== "failed"), [data.studySets]);
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>(`[data-tab="${active}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  const tabClass = (on: boolean) =>
    cn(
      "group flex h-[34px] max-w-[200px] shrink-0 items-center rounded-t-xl border border-b-0 pl-2.5 pr-1 text-[13px] transition",
      on ? "border-line bg-paper font-semibold text-ink" : "border-transparent text-ink-3 hover:bg-sage/60",
    );

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-paper">
      {/* tab strip */}
      <div className="flex h-11 shrink-0 items-stretch border-b border-line bg-cream/70">
        <div ref={stripRef} role="tablist" aria-label="Study tools" className="scroll-thin flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-1.5 pt-1.5 [scrollbar-width:none]">
          <div className={tabClass(active === null)}>
            <button role="tab" aria-selected={active === null} onClick={() => focus(null)} className="flex min-w-0 items-center gap-1.5 py-1 pr-1.5 outline-offset-0">
              <BookOpenText className={cn("size-3.5 shrink-0", active === null ? "text-moss" : "text-muted")} />
              <span className="truncate">Study tools</span>
            </button>
          </div>
          {tabs.map((t) => {
            const Icon = TOOL_BY_KIND[t.kind as StudyKind]?.icon ?? BookOpenText;
            const on = t.key === active;
            return (
              <div key={t.key} data-tab={t.key} className={tabClass(on)}>
                <button role="tab" aria-selected={on} onClick={() => focus(t.key)} className="flex min-w-0 items-center gap-1.5 py-1 outline-offset-0">
                  <Icon className={cn("size-3.5 shrink-0", on ? "text-moss" : "text-muted")} />
                  <span className="truncate">{shortTitle(t.title, 24)}</span>
                </button>
                <button
                  onClick={() => closeTab(t.key)}
                  className={cn("ml-0.5 rounded-md p-1 text-muted hover:bg-sage hover:text-ink", !on && "opacity-0 group-hover:opacity-100 focus:opacity-100")}
                  aria-label={`Close ${t.title}`}
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {/* tools home */}
        <div className={cn("@container h-full min-h-0 flex-col", active === null ? "flex" : "hidden")}>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
            <div className="mx-auto flex max-w-2xl animate-rise flex-col gap-5 pb-4">
              <div>
                <h2 className="font-display text-[22px] font-extrabold leading-tight tracking-[-0.03em]">Study tools</h2>
                <p className="mt-1 text-[14px] leading-relaxed text-muted">
                  Summaries, notes, quizzes, study plans and whiteboard lessons made from{" "}
                  <span className="font-semibold text-ink-3">{data.document.title}</span>.
                </p>
              </div>
              <ToolGrid onOpen={openTool} busyKind={busyKind} readyKinds={readyKinds} />
              {recentSets.length > 0 && (
                <div>
                  <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Made from this document</h3>
                  <ul className="flex flex-col gap-1.5">
                    {recentSets.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => openSetTab(s.id, s.kind, s.title)}
                          className="flex w-full items-center gap-2 rounded-xl border border-line bg-paper px-3 py-2.5 text-left text-[14px] text-ink-2 transition hover:border-moss/40 hover:bg-sage/40"
                        >
                          <span className="shrink-0 text-[12px] font-semibold text-moss">{KIND_LABEL[s.kind] ?? "Study set"}</span>
                          <span className="min-w-0 flex-1 truncate">{s.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>

        {tabs.map((t) =>
          t.type === "set" ? (
            <div key={t.key} className={cn("h-full min-h-0 flex-col", t.key === active ? "flex" : "hidden")}>
              <StudySetView
                setId={t.setId}
                spaceKind={data.space.kind}
                onStatusChange={onSetsChanged}
                onJump={onJumpPage}
                onOpenTool={openTool}
                onDeleted={() => {
                  closeTab(t.key);
                  onSetsChanged?.();
                }}
              />
            </div>
          ) : null,
        )}
      </div>

      {toast && (
        <div role="status" className="absolute inset-x-3 bottom-6 z-30 mx-auto max-w-md animate-rise rounded-xl bg-ink px-4 py-2.5 text-center text-[13px] font-medium text-paper shadow-[var(--shadow-lift)]">
          {toast}
        </div>
      )}
    </div>
  );
}
