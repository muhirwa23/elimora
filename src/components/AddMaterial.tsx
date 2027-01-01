"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Clapperboard, FileUp, Link2, Type, UploadCloud, X } from "lucide-react";
import { useApi, useMe } from "@/lib/client/api";
import { Button, cn, ErrorNote, Input, Label, Modal, Segmented, Textarea } from "./ui";

export type MaterialPurpose = "material" | "past_paper" | "syllabus";
export type MaterialTab = "upload" | "link" | "video" | "text";

/** A YouTube video link (watch, youtu.be, shorts, embed or live), so it is added as a video rather than a web page. */
export const isYouTubeLink = (s: string) => /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com\/(watch\?.*v=|shorts\/|embed\/|live\/)|youtu\.be\/)[A-Za-z0-9_-]{11}/.test(s.trim());

export const MAX_UPLOAD_MB = 50;
/** Photos go to the AI to be read, which takes up to this size (the server checks too). */
export const MAX_PHOTO_MB = 14;
export const ACCEPT_ATTR = ".pdf,.docx,.pptx,.txt,.md,.jpg,.jpeg,.png,.webp,application/pdf,text/plain,image/jpeg,image/png,image/webp";

/** The material kind the server will store for a file name, or null if it is not supported. */
export function materialKind(fileName: string): "pdf" | "docx" | "pptx" | "text" | "image" | null {
  if (!fileName.includes(".")) return null;
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  if (ext === "pdf" || ext === "docx" || ext === "pptx") return ext;
  if (ext === "txt" || ext === "md") return "text";
  if (ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp") return "image";
  return null;
}

/** Returns a friendly problem with a chosen file, or null when it can be uploaded. */
export function checkFile(file: { name: string; size: number }, maxMb = MAX_UPLOAD_MB): string | null {
  const kind = materialKind(file.name);
  if (!kind) {
    const ext = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : "";
    if (ext === "doc" || ext === "ppt") return `Old .${ext} files can't be read. Save it as .${ext}x first, then upload it.`;
    if (ext === "heic" || ext === "heif") return "iPhone photos in HEIC format can't be read yet. In Settings > Camera > Formats, choose Most Compatible, or share the photo as a JPEG.";
    return "Upload a PDF, Word (.docx), PowerPoint (.pptx) or text file, or a photo of notes (JPEG, PNG or WebP).";
  }
  if (file.size <= 0) return "That file is empty.";
  const limit = kind === "image" ? Math.min(maxMb, MAX_PHOTO_MB) : maxMb;
  if (file.size > limit * 1024 * 1024) return `${kind === "image" ? "Photos" : "Files"} can be up to ${limit} MB. This one is ${formatBytes(file.size)}.`;
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Accepts "example.org/page" as well as full addresses; returns null when it is not a web address. */
export function normaliseUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : /^[a-z][a-z0-9+.-]*:/i.test(s) ? null : `https://${s}`;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

interface SpaceOption {
  id: string;
  name: string;
  kind: "class" | "personal";
  access: "manage" | "contribute" | "learn";
}

const PURPOSES: { value: MaterialPurpose; label: string }[] = [
  { value: "material", label: "Class material" },
  { value: "past_paper", label: "Past exam paper" },
  { value: "syllabus", label: "Syllabus" },
];

interface Props {
  open: boolean;
  onClose: () => void;
  spaceId: string | null;
  onAdded: (documentId: string) => void;
  defaultPurpose?: MaterialPurpose;
  allowSpacePick?: boolean;
  /** Which tab opens first. */
  initialTab?: MaterialTab;
  /** A link to start with (e.g. a YouTube link that needs its transcript pasted). */
  initialUrl?: string;
  /** Notes to start the Paste text tab with. */
  initialText?: string;
  /** Add to a course as a draft that students can't see until it is published. */
  draft?: boolean;
}

export function AddMaterial({ open, onClose, ...rest }: Props) {
  return (
    <Modal open={open} onClose={onClose} title="Add material" wide>
      {open && <AddMaterialBody {...rest} />}
    </Modal>
  );
}

function AddMaterialBody({ spaceId, onAdded, defaultPurpose = "material", allowSpacePick, initialTab = "upload", initialUrl = "", initialText = "", draft }: Omit<Props, "open" | "onClose">) {
  const router = useRouter();
  const { data } = useApi<{ spaces: SpaceOption[] }>("/api/spaces");
  const writable = useMemo(() => (data?.spaces ?? []).filter((s) => s.access === "manage" || s.access === "contribute"), [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const fallback = writable.find((s) => s.kind === "personal" && s.name === "My library") ?? writable.find((s) => s.kind === "personal") ?? writable[0];
  const targetId = picked ?? (spaceId && (!allowSpacePick || writable.some((s) => s.id === spaceId)) ? spaceId : (fallback?.id ?? null));
  const target = data?.spaces.find((s) => s.id === targetId);

  const [tab, setTab] = useState<MaterialTab>(initialTab);
  const [purpose, setPurpose] = useState<MaterialPurpose>(defaultPurpose);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState(initialTab === "link" ? initialUrl : "");
  const [videoUrl, setVideoUrl] = useState(initialTab === "video" ? initialUrl : "");
  const [transcript, setTranscript] = useState("");
  const [text, setText] = useState(initialText);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => xhrRef.current?.abort(), []);

  const showPurpose = target?.kind === "class";
  const effectivePurpose = showPurpose ? purpose : "material";
  // A course lecturer's class material can be got ready for students as soon as it is read. Ticked by default;
  // each of the three sets is made by the AI, so it is the lecturer's choice.
  const [prepare, setPrepare] = useState(true);
  const showPrepare = target?.kind === "class" && target.access === "manage" && effectivePurpose === "material";
  const sendPrepare = showPrepare && prepare;
  // The server's own limit (4 MB on Vercel), so a file that is too big is caught here, before it is sent.
  const { data: me } = useMe();
  const maxMb = me?.uploadLimitMb ?? MAX_UPLOAD_MB;

  function choose(f: File | undefined | null) {
    if (!f) return;
    const problem = checkFile(f, maxMb);
    setError(problem);
    setFile(problem ? null : f);
    // A photo's file name ("IMG_2041") says nothing; the server names it from the notes it reads.
    if (!problem && !title && materialKind(f.name) !== "image") setTitle(f.name.replace(/\.[^.]+$/, ""));
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    choose(e.dataTransfer.files?.[0]);
  }

  function uploadFile(id: string, f: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append("file", f);
      form.append("purpose", effectivePurpose);
      if (sendPrepare) form.append("prepare", "1");
      if (title.trim()) form.append("title", title.trim());
      const xhr = new XMLHttpRequest();
      xhrRef.current = xhr;
      xhr.open("POST", `/api/spaces/${id}/documents${draft ? "?visibility=draft" : ""}`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let body: { id?: string; error?: string } = {};
        try {
          body = JSON.parse(xhr.responseText || "{}");
        } catch {
          body = { error: xhr.responseText.slice(0, 200) };
        }
        if (xhr.status === 401) {
          router.push(`/login?next=${encodeURIComponent(location.pathname)}`);
          return reject(new Error("Please sign in again."));
        }
        if (xhr.status >= 200 && xhr.status < 300 && body.id) resolve(body.id);
        else reject(new Error(body.error || `Upload failed (${xhr.status}).`));
      };
      xhr.onerror = () => reject(new Error("The upload stopped. Check your connection and try again."));
      xhr.onabort = () => reject(new Error("Upload cancelled."));
      xhr.send(form);
    });
  }

  async function postJson(id: string, body: unknown): Promise<string> {
    const res = await fetch(`/api/spaces/${id}/documents${draft ? "?visibility=draft" : ""}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    const out = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !out.id) throw new Error(out.error || `Request failed (${res.status}).`);
    return out.id;
  }

  async function submit() {
    if (!targetId) return setError("Pick a space first.");
    setError(null);
    let send: () => Promise<string>;
    if (tab === "upload") {
      if (!file) return setError("Choose a file first.");
      send = () => uploadFile(targetId, file);
    } else if (tab === "video" || (tab === "link" && isYouTubeLink(url))) {
      const link = (tab === "video" ? videoUrl : url).trim();
      if (!isYouTubeLink(link)) return setError("Paste a YouTube video link, like https://www.youtube.com/watch?v=… or https://youtu.be/…");
      send = () =>
        postJson(targetId, {
          kind: "video",
          url: /^https?:/.test(link) ? link : `https://${link}`,
          title: tab === "video" && title.trim() ? title.trim() : undefined,
          transcript: tab === "video" && transcript.trim() ? transcript : undefined,
          purpose: effectivePurpose,
          prepare: sendPrepare,
        });
    } else if (tab === "link") {
      const clean = normaliseUrl(url);
      if (!clean) return setError("Paste a full web address, like https://example.org/notes.");
      send = () => postJson(targetId, { kind: "web", url: clean, purpose: effectivePurpose, prepare: sendPrepare });
    } else {
      if (!title.trim()) return setError("Give it a title.");
      if (text.trim().length < 20) return setError("Paste a bit more text (at least 20 characters).");
      send = () => postJson(targetId, { kind: "text", title: title.trim(), text, purpose: effectivePurpose, prepare: sendPrepare });
    }
    setBusy(true);
    setProgress(tab === "upload" ? 0 : null);
    try {
      const id = await send();
      onAdded(id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
      xhrRef.current = null;
    }
  }

  const classes = writable.filter((s) => s.kind === "class");
  const personal = writable.filter((s) => s.kind === "personal");

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Segmented<MaterialTab>
        value={tab}
        onChange={(v) => {
          setTab(v);
          setError(null);
        }}
        options={[
          { value: "upload", label: <span className="inline-flex items-center gap-1.5"><FileUp className="size-3.5" />Upload</span> },
          { value: "link", label: <span className="inline-flex items-center gap-1.5"><Link2 className="size-3.5" />Link</span> },
          { value: "video", label: <span className="inline-flex items-center gap-1.5"><Clapperboard className="size-3.5" />Video</span> },
          { value: "text", label: <span className="inline-flex items-center gap-1.5"><Type className="size-3.5" />Paste text</span> },
        ]}
      />

      {allowSpacePick && (
        <label className="block">
          <Label>Add to</Label>
          <select
            value={targetId ?? ""}
            onChange={(e) => setPicked(e.target.value)}
            disabled={busy || !writable.length}
            className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-[15px] outline-none focus:border-moss focus:ring-4 focus:ring-lime/40"
          >
            {!writable.length && <option value="">Loading spaces…</option>}
            {classes.length > 0 && (
              <optgroup label="Classes">
                {classes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
            {personal.length > 0 && (
              <optgroup label="Personal">
                {personal.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
      )}

      {showPurpose && (
        <div>
          <Label>This is</Label>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What this material is">
            {PURPOSES.map((p) => (
              <button
                key={p.value}
                type="button"
                role="radio"
                aria-checked={purpose === p.value}
                onClick={() => setPurpose(p.value)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-[13px] font-semibold transition",
                  purpose === p.value ? "border-ink bg-ink text-paper" : "border-line bg-paper text-ink-3 hover:border-ink/30",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {purpose === "past_paper" && <p className="mt-1.5 text-[12px] text-muted">Practice exams follow the style and level of your past papers.</p>}
          {purpose === "syllabus" && <p className="mt-1.5 text-[12px] text-muted">The syllabus helps exams cover the right topics.</p>}
        </div>
      )}

      {tab === "upload" && (
        <div className="space-y-3">
          {!file ? (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-9 text-center transition focus-within:border-moss",
                dragging ? "border-moss bg-lime/25" : "border-line bg-cream/60 hover:border-moss/60 hover:bg-sage/40",
              )}
            >
              <span className="mb-2 grid size-11 place-items-center rounded-full bg-sage text-moss">
                <UploadCloud className="size-5" />
              </span>
              <span className="text-[15px] font-bold">Drop a file here or tap to choose</span>
              <span className="mt-1 text-[13px] text-muted">PDF, Word, PowerPoint, .txt or a photo of notes · up to {maxMb} MB</span>
              <span className="mt-0.5 text-[12px] text-muted">Scans and photos are read by the AI. Take photos straight on, in good light.</span>
              <input ref={inputRef} type="file" accept={ACCEPT_ATTR} className="sr-only" onChange={(e) => choose(e.target.files?.[0])} />
            </label>
          ) : (
            <div className="flex items-center gap-3 rounded-2xl border border-line bg-cream/60 p-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sage text-[11px] font-bold uppercase text-moss">{file.name.split(".").pop()}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{file.name}</div>
                <div className="text-[12px] text-muted">{formatBytes(file.size)}</div>
              </div>
              {!busy && (
                <button
                  type="button"
                  className="rounded-lg p-1.5 text-muted hover:bg-sage"
                  aria-label="Remove file"
                  onClick={() => {
                    setFile(null);
                    if (inputRef.current) inputRef.current.value = "";
                  }}
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          )}
          {file && (
            <label className="block">
              <Label hint="optional">Title</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} disabled={busy} />
            </label>
          )}
          {progress !== null && (
            <div aria-live="polite">
              <div className="mb-1 flex justify-between text-[12px] text-muted">
                <span>{progress < 100 ? "Uploading…" : "Saving…"}</span>
                <span>{progress}%</span>
              </div>
              <div
                className="h-2 overflow-hidden rounded-full bg-sage"
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Upload progress"
              >
                <div className="h-full rounded-full bg-moss transition-[width]" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "link" && (
        <label className="block">
          <Label>Web page or YouTube URL</Label>
          <Input type="url" inputMode="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
          <p className="mt-1.5 text-[12px] text-muted">
            {isYouTubeLink(url) ? "That's a YouTube video: it will be added as a video, with its transcript." : "Algojua reads the main text of the page. Pages behind a sign-in can't be read."}
          </p>
        </label>
      )}

      {tab === "video" && (
        <div className="space-y-3">
          <label className="block">
            <Label>YouTube video link</Label>
            <Input type="url" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} disabled={busy} />
            <p className="mt-1.5 text-[12px] text-muted">The video plays from YouTube; Algojua keeps its transcript with times, so answers can jump to the moment.</p>
          </label>
          <label className="block">
            <Label hint="optional">Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The video's own title is used if you leave this empty" maxLength={160} disabled={busy} />
          </label>
          <label className="block">
            <Label hint="optional">Transcript</Label>
            <Textarea
              rows={5}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={"Leave empty and the AI watches the video (public videos only).\nOr paste YouTube's transcript: under the video, open the description, choose Show transcript, select it all and copy."}
              maxLength={400000}
              disabled={busy}
            />
          </label>
        </div>
      )}

      {tab === "text" && (
        <div className="space-y-3">
          <label className="block">
            <Label>Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Week 3 notes" maxLength={160} disabled={busy} />
          </label>
          <label className="block">
            <Label hint={`${text.length.toLocaleString()} characters`}>Text</Label>
            <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste your notes here" maxLength={400000} disabled={busy} />
          </label>
        </div>
      )}

      {showPrepare && (
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-line bg-cream/60 px-3 py-2.5">
          <input
            type="checkbox"
            checked={prepare}
            onChange={(e) => setPrepare(e.target.checked)}
            disabled={busy}
            className="mt-0.5 size-5 shrink-0 accent-moss"
          />
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold">Get it ready for students</span>
            <span className="block text-[12px] text-muted">A whiteboard lesson, a quiz and flashcards are made as soon as it&apos;s read (uses AI). You can check and edit them after.</span>
          </span>
        </label>
      )}

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[12px] text-muted">
          {target ? (
            <>
              Goes to <span className="font-semibold text-ink-3">{target.name}</span>.{" "}
            </>
          ) : null}
          {sendPrepare ? "Reading takes a minute; the lesson, quiz and flashcards follow." : "It takes a minute to get ready."}
        </p>
        <div className="flex gap-2">
          {busy && tab === "upload" && (
            <Button type="button" variant="ghost" onClick={() => xhrRef.current?.abort()}>
              Cancel
            </Button>
          )}
          <Button type="submit" loading={busy} disabled={!targetId} className="flex-1 sm:flex-none">
            Add
          </Button>
        </div>
      </div>
    </form>
  );
}
