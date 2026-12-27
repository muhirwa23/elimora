"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, History, MessageSquare, Pencil, Plus, Trash2, X } from "lucide-react";
import { api, useApi, type Me } from "@/lib/client/api";
import { cn, Spinner } from "@/components/ui";
import { StudySetView } from "@/components/study/StudySetView";
import { KIND_LABEL, type StudyKind } from "@/lib/study/schemas";
import { parseTabs, shortTitle, type Citation, type TabRef } from "../lib";
import type { AskRequest, DocResponse } from "../types";
import { ChatTab } from "./ChatTab";
import { TOOL_BY_KIND } from "./tools";

let tabSeq = 0;
const newKey = () => `t${Date.now().toString(36)}${(tabSeq++).toString(36)}`;
const draftChat = (): TabRef => ({ type: "chat", key: newKey(), chatId: null, title: "New chat" });

interface ChatRow {
  id: string;
  title: string;
  updatedAt: string;
}

export interface LearnPanelProps {
  data: DocResponse;
  me: Me | undefined;
  suggestions: string[];
  ask: AskRequest | null;
  initialSetId: string | null;
  /** Study tool to create and open on arrival (?tool=). */
  initialTool?: string | null;
  /** What the user typed on the home page, used as the tool's focus (?focus=). */
  initialFocus?: string | null;
  onCite: (c: Citation) => void;
  onJumpPage: (page: number) => void;
  /** called after a study set is made, so the document's set list can refresh */
  onSetsChanged?: () => void;
}

export function LearnPanel({ data, me, suggestions, ask, initialSetId, initialTool, initialFocus, onCite, onJumpPage, onSetsChanged }: LearnPanelProps) {
  const docId = data.document.id;
  const storageKey = `elimora:tabs:${docId}`;
  const [state, setState] = useState<{ tabs: TabRef[]; active: string | null }>(() => {
    let savedRaw: string | null = null;
    // Storage can be unavailable (private mode, blocked site data); the tabs then just start fresh.
    try {
      savedRaw = typeof window === "undefined" ? null : localStorage.getItem(storageKey);
    } catch {
      savedRaw = null;
    }
    const saved = parseTabs(savedRaw);
    if (saved.tabs.length) return saved;
    const t = draftChat();
    return { tabs: [t], active: t.key };
  });
  const { tabs, active } = state;
  const [toast, setToast] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const { data: chatList, mutate: refreshChats } = useApi<{ chats: ChatRow[] }>(`/api/documents/${docId}/chats`);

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

  const focus = useCallback((key: string) => setState((s) => ({ ...s, active: key })), []);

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
      try {
        const body: Record<string, unknown> = { kind };
        if (options && Object.keys(options).length) body.options = options;
        const res = await api<{ id: string; existing: boolean }>(`/api/documents/${docId}/study-sets`, { body });
        const focusTopic = typeof options?.focus === "string" && options.focus ? `: ${options.focus}` : "";
        openSetTab(res.id, kind, `${KIND_LABEL[kind]}${focusTopic}`);
        if (!res.existing) onSetsChanged?.();
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Could not open that tool.");
      }
    },
    [docId, openSetTab, showToast, onSetsChanged],
  );

  const newChat = useCallback(() => {
    setState((s) => {
      const t = draftChat();
      return { tabs: [...s.tabs, t].slice(-12), active: t.key };
    });
  }, []);

  const closeTab = (key: string) => {
    setState((s) => {
      const idx = s.tabs.findIndex((t) => t.key === key);
      const rest = s.tabs.filter((t) => t.key !== key);
      if (!rest.length) {
        const t = draftChat();
        return { tabs: [t], active: t.key };
      }
      const nextActive = s.active === key ? rest[Math.max(0, idx - 1)].key : s.active;
      return { tabs: rest, active: nextActive };
    });
  };

  const onChatCreated = useCallback(
    (tabKey: string, chatId: string, title: string) => {
      setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.key === tabKey && t.type === "chat" ? { ...t, chatId, title } : t)) }));
      window.setTimeout(() => refreshChats(), 1500);
    },
    [refreshChats],
  );

  const openChat = (row: ChatRow) => {
    setHistoryOpen(false);
    setState((s) => {
      const existing = s.tabs.find((t) => t.type === "chat" && t.chatId === row.id);
      if (existing) return { ...s, active: existing.key };
      const t: TabRef = { type: "chat", key: newKey(), chatId: row.id, title: row.title };
      return { tabs: [...s.tabs, t].slice(-12), active: t.key };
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

  // Selected text from the viewer goes to the open chat (or a new one).
  const [askFor, setAskFor] = useState<{ key: string; req: AskRequest } | null>(null);
  const lastAsk = useRef<number | null>(null);
  useEffect(() => {
    if (!ask || lastAsk.current === ask.nonce) return;
    lastAsk.current = ask.nonce;
    const current = tabs.find((t) => t.key === active);
    if (current?.type === "chat") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- routes an external request to a tab
      setAskFor({ key: current.key, req: ask });
    } else {
      const t = draftChat();
      setState((s) => ({ tabs: [...s.tabs, t].slice(-12), active: t.key }));
      setAskFor({ key: t.key, req: ask });
    }
  }, [ask, tabs, active]);

  const readyKinds = useMemo(() => new Set(data.studySets.filter((s) => s.status === "ready").map((s) => s.kind as string)), [data.studySets]);
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>(`[data-tab="${active}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-paper">
      {/* tab strip */}
      <div className="flex h-11 shrink-0 items-stretch border-b border-line bg-cream/70">
        <div ref={stripRef} role="tablist" aria-label="Open chats and tools" className="scroll-thin flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-1.5 pt-1.5 [scrollbar-width:none]">
          {tabs.map((t) => {
            const Icon = t.type === "set" ? (TOOL_BY_KIND[t.kind as StudyKind]?.icon ?? MessageSquare) : MessageSquare;
            const on = t.key === active;
            return (
              <div
                key={t.key}
                data-tab={t.key}
                className={cn(
                  "group flex h-[34px] max-w-[200px] shrink-0 items-center rounded-t-xl border border-b-0 pl-2.5 pr-1 text-[13px] transition",
                  on ? "border-line bg-paper font-semibold text-ink" : "border-transparent text-ink-3 hover:bg-sage/60",
                )}
              >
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
        <div className="flex shrink-0 items-center gap-0.5 border-l border-line px-1.5">
          <button onClick={newChat} className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-sage hover:text-ink" aria-label="New chat" title="New chat">
            <Plus className="size-4" />
          </button>
          <button
            onClick={() => setHistoryOpen((v) => !v)}
            className={cn("grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-sage hover:text-ink", historyOpen && "bg-sage text-ink")}
            aria-label="Earlier chats"
            title="Earlier chats"
            aria-expanded={historyOpen}
          >
            <History className="size-4" />
          </button>
        </div>
      </div>

      {historyOpen && (
        <ChatHistory
          chats={chatList?.chats}
          onClose={() => setHistoryOpen(false)}
          onOpen={openChat}
          onRenamed={(id, title) => {
            setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.type === "chat" && t.chatId === id ? { ...t, title } : t)) }));
            refreshChats();
          }}
          onDeleted={(id) => {
            const tab = tabs.find((t) => t.type === "chat" && t.chatId === id);
            if (tab) closeTab(tab.key);
            refreshChats();
          }}
        />
      )}

      {/* bodies: all open tabs stay mounted so a streaming answer isn't lost */}
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) =>
          t.type === "chat" ? (
            <ChatTab
              key={t.key}
              tabKey={t.key}
              chatId={t.chatId}
              active={t.key === active}
              docId={docId}
              docTitle={data.document.title}
              docKind={data.document.kind}
              spaceId={data.space.id}
              spaceKind={data.space.kind}
              me={me}
              suggestions={suggestions}
              readyKinds={readyKinds}
              incoming={askFor?.key === t.key ? askFor.req : null}
              onChatCreated={onChatCreated}
              onOpenTool={openTool}
              onCite={onCite}
            />
          ) : (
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
          ),
        )}
      </div>

      {toast && (
        <div role="status" className="absolute inset-x-3 bottom-24 z-30 mx-auto max-w-md animate-rise rounded-xl bg-ink px-4 py-2.5 text-center text-[13px] font-medium text-paper shadow-[var(--shadow-lift)]">
          {toast}
        </div>
      )}
    </div>
  );
}

function ChatHistory({
  chats,
  onClose,
  onOpen,
  onRenamed,
  onDeleted,
}: {
  chats: ChatRow[] | undefined;
  onClose: () => void;
  onOpen: (c: ChatRow) => void;
  onRenamed: (id: string, title: string) => void;
  onDeleted: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rename = async (id: string) => {
    const title = draft.trim();
    setEditing(null);
    if (!title) return;
    try {
      await api(`/api/chats/${id}`, { method: "PATCH", body: { title } });
      onRenamed(id, title);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rename the chat.");
    }
  };
  const remove = async (id: string) => {
    setConfirmDel(null);
    try {
      await api(`/api/chats/${id}`, { method: "DELETE" });
      onDeleted(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the chat.");
    }
  };

  return (
    <>
      <div className="absolute inset-0 top-11 z-20 bg-ink/10" onClick={onClose} aria-hidden />
      <div className="absolute right-2 top-12 z-30 w-[min(340px,calc(100%-16px))] animate-rise rounded-2xl border border-line bg-paper shadow-[var(--shadow-lift)]" role="dialog" aria-label="Earlier chats">
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h2 className="text-[14px] font-bold">Earlier chats</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-muted hover:bg-sage" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="scroll-thin max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
          {!chats && (
            <div className="grid place-items-center py-6">
              <Spinner />
            </div>
          )}
          {chats?.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-muted">No chats about this document yet.</p>}
          {error && <p className="m-1.5 rounded-lg bg-coral/10 px-2.5 py-1.5 text-[12.5px] text-coral">{error}</p>}
          <ul>
            {chats?.map((c) => (
              <li key={c.id} className="group flex items-center gap-1 rounded-xl px-1 hover:bg-sage/60">
                {editing === c.id ? (
                  <form
                    className="flex flex-1 items-center gap-1 py-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void rename(c.id);
                    }}
                  >
                    <input
                      autoFocus
                      value={draft}
                      maxLength={120}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                      aria-label="Chat name"
                      className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-paper px-2 text-[13px] outline-none focus:border-moss"
                    />
                    <button type="submit" className="rounded-lg p-1.5 text-moss hover:bg-paper" aria-label="Save name">
                      <Check className="size-4" />
                    </button>
                  </form>
                ) : confirmDel === c.id ? (
                  <div className="flex flex-1 items-center gap-2 px-2 py-2 text-[13px]">
                    <span className="flex-1">Delete this chat?</span>
                    <button onClick={() => remove(c.id)} className="rounded-lg bg-coral px-2.5 py-1 text-[12px] font-semibold text-white">
                      Delete
                    </button>
                    <button onClick={() => setConfirmDel(null)} className="rounded-lg px-2 py-1 text-[12px] font-semibold text-ink-3 hover:bg-paper">
                      Keep
                    </button>
                  </div>
                ) : (
                  <>
                    <button onClick={() => onOpen(c)} className="min-w-0 flex-1 px-2 py-2 text-left">
                      <span className="block truncate text-[13.5px] font-medium text-ink">{c.title}</span>
                      <span className="block text-[11.5px] text-muted">{when(c.updatedAt)}</span>
                    </button>
                    <button
                      onClick={() => {
                        setEditing(c.id);
                        setDraft(c.title);
                      }}
                      className="rounded-lg p-1.5 text-muted opacity-70 hover:bg-paper hover:text-ink group-hover:opacity-100"
                      aria-label={`Rename ${c.title}`}
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      onClick={() => setConfirmDel(c.id)}
                      className="rounded-lg p-1.5 text-muted opacity-70 hover:bg-paper hover:text-coral group-hover:opacity-100"
                      aria-label={`Delete ${c.title}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

function when(iso: string): string {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d ago`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
