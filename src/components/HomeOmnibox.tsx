"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowUp,
  BookOpen,
  ClipboardPaste,
  FileText,
  Globe,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Mic,
  MonitorUp,
  Presentation,
  ScrollText,
  Square,
  Upload,
  X,
  Clapperboard,
} from "lucide-react";
import { api, useApi, useMe } from "@/lib/client/api";
import { ACCEPT_ATTR as MATERIAL_ACCEPT, checkFile, formatBytes, materialKind, type MaterialTab } from "@/components/AddMaterial";
import { classifyOmniboxInput, documentHandoffHref, MAX_TEXT_CHARS, MIN_TEXT_CHARS, titleFromText, type OmniboxTool } from "@/lib/client/omnibox";
import { cn } from "@/components/ui";

export const ACCEPT_ATTR = MATERIAL_ACCEPT;

type Tool = OmniboxTool;

type Staged =
  | { kind: "file"; file: File }
  | { kind: "link"; url: string; youtube: boolean }
  | { kind: "text"; text: string; source: "paste" | "record" };

interface SpaceOption {
  id: string;
  name: string;
  kind: "class" | "personal";
  access: "manage" | "contribute" | "learn";
}

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
}

const QUICK_ACTIONS: { tool: Tool; title: string; rest: string; icon: ReactNode; isNew?: boolean }[] = [
  { tool: "summary", title: "Summarize the main ideas", rest: "so I can review them quickly", icon: <ScrollText className="size-[18px] text-moss" /> },
  { tool: "quiz", title: "Quiz me", rest: "to check what I understand", icon: <BookOpen className="size-[18px] text-coral" /> },
  { tool: "flashcards", title: "Make flashcards", rest: "to practice key terms", icon: <Layers className="size-[18px] text-coral" /> },
  { tool: "whiteboard", title: "AI whiteboard tutor", rest: "to learn visually, step by step", icon: <Presentation className="size-[18px] text-moss" />, isNew: true },
];

const KIND_LABEL: Record<string, string> = { pdf: "PDF", docx: "Word", pptx: "PowerPoint", text: "Text", image: "Photo" };

function speechCtor(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function words(text: string) {
  const n = text.trim() ? text.trim().split(/\s+/).length : 0;
  return `${n.toLocaleString()} ${n === 1 ? "word" : "words"}`;
}

function clock(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Page count and a small first-page thumbnail for a staged PDF, read in the browser. */
async function readPdfPreview(file: File): Promise<{ pages: number; thumb: string | null }> {
  const { loadPdfJs } = await import("@/components/workspace/viewer/PdfPages");
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  const pdf = await task.promise;
  let thumb: string | null = null;
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 120 / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      thumb = canvas.toDataURL("image/png");
    }
  } catch {
    thumb = null;
  }
  const pages = pdf.numPages;
  await task.destroy().catch(() => {});
  return { pages, thumb };
}

function uploadFile(spaceId: string, file: File, onProgress: (p: number) => void, signal: { xhr?: XMLHttpRequest }): Promise<string> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file);
    form.append("purpose", "material");
    // A photo's file name ("IMG_2041") says nothing; the server names it from the notes it reads.
    if (materialKind(file.name) !== "image") form.append("title", file.name.replace(/\.[^.]+$/, ""));
    const xhr = new XMLHttpRequest();
    signal.xhr = xhr;
    xhr.open("POST", `/api/spaces/${spaceId}/documents`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: { id?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText || "{}");
      } catch {
        body = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.id) resolve(body.id);
      else reject(new Error(body.error || (xhr.status === 401 ? "Please sign in again." : `Upload failed (${xhr.status}).`)));
    };
    xhr.onerror = () => reject(new Error("The upload stopped. Check your connection and try again."));
    xhr.onabort = () => reject(new Error("Upload cancelled."));
    xhr.send(form);
  });
}

/** Light, centered dialog: blurred backdrop, × close button, Escape closes (native <dialog>). */
function HeroModal({ open, onClose, icon, title, subtitle, children }: { open: boolean; onClose: () => void; icon?: ReactNode; title: string; subtitle?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className="m-auto w-[calc(100%-24px)] max-w-[440px] rounded-[22px] border border-line bg-paper p-0 text-ink shadow-[var(--shadow-lift)] backdrop:bg-ink/25 backdrop:backdrop-blur-sm"
    >
      {open && (
        <div className="animate-rise p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 className="flex items-center gap-2 font-display text-[18px] font-extrabold text-ink">
              {icon}
              {title}
            </h2>
            <button type="button" onClick={onClose} aria-label="Close" className="-mr-1.5 -mt-1 grid size-8 place-items-center rounded-full text-muted transition hover:bg-sage hover:text-ink">
              <X className="size-4" />
            </button>
          </div>
          {subtitle && <p className="mt-1.5 text-[14px] leading-snug text-muted">{subtitle}</p>}
          <div className="mt-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

const modalButton =
  "flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-ink text-[15px] font-bold text-lime transition hover:bg-ink-2 disabled:cursor-not-allowed disabled:bg-sage disabled:text-muted";

export function HomeOmnibox({
  greeting,
  spaceId,
  onOpenMaterial,
  onJoinCode,
}: {
  greeting: string;
  /** Preferred space (a staff member's class); otherwise My library. */
  spaceId: string | null;
  onOpenMaterial: (tab: MaterialTab, prefill?: { url?: string; text?: string }) => void;
  onJoinCode: () => void;
}) {
  const router = useRouter();
  const { data: spacesData } = useApi<{ spaces: SpaceOption[] }>("/api/spaces");
  // The server's own upload limit (4 MB on Vercel), checked before a file is sent.
  const { data: me } = useMe();
  const maxUploadMb = me?.uploadLimitMb;
  const writable = (spacesData?.spaces ?? []).filter((s) => s.access === "manage" || s.access === "contribute");
  const fallback = writable.find((s) => s.kind === "personal" && s.name === "My library") ?? writable.find((s) => s.kind === "personal") ?? writable[0];
  const target = spaceId && writable.some((s) => s.id === spaceId) ? writable.find((s) => s.id === spaceId) : fallback;

  const [value, setValue] = useState("");
  const [staged, setStaged] = useState<Staged | null>(null);
  const [preview, setPreview] = useState<{ pages: number | null; thumb: string | null }>({ pages: null, thumb: null });
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<null | string>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "link" | "paste" | "record">(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const xhrHolder = useRef<{ xhr?: XMLHttpRequest }>({});
  // Bumped whenever the staged material changes, so a slow PDF preview can't land on a different attachment.
  const previewSeq = useRef(0);
  // Synchronous lock: React state updates late, so rapid clicks/Enter presses could otherwise create duplicates.
  const submitting = useRef(false);
  const navigated = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const line = 26;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, line), line * 4 + 8)}px`;
  }, [value]);

  useEffect(() => () => xhrHolder.current.xhr?.abort(), []);

  // Coming back with the browser's Back button can restore this page from the back/forward cache,
  // with the submit lock still held from the earlier navigation. Release it so the omnibox works again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      navigated.current = false;
      submitting.current = false;
      setBusy(null);
      setProgress(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const stageFile = useCallback((f: File | undefined | null) => {
    if (!f) return;
    const problem = checkFile(f, maxUploadMb);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setStaged({ kind: "file", file: f });
    setPreview({ pages: null, thumb: null });
    const seq = ++previewSeq.current;
    if (materialKind(f.name) === "pdf") {
      readPdfPreview(f)
        .then((p) => {
          if (seq === previewSeq.current) setPreview({ pages: p.pages, thumb: p.thumb });
        })
        .catch(() => {});
    }
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [maxUploadMb]);

  const stage = (s: Staged) => {
    previewSeq.current += 1;
    setError(null);
    setStaged(s);
    setModal(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  async function addLink(url: string, youtube: boolean, tool: Tool | undefined, text: string | undefined) {
    setBusy(youtube ? "Adding the video…" : "Adding the web page…");
    try {
      const body = youtube ? { kind: "video", url, purpose: "material" } : { kind: "web", url, purpose: "material" };
      const { id } = await api<{ id: string }>(`/api/spaces/${target!.id}/documents`, { body });
      navigated.current = true;
      router.push(documentHandoffHref(id, { tool, text }));
    } catch (err) {
      const msg = (err as Error)?.message || "Couldn't add that link. Try again.";
      setBusy(null);
      if (youtube && /transcript/i.test(msg)) {
        // This server needs the video's transcript pasted: open the video form with the link filled in.
        onOpenMaterial("video", { url });
      }
      setError(msg);
    }
  }

  async function addText(text: string, title: string, tool: Tool | undefined, typed: string | undefined) {
    setBusy("Creating your study set…");
    try {
      const { id } = await api<{ id: string }>(`/api/spaces/${target!.id}/documents`, { body: { kind: "text", title, text, purpose: "material" } });
      navigated.current = true;
      router.push(documentHandoffHref(id, { tool, text: typed }));
    } catch (err) {
      setError((err as Error)?.message || "Couldn't create your study set. Try again.");
      setBusy(null);
    }
  }

  async function submit(tool?: Tool) {
    if (busy || submitting.current) return;
    submitting.current = true;
    try {
      await submitOnce(tool);
    } finally {
      // Keep the lock after a successful create (the page navigates away); release it when we stayed here.
      if (!navigated.current) submitting.current = false;
    }
  }

  async function submitOnce(tool?: Tool) {
    const typed = value.trim();
    if (!staged && !typed) return;
    if (!target) {
      if (!spacesData) return setError("Still loading your spaces. Try again in a moment.");
      return setError("You don't have a space to add material to yet. Create a personal space first.");
    }
    setError(null);
    const busyLabel = tool ? `Preparing: ${QUICK_ACTIONS.find((a) => a.tool === tool)?.title ?? "study set"}…` : null;

    if (staged?.kind === "file") {
      setBusy(busyLabel ?? "Uploading…");
      setProgress(0);
      try {
        const id = await uploadFile(target.id, staged.file, setProgress, xhrHolder.current);
        navigated.current = true;
        router.push(documentHandoffHref(id, { tool, text: typed || undefined }));
      } catch (err) {
        setError((err as Error)?.message || "The upload failed. Try again.");
        setBusy(null);
        setProgress(null);
      } finally {
        xhrHolder.current.xhr = undefined;
      }
      return;
    }
    if (staged?.kind === "link") {
      if (busyLabel) setBusy(busyLabel);
      await addLink(staged.url, staged.youtube, tool, typed || undefined);
      return;
    }
    if (staged?.kind === "text") {
      if (staged.text.trim().length < MIN_TEXT_CHARS) {
        setError(`Add a little more text (at least ${MIN_TEXT_CHARS} characters) before starting.`);
        return;
      }
      await addText(staged.text, titleFromText(staged.text), tool, typed || undefined);
      return;
    }

    const intent = classifyOmniboxInput(typed);
    if (intent.kind === "empty") return;
    if (intent.kind === "youtube" || intent.kind === "web") {
      await addLink(intent.url, intent.kind === "youtube", tool, undefined);
      return;
    }
    if (intent.text.length < MIN_TEXT_CHARS) {
      setError(`Write a little more (at least ${MIN_TEXT_CHARS} characters), paste your notes with Paste, or upload a file.`);
      return;
    }
    const question = /\?\s*$/.test(intent.text) || /^(what|why|how|when|where|who|which|explain|describe)\b/i.test(intent.text);
    await addText(intent.text, intent.title, tool, question ? intent.text : undefined);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) {
      const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
      if (text) setValue(text.trim());
      return;
    }
    stageFile(f);
  }

  const canSubmit = !busy && (Boolean(staged) || value.trim().length > 0);
  const file = staged?.kind === "file" ? staged.file : null;
  const fileKind = file ? materialKind(file.name) : null;
  const fileMeta = file
    ? [KIND_LABEL[fileKind ?? ""] ?? "File", preview.pages ? `${preview.pages} ${preview.pages === 1 ? "page" : "pages"}` : formatBytes(file.size)].join(" · ")
    : "";

  const pill =
    "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-cream/60 px-3 text-[13.5px] font-semibold text-ink transition hover:border-moss/40 hover:bg-lime/35 focus-visible:outline-2 focus-visible:outline-moss disabled:opacity-50";

  const removeStaged = () => {
    previewSeq.current += 1;
    setStaged(null);
    setPreview({ pages: null, thumb: null });
    if (fileRef.current) fileRef.current.value = "";
    inputRef.current?.focus();
  };

  let card: { icon: ReactNode; thumb?: string | null; title: string; meta: string } | null = null;
  if (staged?.kind === "file") {
    card = { icon: <FileText className="size-5 text-moss" />, thumb: preview.thumb, title: staged.file.name.replace(/\.[^.]+$/, ""), meta: fileMeta };
  } else if (staged?.kind === "link") {
    let host = staged.url;
    try {
      host = new URL(staged.url).hostname.replace(/^www\./, "");
    } catch {
      /* keep raw */
    }
    card = {
      icon: staged.youtube ? <Clapperboard className="size-5 text-coral" /> : <Globe className="size-5 text-moss" />,
      title: host,
      meta: `${staged.youtube ? "YouTube video" : "Web page"} · ${staged.url}`,
    };
  } else if (staged?.kind === "text") {
    card = {
      icon: staged.source === "record" ? <Mic className="size-5 text-coral" /> : <ClipboardPaste className="size-5 text-moss" />,
      title: titleFromText(staged.text, 48),
      meta: `${staged.source === "record" ? "Lecture recording" : "Pasted text"} · ${words(staged.text)}`,
    };
  }

  return (
    <section aria-labelledby="home-greeting" className="mx-auto w-full max-w-3xl pt-6 sm:pt-12">
      <h1 id="home-greeting" className="text-center font-display text-[30px] font-extrabold leading-tight tracking-[-0.03em] text-ink sm:text-[40px]">
        {greeting}
      </h1>

      <div
        data-testid="omnibox"
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepth.current += 1;
          if (Array.from(e.dataTransfer.types).includes("Files")) setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          "relative mt-7 rounded-[24px] border bg-paper shadow-[0_1px_2px_rgb(16_43_43/0.04),0_14px_40px_rgb(16_43_43/0.07)] transition sm:mt-9",
          dragging ? "border-moss bg-lime/20 ring-4 ring-lime/50" : "border-line focus-within:border-moss/70 focus-within:ring-4 focus-within:ring-lime/40",
        )}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[24px] bg-lime/25 text-[15px] font-bold text-ink" aria-hidden>
            Drop your file to add it
          </div>
        )}

        {card && (
          <div className="px-3 pt-3 sm:px-4 sm:pt-4">
            <div data-testid="staged-material" data-kind={staged?.kind} className="relative inline-flex max-w-full items-center gap-3 rounded-2xl border border-line bg-cream/70 py-2.5 pl-2.5 pr-9">
              <span className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-paper">
                {card.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a local data: thumbnail
                  <img src={card.thumb} alt="" className="h-full w-full object-cover object-top" />
                ) : (
                  card.icon
                )}
              </span>
              <span className="min-w-0">
                <span className="block max-w-[220px] truncate text-[14px] font-bold text-ink sm:max-w-[340px]">{card.title}</span>
                <span className="block max-w-[220px] truncate text-[12.5px] text-muted sm:max-w-[340px]">{card.meta}</span>
              </span>
              <button
                type="button"
                aria-label="Remove attached material"
                disabled={Boolean(busy)}
                onClick={removeStaged}
                className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full text-muted transition hover:bg-sage hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        <label htmlFor="home-omnibox-input" className="sr-only">
          {staged ? "Ask about your material" : "Upload your learning materials or ask anything"}
        </label>
        <textarea
          id="home-omnibox-input"
          ref={inputRef}
          rows={1}
          value={value}
          disabled={Boolean(busy)}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={onKeyDown}
          placeholder={staged ? "Ask about your material" : "Upload your learning materials or ask anything"}
          className="block w-full resize-none bg-transparent px-4 pb-2 pt-4 text-[16px] leading-[26px] text-ink outline-none focus-visible:outline-none! placeholder:text-muted/80 disabled:opacity-70 sm:px-5 sm:text-[17px]"
        />

        <div className="flex items-end gap-2 px-2.5 pb-2.5 sm:px-3 sm:pb-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 sm:gap-2">
            <button type="button" className={pill} disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" /> Upload
            </button>
            <button type="button" className={pill} disabled={Boolean(busy)} onClick={() => setModal("link")} title="YouTube, website or article">
              <Link2 className="size-4" /> Link
            </button>
            <button type="button" className={pill} aria-label="Paste text" disabled={Boolean(busy)} onClick={() => setModal("paste")}>
              <ClipboardPaste className="size-4" /> Paste
            </button>
            <button type="button" className={pill} disabled={Boolean(busy)} onClick={() => setModal("record")}>
              <Mic className="size-4" /> Record
            </button>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold text-muted transition hover:bg-lime/30 hover:text-ink disabled:opacity-50"
              aria-label="Join with a code"
              disabled={Boolean(busy)}
              onClick={onJoinCode}
            >
              <KeyRound className="size-4" /> <span className="hidden sm:inline">Join code</span>
            </button>
          </div>
          <button
            type="button"
            aria-label="Start learning"
            disabled={!canSubmit}
            onClick={() => void submit()}
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full transition",
              canSubmit || busy ? "bg-ink text-lime hover:bg-ink-2" : "cursor-not-allowed bg-sage text-muted",
            )}
          >
            {busy ? <Loader2 className="size-5 animate-spin" /> : <ArrowUp className="size-5" strokeWidth={2.4} />}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT_ATTR}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          data-testid="omnibox-file"
          onChange={(e) => {
            stageFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      <div aria-live="polite" className="min-h-0">
        {busy && (
          <p className="mt-3 text-center text-[13.5px] font-medium text-ink-3" role="status">
            {busy}
            {progress !== null && file ? ` ${progress}%` : ""}
            {target ? ` Going to ${target.name}.` : ""}
          </p>
        )}
        {error && (
          <p className="mx-auto mt-3 max-w-xl rounded-xl border border-coral/30 bg-coral/10 px-3 py-2 text-center text-[13.5px] text-ink" role="alert">
            {error}
          </p>
        )}
      </div>

      {staged && (
        <div data-testid="quick-actions" className="mt-4 animate-rise overflow-hidden rounded-[20px] border border-line bg-paper shadow-[var(--shadow-soft)]">
          <ul className="divide-y divide-line/70">
            {QUICK_ACTIONS.map((a) => (
              <li key={a.tool}>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void submit(a.tool)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-lime/25 focus-visible:bg-lime/25 focus-visible:outline-none disabled:opacity-60 sm:px-5"
                >
                  <span className="grid size-7 shrink-0 place-items-center">{a.icon}</span>
                  <span className="min-w-0 flex-1 text-[14.5px] leading-snug sm:text-[15px]">
                    <span className="font-bold text-ink underline decoration-dotted decoration-muted/70 underline-offset-4">{a.title}</span>{" "}
                    <span className="text-muted">{a.rest}</span>
                  </span>
                  {a.isNew && <span className="shrink-0 rounded-full bg-lime px-2 py-0.5 text-[11.5px] font-bold text-ink">New</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <LinkModal open={modal === "link"} onClose={() => setModal(null)} onAdd={(url, youtube) => stage({ kind: "link", url, youtube })} />
      <PasteModal open={modal === "paste"} onClose={() => setModal(null)} onAdd={(text) => stage({ kind: "text", text, source: "paste" })} />
      <RecordModal open={modal === "record"} onClose={() => setModal(null)} onAdd={(text) => stage({ kind: "text", text, source: "record" })} />
    </section>
  );
}

function LinkModal({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (url: string, youtube: boolean) => void }) {
  return (
    <HeroModal open={open} onClose={onClose} icon={<Link2 className="size-[18px] text-moss" />} title="YouTube, Website" subtitle="YouTube videos, websites, and articles">
      {open && <LinkForm onAdd={onAdd} />}
    </HeroModal>
  );
}

function LinkForm({ onAdd }: { onAdd: (url: string, youtube: boolean) => void }) {
  const [url, setUrl] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  function add(e: React.FormEvent) {
    e.preventDefault();
    const intent = classifyOmniboxInput(url);
    if (intent.kind !== "youtube" && intent.kind !== "web") {
      setProblem("Paste a full web address, like https://example.org/notes or a YouTube link.");
      return;
    }
    onAdd(intent.url, intent.kind === "youtube");
  }
  return (
    <form onSubmit={add} className="space-y-3">
      <input
        type="text"
        inputMode="url"
        autoFocus
        aria-label="Web page or YouTube URL"
        placeholder="https://youtu.be/… or https://example.org/article"
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);
          setProblem(null);
        }}
        className="h-12 w-full rounded-2xl border border-line bg-cream/50 px-4 text-[15px] text-ink outline-none transition placeholder:text-muted/80 focus:border-moss focus:ring-4 focus:ring-lime/40"
      />
      {problem && (
        <p role="alert" className="text-[13px] text-coral">
          {problem}
        </p>
      )}
      <button type="submit" disabled={!url.trim()} className={modalButton}>
        Add
      </button>
    </form>
  );
}

function PasteModal({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (text: string) => void }) {
  return (
    <HeroModal open={open} onClose={onClose} icon={<ClipboardPaste className="size-[18px] text-moss" />} title="Paste Text" subtitle="Copy and paste text to add as content">
      {open && <PasteForm onAdd={onAdd} />}
    </HeroModal>
  );
}

function PasteForm({ onAdd }: { onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  const short = text.trim().length > 0 && text.trim().length < MIN_TEXT_CHARS;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim().length >= MIN_TEXT_CHARS) onAdd(text.trim());
      }}
      className="space-y-3"
    >
      <textarea
        autoFocus
        rows={6}
        aria-label="Paste text"
        placeholder="Paste your notes here"
        value={text}
        maxLength={MAX_TEXT_CHARS}
        onChange={(e) => setText(e.target.value)}
        className="block w-full resize-y rounded-2xl border border-line bg-cream/50 px-4 py-3 text-[15px] leading-relaxed text-ink outline-none transition placeholder:text-muted/80 focus:border-moss focus:ring-4 focus:ring-lime/40"
      />
      <div className="flex justify-between text-[12.5px] text-muted">
        <span>{short ? `At least ${MIN_TEXT_CHARS} characters` : ""}</span>
        <span>{words(text)}</span>
      </div>
      <button type="submit" disabled={text.trim().length < MIN_TEXT_CHARS} className={modalButton}>
        Add
      </button>
    </form>
  );
}

type RecordMode = "choose" | "mic" | "tab";

function RecordModal({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (text: string) => void }) {
  return (
    <HeroModal open={open} onClose={onClose} title="Record Lecture">
      {open && <RecordBody onAdd={onAdd} />}
    </HeroModal>
  );
}

function RecordBody({ onAdd }: { onAdd: (text: string) => void }) {
  const [mode, setMode] = useState<RecordMode>("choose");
  const [note, setNote] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [tabAudio, setTabAudio] = useState(false);
  const recRef = useRef<SpeechRec | null>(null);
  const wantRef = useRef(false);
  const committedRef = useRef("");
  const streamRef = useRef<MediaStream | null>(null);
  // Set once the user stops, goes back, or the dialog closes, so a late recognition "end" event can't save or restart anything.
  const settledRef = useRef(false);
  // A specific failure from live transcription, kept so the finish note doesn't replace it with a vaguer one.
  const fatalRef = useRef<string | null>(null);
  // Mirrors of state for callbacks that outlive the render that created them (e.g. the tab's "ended" event).
  const transcriptRef = useRef("");
  const modeRef = useRef<RecordMode>("choose");
  const aliveRef = useRef(true);
  const finishRef = useRef<() => void>(() => {});
  const updateTranscript = (t: string) => {
    transcriptRef.current = t;
    setTranscript(t);
  };
  const switchMode = (m: RecordMode) => {
    modeRef.current = m;
    setMode(m);
  };

  const stopEverything = useCallback(() => {
    wantRef.current = false;
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
    recRef.current = null;
    streamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    streamRef.current = null;
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      settledRef.current = true;
      stopEverything();
    };
  }, [stopEverything]);

  useEffect(() => {
    if (!recording) return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [recording]);

  function startSpeech(onFatal: (msg: string) => void) {
    fatalRef.current = null;
    settledRef.current = false;
    const fail = (msg: string) => {
      wantRef.current = false;
      fatalRef.current = msg;
      onFatal(msg);
    };
    // Tab capture must not outlive transcription: release it now, even if the browser never sends the "end" event.
    const releaseTabCapture = () => {
      if (modeRef.current !== "tab") return;
      if (aliveRef.current && !settledRef.current) finishRef.current();
      else stopEverything();
    };
    const Ctor = speechCtor();
    if (!Ctor) {
      onFatal("Live transcription isn't supported in this browser. Try Chrome, Edge or Safari, or use Paste to add your notes.");
      return false;
    }
    const rec = new Ctor();
    rec.lang = navigator.language || "en-GB";
    rec.interimResults = true;
    rec.continuous = true;
    let sessionFinal = "";
    rec.onresult = (e) => {
      let finals = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals += t + " ";
        else interim += t;
      }
      sessionFinal = finals;
      updateTranscript([committedRef.current, finals, interim].map((s) => s.trim()).filter(Boolean).join(" "));
    };
    rec.onerror = (e) => {
      const code = e?.error ?? "";
      if (code === "not-allowed" || code === "service-not-allowed") {
        fail("Microphone access is blocked. Allow the microphone for this site and try again.");
        releaseTabCapture();
      } else if (code === "audio-capture") {
        fail("No microphone was found. Connect one, or use Paste to add your notes.");
        releaseTabCapture();
      } else if (code === "network") {
        fail("Live transcription lost its connection. What was heard so far is kept.");
        releaseTabCapture();
      }
      // "no-speech" and "aborted" are harmless: onend restarts while recording.
    };
    rec.onend = () => {
      // A previous recognition session can end after a new one started (Stop, then Try again): ignore it.
      if (recRef.current !== rec) return;
      committedRef.current = [committedRef.current, sessionFinal].map((s) => s.trim()).filter(Boolean).join(" ");
      sessionFinal = "";
      if (wantRef.current && !settledRef.current && aliveRef.current) {
        try {
          rec.start();
          return;
        } catch {
          /* fall through */
        }
      }
      // Recognition ended for good (stopped, blocked, or it couldn't restart). Release the tab capture and
      // microphone too, instead of leaving the browser's "sharing" indicator on.
      if (!aliveRef.current || settledRef.current) {
        stopEverything();
        return;
      }
      finishRef.current();
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      recRef.current = null;
      onFatal("Recording couldn't start. Try again.");
      return false;
    }
    wantRef.current = true;
    return true;
  }

  function startMic() {
    setNote(null);
    updateTranscript("");
    committedRef.current = "";
    setSeconds(0);
    switchMode("mic");
    if (startSpeech((m) => setNote(m))) setRecording(true);
  }

  async function startTab() {
    setNote(null);
    updateTranscript("");
    committedRef.current = "";
    setSeconds(0);
    switchMode("tab");
    const md = navigator.mediaDevices as MediaDevices | undefined;
    if (!md?.getDisplayMedia) {
      setNote("This browser can't capture audio from a browser tab. Use Microphone instead, or paste a transcript with Paste.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await md.getDisplayMedia({ audio: true, video: true });
    } catch {
      if (aliveRef.current) setNote("Tab sharing was cancelled or not allowed. Choose Browser Tab again and pick the tab that is playing audio.");
      return;
    }
    if (!aliveRef.current) {
      // The dialog was closed while the browser's share picker was open: don't keep the capture running.
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    streamRef.current = stream;
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setNote("That share didn't include audio. Choose a browser tab and turn on “Share tab audio”, then try again.");
      return;
    }
    setTabAudio(true);
    settledRef.current = false;
    // The user pressing the browser's own "Stop sharing", or the shared tab closing, ends the capture.
    const onCaptureEnded = () => {
      if (aliveRef.current && !settledRef.current) finishRef.current();
    };
    for (const t of stream.getTracks()) t.addEventListener("ended", onCaptureEnded);
    setRecording(true);
    // Live browser transcription listens to the microphone, not the tab's audio stream, so it can only
    // pick up tab audio that is played out loud. There is no server route that transcribes recorded audio,
    // so the tab stream itself is only held open to show the capture is active and to notice when it ends.
    const started = startSpeech((m) => {
      if (aliveRef.current) setNote(m);
    });
    if (!started) {
      // Without transcription the capture is useless: don't leave the tab being shared.
      settledRef.current = true;
      stopEverything();
      setRecording(false);
      setTabAudio(false);
    }
  }

  function finish() {
    if (settledRef.current) return;
    settledRef.current = true;
    const wasTab = modeRef.current === "tab";
    stopEverything();
    setRecording(false);
    const text = transcriptRef.current.trim();
    if (text.length >= MIN_TEXT_CHARS) {
      onAdd(text);
      return;
    }
    const fatal = fatalRef.current;
    fatalRef.current = null;
    if (fatal && text.length < MIN_TEXT_CHARS) {
      setNote(fatal);
    } else if (wasTab) {
      setNote(
        text
          ? "Only a few words were heard. Tab audio can't be transcribed directly by the browser; play it through your speakers so the microphone hears it, or paste a transcript with Paste."
          : "The tab audio was captured, but the browser can't transcribe tab audio directly, so no notes were made. Use Microphone, or paste a transcript with Paste.",
      );
    } else {
      setNote(text ? `Only a few words were heard. Record at least ${MIN_TEXT_CHARS} characters, or use Paste.` : "Didn't hear anything. Tap Microphone to try again.");
    }
    setTabAudio(false);
  }
  useEffect(() => {
    finishRef.current = finish;
  });

  if (mode === "choose") {
    const cardCls = "flex w-full items-center gap-3.5 rounded-2xl border border-line bg-cream/60 p-4 text-left transition hover:border-moss/40 hover:bg-lime/25";
    return (
      <div className="space-y-3">
        <button type="button" className={cardCls} onClick={startMic}>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-paper text-ink shadow-[var(--shadow-soft)]">
            <Mic className="size-5" />
          </span>
          <span>
            <span className="block text-[15px] font-bold text-ink">Microphone</span>
            <span className="block text-[13px] text-muted">Record your voice or class</span>
          </span>
        </button>
        <button type="button" className={cardCls} onClick={() => void startTab()}>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-paper text-ink shadow-[var(--shadow-soft)]">
            <MonitorUp className="size-5" />
          </span>
          <span>
            <span className="block text-[15px] font-bold text-ink">Browser Tab</span>
            <span className="block text-[13px] text-muted">Live notes are heard through your microphone, so play the tab on speakers</span>
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-2xl border border-line bg-cream/60 px-4 py-3">
        <span className="flex items-center gap-2.5 text-[14px] font-semibold text-ink">
          {recording ? (
            <span className="relative flex size-3">
              <span className="absolute inline-flex size-3 rounded-full bg-coral/50 motion-safe:animate-ping" />
              <span className="relative inline-flex size-3 rounded-full bg-coral" />
            </span>
          ) : (
            <span className="size-3 rounded-full bg-line" />
          )}
          {mode === "mic" ? "Microphone" : "Browser Tab"}
          {recording && <span className="rounded-full bg-lime/60 px-2 py-0.5 text-[11.5px] font-bold">Recording</span>}
        </span>
        <span className="font-display text-[16px] font-bold tabular-nums text-ink" aria-label="Recording time">
          {clock(seconds)}
        </span>
      </div>
      {mode === "tab" && tabAudio && recording && (
        <p className="text-[12.5px] leading-snug text-muted">The tab is being shared, but live transcription listens through your microphone, not the tab&apos;s own audio. Play the tab through your speakers so the microphone can hear it. With headphones, use Microphone mode for your own voice, or paste a transcript with Paste.</p>
      )}
      <div aria-live="polite" data-testid="record-transcript" className="max-h-48 min-h-28 overflow-y-auto rounded-2xl border border-line bg-paper px-4 py-3 text-[14.5px] leading-relaxed text-ink">
        {transcript || <span className="text-muted/80">{recording ? "Listening… the transcript appears here as you speak." : "No transcript yet."}</span>}
      </div>
      {note && (
        <p role="alert" className="rounded-xl border border-coral/30 bg-coral/10 px-3 py-2 text-[13px] text-ink">
          {note}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            settledRef.current = true;
            stopEverything();
            setRecording(false);
            switchMode("choose");
            setNote(null);
            setTabAudio(false);
          }}
          className="h-12 rounded-2xl border border-line bg-paper px-4 text-[14px] font-semibold text-ink transition hover:bg-cream"
        >
          Back
        </button>
        {recording ? (
          <button type="button" onClick={finish} className={cn(modalButton, "bg-coral text-paper hover:bg-coral/90")}>
            <Square className="size-3.5 fill-current" /> Stop
          </button>
        ) : (
          <button type="button" onClick={mode === "mic" ? startMic : () => void startTab()} className={modalButton}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
