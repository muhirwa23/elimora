"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BookOpen, FileText, GraduationCap, RefreshCw, TriangleAlert } from "lucide-react";
import { api, useApi, useMe } from "@/lib/client/api";
import { Badge, Button, cn, Spinner, Textarea } from "@/components/ui";
import { clampLearnWidth, LEARN_WIDTH, suggestedQuestions, type Citation } from "./lib";
import type { AskRequest, DocResponse, Highlight, JumpTarget, PagesResponse } from "./types";
import { DocViewer } from "./viewer/DocViewer";
import { LearnPanel } from "./learn/LearnPanel";
import { readDocumentHandoff, stripHandoffParams } from "@/lib/client/omnibox";

const WIDTH_KEY = "elimora:learnWidth";

/** localStorage can throw (private mode, blocked site data); preferences then just use defaults. */
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}
const KIND_NAME: Record<string, string> = { pdf: "PDF", docx: "Word", pptx: "Slides", text: "Text", web: "Web page", image: "Photo" };
const SPEECH_LANG: Record<string, string> = { en: "en-GB", fr: "fr-FR", rw: "rw-RW", sw: "sw-KE" };

/** The document workspace: the document on one side, the Learn panel (chats + study tools) on the other. */
export function Workspace({ id }: { id: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const pageParam = Number(search.get("page")) || null;
  // A citation from another document links here with ?page=N&chunk=ID so the cited paragraph lights up.
  const chunkParam = search.get("chunk");
  const setParam = search.get("set");
  // ?ask= opens the chat with that question (the "next step" card uses it to go over a mistake again).
  const askParam = search.get("ask");
  // ?tool=summary|quiz|flashcards|whiteboard opens that study tool once the document is ready (home page quick actions),
  // optionally focused on what the user typed (?focus=). A tool handoff never also asks the chat.
  // Captured once: the ?tool=/?ask=/?focus= parameters are removed from the address once used (see below), and a later
  // refresh or Back/Forward visit must not create or ask again.
  const [handoff] = useState(() => readDocumentHandoff(search));
  const initialTool = handoff.tool;
  const initialAsk = handoff.ask;
  const initialFocus = handoff.focus;
  const { data: me } = useMe();
  const { data, error, mutate } = useApi<DocResponse>(`/api/documents/${id}`, {
    refreshInterval: (d) => (d && (d.document.status === "queued" || d.document.status === "processing") ? 2500 : 0),
  });
  const ready = data?.document.status === "ready";
  const { data: pagesData, error: pagesError } = useApi<PagesResponse>(ready ? `/api/documents/${id}/pages` : null);
  const { data: hlData, mutate: mutateHighlights } = useApi<{ highlights: Highlight[] }>(ready ? `/api/documents/${id}/highlights` : null);

  const [jump, setJump] = useState<JumpTarget | null>(null);
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const [mobileView, setMobileView] = useState<"doc" | "learn">(setParam || askParam || initialTool ? "learn" : "doc");
  const asked = useRef(false);
  useEffect(() => {
    if (!ready || !initialAsk || asked.current) return;
    asked.current = true;
    setAsk({ selection: "", question: initialAsk.slice(0, 500), nonce: Date.now() });
  }, [ready, initialAsk]);

  // One-shot deep links: drop ?tool=, ?ask= and ?focus= from the address once the document is ready, so reloading,
  // duplicating the tab or coming back later doesn't ask the question or create the tool again.
  const consumedParams = useRef(false);
  useEffect(() => {
    if (!ready || consumedParams.current || !handoff.present) return;
    consumedParams.current = true;
    const rest = stripHandoffParams(window.location.search);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  }, [ready, handoff]);

  // Later ?page= changes (the first one is handled by the viewer once pages exist).
  const firstPage = useRef(pageParam);
  useEffect(() => {
    if (pageParam && pageParam !== firstPage.current) {
      firstPage.current = pageParam;
      setJump({ pageNo: pageParam, chunkId: chunkParam, nonce: Date.now() });
      setMobileView("doc");
    }
  }, [pageParam, chunkParam]);

  const onCite = useCallback(
    (c: Citation) => {
      if (c.documentId && c.documentId !== id) {
        router.push(`/app/docs/${c.documentId}?page=${c.pageNo}${c.chunkId != null ? `&chunk=${c.chunkId}` : ""}`);
        return;
      }
      setMobileView("doc");
      setJump({ pageNo: c.pageNo, chunkId: c.chunkId, nonce: Date.now() });
    },
    [id, router],
  );
  const onJumpPage = useCallback((page: number) => {
    setMobileView("doc");
    setJump({ pageNo: page, nonce: Date.now() });
  }, []);
  const onAsk = useCallback((selection: string, question?: string) => {
    setMobileView("learn");
    setAsk({ selection, question, nonce: Date.now() });
  }, []);
  const refreshHighlights = useCallback(() => void mutateHighlights(), [mutateHighlights]);
  const refreshDoc = useCallback(() => void mutate(), [mutate]);

  const suggestions = useMemo(
    () => (data ? suggestedQuestions(data.document.title, pagesData?.chunks.map((c) => c.heading) ?? []) : []),
    [data, pagesData],
  );

  /* ---------- split pane ---------- */
  const [learnWidth, setLearnWidth] = useState(() => (typeof window === "undefined" ? LEARN_WIDTH.default : clampLearnWidth(readStored(WIDTH_KEY) ?? LEARN_WIDTH.default)));
  const splitRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const setWidth = (w: number) => {
    const v = clampLearnWidth(w);
    setLearnWidth(v);
    writeStored(WIDTH_KEY, String(Math.round(v * 10) / 10));
  };
  const onDrag = (e: React.PointerEvent) => {
    if (!dragging || !splitRef.current) return;
    const r = splitRef.current.getBoundingClientRect();
    setLearnWidth(clampLearnWidth(((r.right - e.clientX) / r.width) * 100));
  };

  /* ---------- states before the workspace ---------- */
  if (error) {
    return (
      <CenterState>
        <TriangleAlert className="mx-auto mb-3 size-7 text-coral" />
        <h1 className="font-display text-[18px] font-bold">We couldn&apos;t open this document</h1>
        <p className="mt-1 text-[14px] text-muted">{error instanceof Error ? error.message : "It may have been removed, or you may not have access."}</p>
        <Link href="/app" className="mt-4 inline-flex h-10 items-center rounded-xl bg-ink px-4 text-sm font-semibold text-paper hover:bg-ink-3">
          Back home
        </Link>
      </CenterState>
    );
  }
  if (!data) {
    return (
      <CenterState>
        <Spinner />
      </CenterState>
    );
  }

  const { document: doc, space, access } = data;
  const topBar = (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-paper px-2 sm:px-3">
      <Link href={`/app/spaces/${space.id}`} className="flex min-w-0 max-w-[40%] shrink-0 items-center gap-1 rounded-lg py-1.5 pl-1.5 pr-2 text-[13px] font-medium text-muted transition hover:bg-sage hover:text-ink" aria-label={`Back to ${space.name}`}>
        <ArrowLeft className="size-4 shrink-0" />
        <span className="hidden truncate sm:inline">{space.name}</span>
      </Link>
      <span className="hidden h-5 w-px bg-line sm:block" />
      <FileText className="hidden size-4 shrink-0 text-moss sm:block" />
      <h1 className="min-w-0 flex-1 truncate font-display text-[15px] font-bold tracking-[-0.02em]" title={doc.title}>
        {doc.title}
      </h1>
      <span className="hidden shrink-0 text-[12px] text-muted md:inline">
        {KIND_NAME[doc.kind] ?? doc.kind}
        {doc.pageCount ? ` · ${doc.pageCount} ${doc.kind === "pptx" ? "slides" : doc.kind === "video" ? (doc.pageCount === 1 ? "part" : "parts") : doc.pageCount === 1 ? "page" : "pages"}` : ""}
      </span>
      {doc.status !== "ready" && <Badge tone={doc.status === "failed" ? "coral" : "amber"}>{doc.status === "failed" ? "Couldn't read" : "Reading…"}</Badge>}
    </header>
  );

  if (doc.status === "queued" || doc.status === "processing") {
    return (
      <Frame>
        {topBar}
        <div className="grid flex-1 place-items-center p-6">
          <div className="max-w-sm text-center" role="status" aria-live="polite">
            <div className="relative mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-sage">
              <span className="absolute inset-0 rounded-2xl bg-lime/40 motion-safe:animate-ping motion-safe:[animation-duration:2.4s]" aria-hidden />
              <BookOpen className="relative size-7 text-moss" />
            </div>
            <h2 className="font-display text-[19px] font-bold">We&apos;re reading this document</h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
              {doc.kind === "video"
                ? "We're getting the video's transcript, with times, so the tutor can point you to the right moment. The AI may need a few minutes for a long video, and the page opens by itself."
                : "We're finding its pages, headings and paragraphs so the tutor can point you to the right place. This usually takes less than a minute, and the page opens by itself."}
            </p>
            {doc.error && <p className="mt-2 text-[13px] font-medium text-ink-3">{doc.error}</p>}
          </div>
        </div>
      </Frame>
    );
  }

  if (doc.status === "failed") {
    return (
      <Frame>
        {topBar}
        <div className="grid flex-1 place-items-center p-6">
          <div className="max-w-sm text-center">
            <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-coral/10 text-coral">
              <TriangleAlert className="size-6" />
            </span>
            <h2 className="font-display text-[18px] font-bold">We couldn&apos;t read this document</h2>
            <p className="mt-1.5 text-[14px] text-muted">{doc.error || "Something went wrong while reading the file."}</p>
            {access === "manage" ? (
              <>
                {doc.kind === "video" && <PasteTranscript docId={doc.id} onDone={refreshDoc} />}
                <RetryButton docId={doc.id} onDone={refreshDoc} />
              </>
            ) : (
              <p className="mt-3 text-[13px] text-muted">Your lecturer can upload it again.</p>
            )}
          </div>
        </div>
      </Frame>
    );
  }

  return (
    <Frame>
      {topBar}
      <div
        ref={splitRef}
        className={cn("relative flex min-h-0 flex-1", dragging && "cursor-col-resize select-none")}
        onPointerMove={onDrag}
        onPointerUp={() => {
          if (dragging) {
            setDragging(false);
            setWidth(learnWidth);
          }
        }}
        style={{ "--lw": `${learnWidth}%` } as React.CSSProperties}
      >
        <section aria-label="Document" className={cn("min-h-0 min-w-0 flex-1 flex-col", mobileView === "doc" ? "flex" : "hidden", "lg:flex", dragging && "pointer-events-none")}>
          {pagesError ? (
            <div className="p-8 text-center text-sm text-coral">We couldn&apos;t load the pages. {pagesError instanceof Error ? pagesError.message : ""}</div>
          ) : !pagesData ? (
            <div className="grid flex-1 place-items-center">
              <Spinner />
            </div>
          ) : (
            <DocViewer
              doc={doc}
              pages={pagesData.pages}
              chunks={pagesData.chunks}
              highlights={hlData?.highlights ?? EMPTY_HL}
              refreshHighlights={refreshHighlights}
              jump={jump}
              initialPage={pageParam}
              initialChunk={chunkParam}
              speechLang={SPEECH_LANG[me?.user.language ?? "en"] ?? "en-GB"}
              onAsk={onAsk}
            />
          )}
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the Learn panel"
          aria-valuemin={LEARN_WIDTH.min}
          aria-valuemax={LEARN_WIDTH.max}
          aria-valuenow={Math.round(learnWidth)}
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
          }}
          onPointerUp={(e) => {
            e.currentTarget.releasePointerCapture(e.pointerId);
            setDragging(false);
            setWidth(learnWidth);
          }}
          onPointerMove={onDrag}
          onDoubleClick={() => setWidth(LEARN_WIDTH.default)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setWidth(learnWidth + 2);
            if (e.key === "ArrowRight") setWidth(learnWidth - 2);
          }}
          className="group relative z-10 hidden w-1.5 shrink-0 cursor-col-resize touch-none bg-line/60 transition hover:bg-moss/40 focus-visible:bg-moss/50 lg:block"
        >
          <span className={cn("absolute left-1/2 top-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted/40 group-hover:bg-moss", dragging && "bg-moss")} />
        </div>

        <section
          aria-label="Learn"
          className={cn("min-h-0 min-w-0 flex-col border-line lg:w-[var(--lw)] lg:shrink-0 lg:border-l", mobileView === "learn" ? "flex flex-1 lg:flex-none" : "hidden", "lg:flex")}
        >
          <LearnPanel
            data={data}
            me={me}
            suggestions={suggestions}
            ask={ask}
            initialSetId={setParam}
            initialTool={initialTool}
            initialFocus={initialFocus}
            onCite={onCite}
            onJumpPage={onJumpPage}
            onSetsChanged={refreshDoc}
          />
        </section>
      </div>

      {/* phone: switch between the document and the Learn panel */}
      <nav aria-label="Workspace view" className="flex shrink-0 gap-1 border-t border-line bg-paper p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] lg:hidden">
        <MobileTab on={mobileView === "doc"} onClick={() => setMobileView("doc")} icon={<FileText className="size-[18px]" />}>
          Document
        </MobileTab>
        <MobileTab on={mobileView === "learn"} onClick={() => setMobileView("learn")} icon={<GraduationCap className="size-[18px]" />}>
          Learn
        </MobileTab>
      </nav>
    </Frame>
  );
}

const EMPTY_HL: Highlight[] = [];

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="flex h-[calc(100dvh-3.5rem)] min-h-[420px] flex-col overflow-hidden bg-paper lg:h-dvh">{children}</div>;
}

function CenterState({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid h-[calc(100dvh-3.5rem)] place-items-center p-6 lg:h-dvh">
      <div className="max-w-sm text-center">{children}</div>
    </div>
  );
}

function MobileTab({ on, onClick, icon, children }: { on: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn("flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-[14px] font-semibold transition", on ? "bg-ink text-paper" : "text-ink-3 hover:bg-sage")}
    >
      <span className={on ? "text-lime" : "text-moss"}>{icon}</span>
      {children}
    </button>
  );
}

/** A video the AI couldn't read: paste its transcript from YouTube and it is read from that instead. */
function PasteTranscript({ docId, onDone }: { docId: string; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="mt-4 space-y-2 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return setErr("Paste the transcript first.");
        setBusy(true);
        setErr(null);
        try {
          await api(`/api/documents/${docId}/transcript`, { method: "POST", body: { transcript: text } });
          onDone();
        } catch (e2) {
          setErr(e2 instanceof Error ? e2.message : "Could not use that transcript.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block">
        <span className="mb-1 block text-[13px] font-semibold text-ink-3">Paste the transcript</span>
        <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="On YouTube: open the description, choose Show transcript, select it all and copy." maxLength={400000} />
      </label>
      <Button type="submit" variant="lime" loading={busy} className="w-full">
        Use this transcript
      </Button>
      {err && <p className="text-[13px] text-coral">{err}</p>}
    </form>
  );
}

function RetryButton({ docId, onDone }: { docId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      <Button
        icon={<RefreshCw className="size-4" />}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            await api(`/api/documents/${docId}/retry`, { method: "POST" });
            onDone();
          } catch (e) {
            setErr(e instanceof Error ? e.message : "Could not try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Try again
      </Button>
      {err && <p className="text-[13px] text-coral">{err}</p>}
    </div>
  );
}
