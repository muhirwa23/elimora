"use client";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowUp, Brain, Check, Copy, CornerDownRight, GraduationCap, Info, Mic, MicOff, Quote, Sparkles, Square, X } from "lucide-react";
import { api, ApiError, streamNdjson, useApi, type Me } from "@/lib/client/api";
import { isNetworkError, isOnline } from "@/lib/client/offline";
import { cn, Spinner } from "@/components/ui";
import { RetryNote } from "@/components/offline/RetryNote";
import type { StudyKind } from "@/lib/study/schemas";
import { answerForClipboard, shortTitle, visibleStreamText, type Citation } from "../lib";
import type { AskRequest } from "../types";
import { CHECKED_NOTICE } from "@/lib/safety/replies";
import { TOOL_BY_KIND, ToolGrid } from "./tools";

const AnswerMarkdown = dynamic(() => import("./AnswerMarkdown"), {
  loading: () => <div className="h-5 w-40 rounded bg-sage/70 motion-safe:animate-pulse" />,
});

type ToolName = StudyKind | "exam";

interface Msg {
  key: string;
  id?: string;
  role: "user" | "assistant";
  content: string;
  selection?: string | null;
  citations: Citation[];
  followups: string[];
  tool: ToolName | null;
  offline?: boolean;
  streaming?: boolean;
  status?: string | null;
  error?: string | null;
  blocked?: boolean;
  /** The safety check answered with a fixed reply (no AI answer). */
  safety?: "urgent" | "notice";
  /** The tutor is paused for this student by a safety contact: the note offers an appeal. */
  paused?: boolean;
  stopped?: boolean;
  /** The question this answers, so a broken answer can be asked again. */
  ask?: { content: string; selection: string | null };
}

/** A question that never reached the server: it stays in the box, with a note and Retry. */
interface NotSent {
  content: string;
  selection: string | null;
  message: string;
  offline: boolean;
}

const OFFLINE_NOTE = "You're offline. Your question is still in the box. Send it when you're back online.";
const DROPPED_NOTE = "Your question didn't reach the tutor. It's still in the box. Check your connection and try again.";

interface ServerMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[] | null;
  extras: { followups?: string[]; tool?: ToolName | null; offline?: boolean; safety?: { severity?: "urgent" | "notice" } } | null;
}

const MODEL_KEY = "elimora:model";
function readStoredModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}
const TOOL_OFFER: Record<ToolName, string> = {
  whiteboard: "Start a whiteboard lesson on this",
  flashcards: "Make flashcards from this",
  quiz: "Quiz me on this",
  summary: "Open the summary",
  notes: "Open the study notes",
  podcast: "Play an audio recap",
  lesson_plan: "Make a study plan",
  chapters: "Open the chapter map",
  exam: "Go to practice exams",
};

let keySeq = 0;
const nextKey = () => `m${Date.now().toString(36)}${(keySeq++).toString(36)}`;

export interface ChatTabProps {
  tabKey: string;
  chatId: string | null;
  active: boolean;
  docId: string;
  docTitle: string;
  docKind?: string;
  spaceId: string;
  spaceKind: "class" | "personal";
  me: Me | undefined;
  suggestions: string[];
  readyKinds: Set<string>;
  incoming: AskRequest | null;
  onChatCreated: (tabKey: string, chatId: string, title: string) => void;
  onOpenTool: (kind: StudyKind, options?: Record<string, unknown>) => Promise<void> | void;
  onCite: (c: Citation) => void;
}

export function ChatTab(props: ChatTabProps) {
  const { tabKey, chatId, active, docId, docTitle, docKind, spaceId, spaceKind, me, suggestions, readyKinds, incoming, onChatCreated, onOpenTool, onCite } = props;
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [selection, setSelection] = useState<string | null>(null);
  const [scope, setScope] = useState<"document" | "space">("document");
  const [model, setModel] = useState<string>(() => (typeof window === "undefined" ? "" : (readStoredModel() ?? "")));
  const [busy, setBusy] = useState(false);
  const [notSent, setNotSent] = useState<NotSent | null>(null);
  const [toolBusy, setToolBusy] = useState<StudyKind | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [createdHere, setCreatedHere] = useState(false);
  const chatIdRef = useRef(chatId);
  useEffect(() => {
    if (chatId) chatIdRef.current = chatId;
  }, [chatId]);

  // Load an existing chat once (not one this tab just made).
  const { data: loaded, isLoading } = useApi<{ messages: ServerMessage[] }>(chatId && !createdHere ? `/api/chats/${chatId}` : null, {
    revalidateIfStale: false,
    shouldRetryOnError: false,
  });
  const [seeded, setSeeded] = useState(false);
  if (loaded && !seeded) {
    setSeeded(true);
    if (!messages.length) {
      setMessages(
        loaded.messages.map((m) => ({
          key: m.id,
          id: m.id,
          role: m.role,
          content: m.content,
          citations: m.citations ?? [],
          followups: m.extras?.followups ?? [],
          tool: m.extras?.tool ?? null,
          offline: m.extras?.offline,
          safety: m.role === "assistant" ? m.extras?.safety?.severity : undefined,
        })),
      );
    }
  }

  // Keep the newest message in view.
  const stick = useRef(true);
  const onListScroll = () => {
    const el = listRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // The list already has its own "Auto" choice (no model picked), so the server's "auto" entry is left out.
  const models = (me?.ai.models ?? []).filter((m) => m.id !== "auto");
  const connected = me?.ai.connected ?? true;
  const needsConsent = me?.user.needsGuardianConsent ?? false;

  const patchMsg = useCallback((key: string, patch: Partial<Msg> | ((m: Msg) => Partial<Msg>)) => {
    setMessages((list) => list.map((m) => (m.key === key ? { ...m, ...(typeof patch === "function" ? patch(m) : patch) } : m)));
  }, []);

  const send = useCallback(
    async (text: string, sel: string | null = selection) => {
      const content = text.trim();
      if (!content || busy) return;
      // Keep the question in the box until the server has it, so a dropped connection loses nothing.
      const keepInBox = () => {
        setInput((cur) => (cur.trim() ? cur : content));
        setSelection((cur) => cur ?? sel);
      };
      if (!isOnline()) {
        keepInBox();
        setNotSent({ content, selection: sel, message: OFFLINE_NOTE, offline: true });
        return;
      }
      setNotSent(null);
      setBusy(true);
      stick.current = true;
      const userMsg: Msg = { key: nextKey(), role: "user", content, selection: sel, citations: [], followups: [], tool: null };
      const aKey = nextKey();
      const answer: Msg = {
        key: aKey,
        role: "assistant",
        content: "",
        citations: [],
        followups: [],
        tool: null,
        streaming: true,
        status: "Reading your notes",
        ask: { content, selection: sel },
      };
      setMessages((list) => [...list, userMsg, answer]);
      let accepted = false;
      const accept = () => {
        if (accepted) return;
        accepted = true;
        setInput((cur) => (cur.trim() === content ? "" : cur));
        setSelection((cur) => (cur === sel ? null : cur));
      };
      const dropPair = () => setMessages((list) => list.filter((m) => m.key !== userMsg.key && m.key !== aKey));
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let raw = "";
      let sources: Citation[] = [];
      let frame = 0;
      const flush = () => {
        frame = 0;
        patchMsg(aKey, { content: visibleStreamText(raw) });
      };
      try {
        let id = chatIdRef.current;
        if (!id) {
          const { chat } = await api<{ chat: { id: string } }>("/api/chats", { body: { spaceId, documentId: docId } });
          id = chat.id;
          setCreatedHere(true);
          chatIdRef.current = id;
          onChatCreated(tabKey, id, shortTitle(content, 40));
        }
        await streamNdjson(
          `/api/chats/${id}/messages`,
          { content, model: model || null, selection: sel || null, scope },
          (ev) => {
            // The server has the question once it starts answering (or says why it can't).
            accept();
            switch (ev.type) {
              case "status":
                patchMsg(aKey, { status: String(ev.text ?? "") });
                break;
              case "sources":
                sources = (ev.sources as Citation[]) ?? [];
                patchMsg(aKey, { citations: sources });
                break;
              case "delta":
                raw += String(ev.text ?? "");
                if (!frame) frame = requestAnimationFrame(flush);
                break;
              case "done":
                cancelAnimationFrame(frame);
                frame = 0;
                patchMsg(aKey, {
                  id: String(ev.messageId ?? ""),
                  content: String(ev.content ?? visibleStreamText(raw)),
                  citations: ((ev.citations as Citation[]) ?? []).length ? (ev.citations as Citation[]) : sources,
                  followups: (ev.followups as string[]) ?? [],
                  tool: (ev.tool as ToolName | null) ?? null,
                  offline: Boolean(ev.offline),
                  safety: (ev.safety as { severity?: "urgent" | "notice" } | undefined)?.severity,
                  streaming: false,
                  status: null,
                });
                break;
              case "error":
                cancelAnimationFrame(frame);
                frame = 0;
                patchMsg(aKey, { content: visibleStreamText(raw), streaming: false, status: null, error: String(ev.error ?? "Something went wrong.") });
                break;
            }
          },
          ctrl.signal,
        );
        if (!accepted) {
          // An empty reply: the question may not have been kept.
          dropPair();
          keepInBox();
          setNotSent({ content, selection: sel, offline: true, message: DROPPED_NOTE });
          return;
        }
        // Stream ended without "done" (e.g. connection dropped).
        patchMsg(aKey, (m) => (m.streaming ? { streaming: false, status: null, content: visibleStreamText(raw), error: m.error ?? (raw ? null : "The answer stopped early. Please try again.") } : {}));
      } catch (e) {
        cancelAnimationFrame(frame);
        const refused = e instanceof ApiError && (e.status === 403 || e.status === 423);
        if (!accepted && !refused) {
          // Never reached the tutor: take the bubbles back out and leave the question in the box.
          dropPair();
          keepInBox();
          if (!ctrl.signal.aborted) {
            const offline = isNetworkError(e) || !isOnline();
            setNotSent({
              content,
              selection: sel,
              offline,
              message: offline ? (isOnline() ? DROPPED_NOTE : OFFLINE_NOTE) : e instanceof Error && e.message ? e.message : "Something went wrong. Your question is still in the box.",
            });
          }
        } else if (ctrl.signal.aborted) {
          patchMsg(aKey, { content: visibleStreamText(raw), streaming: false, status: null, stopped: true });
        } else if (refused) {
          accept();
          patchMsg(aKey, { streaming: false, status: null, blocked: true, paused: (e as ApiError).status === 423, error: (e as ApiError).message });
        } else {
          patchMsg(aKey, {
            streaming: false,
            status: null,
            error: isNetworkError(e) ? "The connection dropped before the answer finished. Ask again when you're back online." : e instanceof Error ? e.message : "Something went wrong.",
          });
        }
      } finally {
        abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, selection, spaceId, docId, model, scope, tabKey, onChatCreated, patchMsg],
  );

  // Selected text sent over from the document viewer.
  const lastIncoming = useRef<number | null>(null);
  useEffect(() => {
    if (!incoming || lastIncoming.current === incoming.nonce) return;
    lastIncoming.current = incoming.nonce;
    if (incoming.question) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- text handed over from the viewer
      void send(incoming.question, incoming.selection);
    } else {
      setSelection(incoming.selection);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [incoming, send]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Stable callbacks so finished answers don't re-render while a new one streams.
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);
  const onFollowup = useCallback((q: string) => void sendRef.current(q, null), []);
  const onAskAgain = useCallback((ask: { content: string; selection: string | null }) => void sendRef.current(ask.content, ask.selection), []);

  const openTool = useCallback(
    async (kind: StudyKind, options?: Record<string, unknown>) => {
      setToolBusy(kind);
      try {
        await onOpenTool(kind, options);
      } finally {
        setToolBusy(null);
      }
    },
    [onOpenTool],
  );

  const loadingOld = Boolean(chatId) && !createdHere && isLoading && !messages.length;
  const empty = !messages.length && !loadingOld;
  const firstName = me?.user.name.split(/\s+/)[0];

  return (
    <div className={cn("@container h-full min-h-0 flex-col", active ? "flex" : "hidden")}>
      <div ref={listRef} onScroll={onListScroll} className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
        {loadingOld && (
          <div className="grid h-full place-items-center">
            <Spinner />
          </div>
        )}
        {empty && (
          <div className="mx-auto flex max-w-2xl animate-rise flex-col gap-5 pb-4">
            <div>
              <h2 className="font-display text-[22px] font-extrabold leading-tight tracking-[-0.03em]">
                {firstName ? `Hi ${firstName}, ready to learn?` : "Ready to learn?"}
              </h2>
              <p className="mt-1 text-[14px] leading-relaxed text-muted">
                Ask anything about <span className="font-semibold text-ink-3">{docTitle}</span>. {docKind === "video" ? "Every answer points to the moment in the video it came from." : "Every answer points to the page it came from."}
              </p>
            </div>
            <Recap spaceId={spaceId} disabled={needsConsent} onAsk={(q) => send(q, null)} />
            <div className="flex flex-col gap-1.5">
              {suggestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send(q, null)}
                  disabled={needsConsent}
                  className="group flex items-center gap-2 rounded-xl border border-line bg-paper px-3 py-2.5 text-left text-[14px] text-ink-2 transition hover:border-moss/40 hover:bg-sage/40 disabled:opacity-60"
                >
                  <CornerDownRight className="size-4 shrink-0 text-moss" />
                  <span>{q}</span>
                </button>
              ))}
            </div>
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Study tools</h3>
              <ToolGrid onOpen={openTool} busyKind={toolBusy} readyKinds={readyKinds} />
            </div>
          </div>
        )}
        {!empty && (
          <div className="mx-auto flex max-w-2xl flex-col gap-4">
            {messages.map((m) =>
              m.role === "user" ? (
                <UserBubble key={m.key} msg={m} />
              ) : (
                <Answer
                  key={m.key}
                  msg={m}
                  docId={docId}
                  spaceId={spaceId}
                  onCite={onCite}
                  onFollowup={onFollowup}
                  onAskAgain={onAskAgain}
                  onTool={openTool}
                  toolBusy={toolBusy}
                  busy={busy}
                />
              ),
            )}
          </div>
        )}
      </div>

      {notSent && (
        <div className="shrink-0 px-3 pt-2 sm:px-4">
          <RetryNote
            className="mx-auto max-w-2xl"
            offline={notSent.offline}
            busy={busy}
            retryLabel="Send again"
            onRetry={() => {
              // Send what is in the box now (the student may have changed it), or the kept question.
              const text = input.trim() || notSent.content;
              void send(text, selection ?? notSent.selection);
            }}
          >
            {notSent.message}
          </RetryNote>
        </div>
      )}
      <Composer
        input={input}
        setInput={setInput}
        inputRef={inputRef}
        busy={busy}
        onSend={() => send(input)}
        onStop={() => abortRef.current?.abort()}
        selection={selection}
        clearSelection={() => setSelection(null)}
        scope={scope}
        setScope={setScope}
        spaceKind={spaceKind}
        models={models}
        model={model}
        setModel={(v) => {
          setModel(v);
          try {
            localStorage.setItem(MODEL_KEY, v);
          } catch {
            /* storage unavailable */
          }
        }}
        connected={connected}
        needsConsent={needsConsent}
        lang={me?.user.language}
      />
    </div>
  );
}

const UserBubble = memo(function UserBubble({ msg }: { msg: Msg }) {
  return (
    <div className="flex flex-col items-end gap-1">
      {msg.selection && (
        <div className="max-w-[85%] rounded-xl border-l-[3px] border-lime bg-sage/60 px-3 py-1.5 text-[12.5px] leading-snug text-ink-3">
          <span className="line-clamp-3">{msg.selection}</span>
        </div>
      )}
      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-ink px-3.5 py-2.5 text-[14.5px] leading-relaxed text-paper">{msg.content}</div>
    </div>
  );
});

const Answer = memo(function Answer({
  msg,
  docId,
  spaceId,
  onCite,
  onFollowup,
  onAskAgain,
  onTool,
  toolBusy,
  busy,
}: {
  msg: Msg;
  docId: string;
  spaceId: string;
  onCite: (c: Citation) => void;
  onFollowup: (q: string) => void;
  onAskAgain: (ask: { content: string; selection: string | null }) => void;
  onTool: (kind: StudyKind) => void;
  toolBusy: StudyKind | null;
  busy: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerForClipboard(msg.content, msg.citations));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <div className="flex gap-2.5" data-testid="chat-answer" data-streaming={msg.streaming ? "true" : "false"}>
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-lime text-ink" aria-hidden>
        <GraduationCap className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        {msg.streaming && !msg.content && (
          <p className="flex items-center gap-2 py-1 text-[14px] text-muted" role="status">
            <span className="flex gap-0.5" aria-hidden>
              {[0, 1, 2].map((i) => (
                <span key={i} className="size-1.5 rounded-full bg-moss motion-safe:animate-bounce" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </span>
            {msg.status || "Thinking"}…
          </p>
        )}
        {msg.content &&
          (msg.safety ? (
            <div className="rounded-2xl bg-sage/60 px-3.5 py-2.5" data-testid="safety-reply" data-severity={msg.safety}>
              <AnswerMarkdown content={msg.content} citations={[]} docId={docId} onCite={onCite} />
            </div>
          ) : (
            <div className="contents" data-testid="answer-text">
              <AnswerMarkdown content={msg.content} citations={msg.citations} docId={docId} onCite={onCite} />
            </div>
          ))}
        {msg.streaming && msg.content && <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 rounded-sm bg-moss/60 motion-safe:animate-pulse" aria-hidden />}
        {msg.stopped && <p className="mt-1 text-[12px] text-muted">You stopped this answer.</p>}
        {msg.error &&
          (msg.blocked ? (
            <div className="mt-1 rounded-xl bg-amber/15 px-3 py-2 text-[13.5px] leading-snug text-[#7a4a1d]" data-testid={msg.paused ? "tutor-paused" : undefined}>
              <p className="flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                {msg.error}
              </p>
              {msg.paused && <PauseAppeal spaceId={spaceId} />}
            </div>
          ) : (
            <div className="mt-1 flex flex-wrap items-center gap-2 rounded-xl bg-coral/10 px-3 py-2 text-[13.5px] text-coral">
              <span className="min-w-0 flex-1">{msg.error}</span>
              {msg.ask && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAskAgain(msg.ask!)}
                  className="inline-flex min-h-9 items-center rounded-lg border border-coral/30 bg-paper px-3 text-[13px] font-semibold text-ink transition hover:bg-cream disabled:opacity-50"
                >
                  Ask again
                </button>
              )}
            </div>
          ))}
        {!msg.streaming && msg.content && (
          <>
            {msg.offline && <p className="mt-1 text-[12px] text-muted">Quoted straight from your notes (no AI model is connected).</p>}
            <div className="mt-1.5 flex items-center gap-1">
              <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-muted transition hover:bg-sage hover:text-ink" aria-label="Copy answer">
                {copied ? <Check className="size-3.5 text-moss" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            {msg.tool && (
              <div className="mt-2 flex items-center gap-3 rounded-2xl border border-moss/25 bg-sage/50 p-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-paper text-moss">
                  {msg.tool !== "exam" && TOOL_BY_KIND[msg.tool] ? (
                    (() => {
                      const Icon = TOOL_BY_KIND[msg.tool].icon;
                      return <Icon className="size-[18px]" />;
                    })()
                  ) : (
                    <GraduationCap className="size-[18px]" />
                  )}
                </span>
                <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug">{TOOL_OFFER[msg.tool] ?? "Open this study tool"}</span>
                {msg.tool === "exam" ? (
                  <Link href={`/app/spaces/${spaceId}`} className="shrink-0 rounded-lg bg-ink px-3 py-1.5 text-[13px] font-semibold text-paper hover:bg-ink-3">
                    Open
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => onTool(msg.tool as StudyKind)}
                    disabled={toolBusy !== null}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[13px] font-semibold text-paper hover:bg-ink-3 disabled:opacity-60"
                  >
                    {toolBusy === msg.tool && <Spinner className="size-3.5 text-lime" />}
                    Start
                  </button>
                )}
              </div>
            )}
            {msg.followups.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {msg.followups.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={busy}
                    onClick={() => onFollowup(q)}
                    className="rounded-full border border-line bg-paper px-3 py-1.5 text-left text-[13px] font-medium text-ink-2 transition hover:border-moss/40 hover:bg-sage/50 disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
});

/* ---------- composer ---------- */

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

const SPEECH_LANG: Record<string, string> = { en: "en-GB", fr: "fr-FR", rw: "rw-RW", sw: "sw-KE" };

function Composer({
  input,
  setInput,
  inputRef,
  busy,
  onSend,
  onStop,
  selection,
  clearSelection,
  scope,
  setScope,
  spaceKind,
  models,
  model,
  setModel,
  connected,
  needsConsent,
  lang,
}: {
  input: string;
  setInput: (v: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  onSend: () => void;
  onStop: () => void;
  selection: string | null;
  clearSelection: () => void;
  scope: "document" | "space";
  setScope: (s: "document" | "space") => void;
  spaceKind: "class" | "personal";
  models: { id: string; label: string }[];
  model: string;
  setModel: (v: string) => void;
  connected: boolean;
  needsConsent: boolean;
  lang?: string;
}) {
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRec | null>(null);
  const [canDictate, setCanDictate] = useState(false);
  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- feature check after mount
    setCanDictate(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => recRef.current?.stop();
  }, []);

  // Grow the textarea with its text.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input, inputRef]);

  const dictate = () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = SPEECH_LANG[lang ?? "en"] ?? "en-GB";
    rec.interimResults = false;
    rec.continuous = false;
    const base = input;
    rec.onresult = (e) => {
      let said = "";
      for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
      setInput((base ? base.trimEnd() + " " : "") + said.trim());
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const disabled = needsConsent;
  return (
    <div className="shrink-0 border-t border-line bg-paper px-3 pb-3 pt-2 sm:px-4">
      <div className="mx-auto max-w-2xl">
        {needsConsent ? (
          <p className="mb-2 flex gap-2 rounded-xl bg-amber/15 px-3 py-2 text-[12.5px] leading-snug text-[#7a4a1d]">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            The tutor opens once your school records a parent or guardian&apos;s consent. You can read and highlight in the meantime.
          </p>
        ) : (
          !connected && (
            <p className="mb-2 flex gap-2 rounded-xl bg-sage/70 px-3 py-2 text-[12.5px] leading-snug text-ink-3">
              <Info className="mt-0.5 size-3.5 shrink-0 text-moss" />
              No AI model connected yet: answers quote your notes. An admin can connect one in Settings.
            </p>
          )
        )}
        {selection && (
          <div className="mb-2 flex items-start gap-2 rounded-xl border-l-[3px] border-lime bg-sage/60 py-1.5 pl-2.5 pr-1.5">
            <Quote className="mt-0.5 size-3.5 shrink-0 text-moss" />
            <p className="line-clamp-2 min-w-0 flex-1 text-[12.5px] leading-snug text-ink-3">{selection}</p>
            <button type="button" onClick={clearSelection} className="rounded-md p-1 text-muted hover:bg-paper hover:text-ink" aria-label="Remove the selected text">
              <X className="size-3.5" />
            </button>
          </div>
        )}
        <div className="rounded-2xl border border-line bg-paper transition focus-within:border-moss focus-within:ring-4 focus-within:ring-lime/40" data-checked-note={spaceKind}>
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            disabled={disabled}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!busy) onSend();
              }
            }}
            placeholder={selection ? "What would you like to know about this?" : "Ask your tutor…"}
            aria-label="Message the tutor"
            className="block max-h-[180px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-[15px] leading-snug text-ink outline-none placeholder:text-muted/70"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            <select
              aria-label="Scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as "document" | "space")}
              className="h-8 max-w-[45%] truncate rounded-lg bg-sage/70 px-2 text-[12px] font-semibold text-ink-3 outline-none hover:bg-sage"
            >
              <option value="document">This document</option>
              <option value="space">{spaceKind === "class" ? "Whole class" : "All my files"}</option>
            </select>
            {models.length > 0 && (
              <select
                aria-label="AI model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-8 max-w-[38%] truncate rounded-lg px-2 text-[12px] font-semibold text-muted outline-none hover:bg-sage"
              >
                <option value="">Auto</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}
            <span className="flex-1" />
            {canDictate && !busy && (
              <button
                type="button"
                onClick={dictate}
                disabled={disabled}
                className={cn("grid size-8 place-items-center rounded-lg text-muted transition hover:bg-sage hover:text-ink", listening && "bg-coral/15 text-coral motion-safe:animate-pulse")}
                aria-label={listening ? "Stop dictation" : "Speak your question"}
                aria-pressed={listening}
              >
                {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
              </button>
            )}
            {busy ? (
              <button type="button" onClick={onStop} className="grid size-8 place-items-center rounded-lg bg-ink text-paper hover:bg-ink-3" aria-label="Stop the answer">
                <Square className="size-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSend}
                disabled={!input.trim() || disabled}
                className="grid size-8 place-items-center rounded-lg bg-lime text-ink transition hover:bg-lime-2 disabled:bg-sage disabled:text-muted"
                aria-label="Send"
              >
                <ArrowUp className="size-4" />
              </button>
            )}
          </div>
        </div>
        <p className="mt-1.5 text-center text-[11.5px] leading-snug text-muted" data-testid="safety-note">
          {spaceKind === "class" ? CHECKED_NOTICE : "Messages are checked to keep you safe."}{" "}
          <Link href="/privacy#safety-checks" className="font-semibold underline-offset-2 hover:underline">
            How this works
          </Link>
        </p>
      </div>
    </div>
  );
}

/** A paused student writes once to the safety contacts, in their own words. */
function PauseAppeal({ spaceId }: { spaceId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");
  async function send() {
    setState("sending");
    try {
      await api("/api/me/safety/appeal", { body: { spaceId, text: text.trim() } });
      setState("sent");
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't send it. Try again.");
      setState("error");
    }
  }
  if (state === "sent") return <p className="mt-2 text-[13px]" data-testid="appeal-sent">Sent. A staff member will read it.</p>;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 inline-flex min-h-9 items-center rounded-lg border border-[#7a4a1d]/30 bg-paper px-3 text-[13px] font-semibold text-ink">
        Appeal
      </button>
    );
  return (
    <div className="mt-2 grid gap-2">
      <label className="grid gap-1 text-[12.5px] font-semibold">
        Tell the staff why the tutor should be turned back on
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={3} className="rounded-lg border border-line bg-paper px-2.5 py-2 text-[14px] font-normal text-ink" />
      </label>
      {state === "error" && <p className="text-[12.5px] text-coral">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={text.trim().length < 3 || state === "sending"} onClick={send} className="inline-flex min-h-9 items-center rounded-lg bg-ink px-3 text-[13px] font-semibold text-paper disabled:opacity-50">
          {state === "sending" ? "Sending…" : "Send appeal"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="inline-flex min-h-9 items-center rounded-lg px-3 text-[13px] font-semibold text-muted">
          Cancel
        </button>
      </div>
    </div>
  );
}

interface RecapData {
  due: { key: string; label: string; status: string }[];
  mistake: { key: string; label: string; text: string } | null;
  strong: number;
  total: number;
  paused: boolean;
}

/**
 * "Since last time": what the tutor remembers from the student's own answers in this class, read from memory
 * with no AI call. Going over a mistake again sends a question that the tutor answers with that mistake in mind.
 */
function Recap({ spaceId, disabled, onAsk }: { spaceId: string; disabled: boolean; onAsk: (q: string) => void }) {
  const { data } = useApi<RecapData>(`/api/spaces/${spaceId}/recap`);
  if (!data || (!data.due.length && !data.mistake)) return null;
  const others = data.due.filter((d) => d.key !== data.mistake?.key);
  return (
    <div className="rounded-2xl border border-moss/25 bg-sage/40 p-4" data-testid="chat-recap">
      <div className="mb-1.5 flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-moss">
        <Brain className="size-4" /> Since last time
      </div>
      {data.mistake && (
        <p className="text-[14px] leading-relaxed text-ink-2">
          Last time on <span className="font-semibold">{data.mistake.label}</span>: {data.mistake.text}
        </p>
      )}
      {others.length > 0 && (
        <p className="mt-1 text-[14px] leading-relaxed text-ink-2">
          {others.length === 1 ? "1 idea is" : `${others.length} ideas are`} due for review: {others.map((d) => d.label).join(", ")}.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {data.mistake && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAsk(`Explain "${data.mistake!.label}" again. I got it wrong last time.`)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-ink px-3 text-[13px] font-semibold text-paper hover:bg-ink-3 disabled:opacity-60"
          >
            Go over {data.mistake.label.length > 28 ? "it" : data.mistake.label} again
          </button>
        )}
        <Link href={`/app/spaces/${spaceId}/practice`} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-lime px-3 text-[13px] font-semibold text-ink hover:bg-lime-2">
          <Sparkles className="size-3.5" /> Practise what&apos;s due
        </Link>
      </div>
    </div>
  );
}
