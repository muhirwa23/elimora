"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { mutate as globalMutate } from "swr";
import {
  AlignLeft,
  BarChart3,
  BookOpen,
  Check,
  ClipboardList,
  Copy,
  FileText,
  Globe,
  GraduationCap,
  Plus,
  Presentation,
  RefreshCw,
  Settings2,
  Trash2,
  Users,
  Clapperboard,
  Sparkles, Image as ImageIcon
} from "lucide-react";
import { api, useApi, useMe } from "@/lib/client/api";
import { AddMaterial, type MaterialPurpose } from "@/components/AddMaterial";
import { ExamBuilder, type ExamBuilderDoc } from "@/components/exams/ExamBuilder";
import { NextStepCard } from "@/components/adaptive/NextStepCard";
import { CourseReadiness } from "@/components/setup/CourseReadiness";
import { cardHelpLevel, HelpLevelBadge, HelpLevelPicker, type HelpLevel } from "@/components/exams/HelpLevel";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Input, Label, Spinner } from "@/components/ui";
import { WritingSection } from "@/components/writing/WritingSection";
import { DebateSection } from "@/components/debate/DebateSection";

type DocStatus = "queued" | "processing" | "ready" | "failed";

interface SpaceDoc {
  id: string;
  title: string;
  kind: "pdf" | "docx" | "pptx" | "text" | "web" | "video" | "image";
  purpose: MaterialPurpose;
  status: DocStatus;
  error: string | null;
  pageCount: number | null;
  sourceUrl: string | null;
  createdAt: string;
}

interface SpaceExam {
  id: string;
  title: string;
  status: "queued" | "running" | "ready" | "failed";
  published: boolean;
  createdAt: string;
  questionCount: number;
  best: number | string | null;
  settings?: { helpLevel?: unknown } | null;
}

interface SpaceData {
  space: {
    id: string;
    kind: "class" | "personal";
    name: string;
    subject: string | null;
    level: string | null;
    joinCode: string | null;
    settings: { allowOutsideKnowledge?: boolean; helpLevel?: unknown } & Record<string, unknown>;
  };
  access: "manage" | "learn";
  documents: SpaceDoc[];
  exams: SpaceExam[];
  counts: { students: number; lecturers: number };
}

const KIND_ICON: Record<SpaceDoc["kind"], ReactNode> = {
  pdf: <FileText className="size-5" />,
  docx: <FileText className="size-5" />,
  pptx: <Presentation className="size-5" />,
  video: <Clapperboard className="size-5" />,
  text: <AlignLeft className="size-5" />,
  web: <Globe className="size-5" />,
  image: <ImageIcon className="size-5" />,
};

const KIND_LABEL: Record<SpaceDoc["kind"], string> = { pdf: "PDF", docx: "Word", pptx: "Slides", text: "Text", web: "Web page", video: "Video", image: "Photo" };

function isPending(s: string) {
  return s === "queued" || s === "processing" || s === "running";
}

function DocStatusChip({ status }: { status: DocStatus }) {
  if (status === "ready") return null;
  if (status === "failed") return <Badge tone="coral">Couldn&apos;t read</Badge>;
  return (
    <Badge tone="amber">
      <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
      {status === "queued" ? "Waiting" : "Reading"}
    </Badge>
  );
}

function DocCard({ doc, manage, onChange }: { doc: SpaceDoc; manage: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState<"retry" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function retry() {
    setBusy("retry");
    setError(null);
    try {
      await api(`/api/documents/${doc.id}/retry`, { method: "POST" });
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function remove() {
    if (!window.confirm(`Delete "${doc.title}"? Its study sets, chats and highlights go too.`)) return;
    setBusy("delete");
    setError(null);
    try {
      await api(`/api/documents/${doc.id}`, { method: "DELETE" });
      onChange();
      void globalMutate("/api/home");
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }
  return (
    <div className="group relative flex flex-col rounded-[var(--radius-card)] border border-line bg-paper p-4 shadow-[var(--shadow-soft)] transition hover:border-ink/25">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sage text-moss">{KIND_ICON[doc.kind]}</span>
        <div className="min-w-0 flex-1">
          <Link href={`/app/docs/${doc.id}`} className="line-clamp-2 text-[15px] font-bold leading-snug after:absolute after:inset-0 after:content-['']">
            {doc.title}
          </Link>
          <div className="mt-0.5 text-[12px] text-muted">
            {KIND_LABEL[doc.kind]}
            {doc.pageCount ? ` · ${doc.pageCount} ${doc.kind === "video" ? "part" : "page"}${doc.pageCount === 1 ? "" : "s"}` : ""}
          </div>
        </div>
        {manage && (
          <button
            type="button"
            onClick={remove}
            disabled={busy !== null}
            className="relative z-10 rounded-lg p-1.5 text-muted opacity-100 transition hover:bg-coral/10 hover:text-coral focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
            aria-label={`Delete ${doc.title}`}
          >
            {busy === "delete" ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
          </button>
        )}
      </div>
      {doc.status !== "ready" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DocStatusChip status={doc.status} />
          {doc.status === "failed" && manage && (
            <Button size="sm" variant="outline" className="relative z-10" onClick={retry} loading={busy === "retry"} icon={<RefreshCw className="size-3.5" />}>
              Retry
            </Button>
          )}
        </div>
      )}
      {doc.status === "failed" && doc.error && <p className="mt-2 line-clamp-3 text-[12px] text-coral">{doc.error}</p>}
      {error && <p className="relative z-10 mt-2 text-[12px] text-coral">{error}</p>}
    </div>
  );
}

function JoinCodeCard({ spaceId, code, onChange }: { spaceId: string; code: string | null; onChange: () => void }) {
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const [busy, setBusy] = useState(false);
  async function copy(what: "code" | "link") {
    if (!code) return;
    const text = what === "code" ? code : `${location.origin}/signup?code=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      window.prompt("Copy this:", text);
    }
  }
  async function newCode() {
    if (!window.confirm("Make a new code? The old code stops working. Students already in the class stay in it.")) return;
    setBusy(true);
    try {
      await api(`/api/spaces/${spaceId}/code`, { method: "POST" });
      onChange();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="flex flex-col gap-3 bg-sage/50 p-4 sm:flex-row sm:items-center">
      <div className="flex-1">
        <div className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted">Class code</div>
        <div className="font-display text-[28px] font-extrabold tracking-[0.18em]">{code ?? "—"}</div>
        <p className="text-[12px] text-muted">New students sign up with this code. Students who already have an account use “Join a class”.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => copy("code")} icon={copied === "code" ? <Check className="size-4" /> : <Copy className="size-4" />}>
          {copied === "code" ? "Copied" : "Copy code"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => copy("link")} icon={copied === "link" ? <Check className="size-4" /> : <Copy className="size-4" />}>
          {copied === "link" ? "Copied" : "Copy sign-up link"}
        </Button>
        <Button size="sm" variant="ghost" onClick={newCode} loading={busy} icon={<RefreshCw className="size-4" />}>
          New code
        </Button>
      </div>
    </Card>
  );
}

function SettingsPopover({ data, onSaved, onDeleted }: { data: SpaceData; onSaved: () => void; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="relative" ref={wrap}>
      <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" icon={<Settings2 className="size-4" />}>
        Settings
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="Space settings"
          className="fixed inset-x-4 top-20 z-40 max-h-[calc(100vh-6rem)] animate-rise overflow-y-auto sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[340px] rounded-2xl border border-line bg-paper p-4 shadow-[var(--shadow-lift)]"
        >
          <SettingsForm
            data={data}
            onSaved={() => {
              setOpen(false);
              onSaved();
            }}
            onDeleted={onDeleted}
          />
        </div>
      )}
    </div>
  );
}

function SettingsForm({ data, onSaved, onDeleted }: { data: SpaceData; onSaved: () => void; onDeleted: () => void }) {
  const { space } = data;
  const [name, setName] = useState(space.name);
  const [subject, setSubject] = useState(space.subject ?? "");
  const [level, setLevel] = useState(space.level ?? "");
  const [outside, setOutside] = useState(Boolean(space.settings?.allowOutsideKnowledge));
  const [help, setHelp] = useState<HelpLevel>(cardHelpLevel(null, space.settings));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return setError("Give it a name.");
    setBusy(true);
    setError(null);
    try {
      await api(`/api/spaces/${space.id}`, {
        method: "PATCH",
        body: { name: name.trim(), subject: subject.trim() || null, level: level.trim() || null, allowOutsideKnowledge: outside, ...(space.kind === "class" ? { helpLevel: help } : {}) },
      });
      void globalMutate("/api/spaces");
      void globalMutate("/api/home");
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/spaces/${space.id}`, { method: "DELETE" });
      onDeleted();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3">
      <label className="block">
        <Label>Name</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <Label>Subject</Label>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={80} />
        </label>
        <label className="block">
          <Label>Level</Label>
          <Input value={level} onChange={(e) => setLevel(e.target.value)} maxLength={80} />
        </label>
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-cream p-3">
        <input type="checkbox" checked={outside} onChange={(e) => setOutside(e.target.checked)} className="mt-0.5 size-4 accent-[#4f784f]" />
        <span className="text-[13px] leading-snug">
          <span className="font-semibold">Let the tutor use general knowledge when the notes don&apos;t cover a question</span>
          <span className="mt-0.5 block text-muted">It will say clearly when an answer is not from the notes.</span>
        </span>
      </label>
      {space.kind === "class" && <HelpLevelPicker value={help} onChange={setHelp} legend="Tutor during tests (course default)" />}
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" loading={busy} className="w-full">
        Save
      </Button>
      {space.kind === "class" && (
        <Link href={`/app/spaces/${space.id}/teach`} className="flex items-center gap-2 rounded-xl px-2 py-2 text-[14px] font-semibold text-ink-3 hover:bg-sage">
          <BarChart3 className="size-4 text-moss" /> Class dashboard
        </Link>
      )}
      <div className="border-t border-line pt-3">
        {!confirmDelete ? (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-[14px] font-semibold text-coral hover:bg-coral/10">
            <Trash2 className="size-4" /> Delete this space
          </button>
        ) : (
          <div className="space-y-2 rounded-xl bg-coral/10 p-3">
            <p className="text-[13px] text-ink">
              This deletes <b>{space.name}</b> with all its files, study sets and exams{space.kind === "class" ? ", and removes every student from it" : ""}. It can&apos;t be undone.
            </p>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="danger" onClick={remove} loading={busy}>
                Delete for good
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                Keep it
              </Button>
            </div>
          </div>
        )}
      </div>
    </form>
  );
}

function Section({ id, title, hint, action, children }: { id?: string; title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-9 scroll-mt-20">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-extrabold">{title}</h2>
          {hint && <p className="text-[13px] text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function examStatus(e: SpaceExam, manage: boolean) {
  if (e.status === "failed") return <Badge tone="coral">Failed</Badge>;
  if (isPending(e.status)) return <Badge tone="amber">Writing questions…</Badge>;
  if (manage && !e.published) return <Badge tone="sage">Draft</Badge>;
  return <Badge tone="mint">Ready</Badge>;
}

export default function SpacePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: me } = useMe();
  const { data, error, mutate } = useApi<SpaceData>(id ? `/api/spaces/${id}` : null, {
    refreshInterval: (latest) => (latest && (latest.documents.some((d) => isPending(d.status)) || latest.exams.some((e) => isPending(e.status))) ? 3000 : 0),
  });
  const [adding, setAdding] = useState<MaterialPurpose | null>(null);
  const [examOpen, setExamOpen] = useState(false);
  const [consentNote, setConsentNote] = useState(false);
  // "Make an exam" from the teach page links here with ?newExam=1: the builder opens for a lecturer (never for a
  // student), and the param is dropped so a reload or a shared link doesn't open it again.
  const [newExamAsked, setNewExamAsked] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("newExam") === "1");
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("newExam")) return;
    url.searchParams.delete("newExam");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  if (error) {
    return (
      <div className="mx-auto max-w-md py-16">
        <EmptyState icon={<BookOpen className="size-5" />} title="Can't open this space" action={<Link href="/app" className="text-sm font-semibold text-moss">Back home</Link>}>
          {error.message}
        </EmptyState>
      </div>
    );
  }
  if (!data || !me) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }

  const { space, access, documents, exams, counts } = data;
  const manage = access === "manage";
  const isClass = space.kind === "class";
  const material = documents.filter((d) => d.purpose === "material");
  const references = documents.filter((d) => d.purpose !== "material");
  const examDocs: ExamBuilderDoc[] = documents.map((d) => ({ id: d.id, title: d.title, purpose: d.purpose, status: d.status }));
  const canAdd = manage;
  const readyMaterial = material.some((d) => d.status === "ready");

  return (
    <div className="animate-fade-in">
      <Link href="/app" className="text-[13px] font-semibold text-muted hover:text-ink">
        ← Home
      </Link>
      <header className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className={cn("grid size-12 shrink-0 place-items-center rounded-2xl", isClass ? "bg-ink text-lime" : "bg-sage text-moss")}>
            {isClass ? <GraduationCap className="size-6" /> : <BookOpen className="size-6" />}
          </span>
          <div className="min-w-0">
            <h1 className="text-[26px] font-extrabold leading-tight sm:text-[30px]">{space.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <Badge tone={isClass ? "ink" : "sage"}>{isClass ? "Class" : "Personal"}</Badge>
              {space.subject && <span>{space.subject}</span>}
              {space.level && <span>· {space.level}</span>}
              {isClass && (
                <span className="inline-flex items-center gap-1">
                  · <Users className="size-3.5" /> {counts.students} {counts.students === 1 ? "student" : "students"}
                </span>
              )}
            </div>
          </div>
        </div>
        {(!manage || !isClass) && (
          <Link
            href={`/app/spaces/${space.id}/practice`}
            className="inline-flex h-8 items-center gap-2 self-start rounded-xl bg-lime px-3 text-[13px] font-semibold text-ink hover:bg-lime-2"
          >
            <Sparkles className="size-4" /> Practise what&apos;s due
          </Link>
        )}
        {manage && (
          <div className="flex flex-wrap gap-2">
            {isClass && (
              <Link
                href={`/app/spaces/${space.id}/teach`}
                className="inline-flex h-8 items-center gap-2 rounded-xl border border-line bg-paper px-3 text-[13px] font-semibold hover:bg-cream"
              >
                <BarChart3 className="size-4 text-moss" /> Class dashboard
              </Link>
            )}
            <SettingsPopover
              data={data}
              onSaved={() => void mutate()}
              onDeleted={() => {
                void globalMutate("/api/spaces");
                void globalMutate("/api/home");
                router.push("/app");
              }}
            />
          </div>
        )}
      </header>

      {(!manage || !isClass) && readyMaterial && <NextStepCard spaceId={space.id} className="mt-6" />}

      {manage && isClass && (
        <div className="mt-6">
          <CourseReadiness spaceId={space.id} onMakeExam={() => setExamOpen(true)} onAddMaterial={() => setAdding("material")} className="mb-4" />
          <JoinCodeCard spaceId={space.id} code={space.joinCode} onChange={() => void mutate()} />
        </div>
      )}

      <Section
        title="Material"
        hint={isClass && !manage ? "Added by your lecturer. Open a file to ask questions, make flashcards or start a lesson." : undefined}
        action={
          canAdd && (
            <Button size="sm" onClick={() => setAdding("material")} icon={<Plus className="size-4" />}>
              Add material
            </Button>
          )
        }
      >
        {material.length === 0 ? (
          <EmptyState
            icon={<FileText className="size-5" />}
            title={canAdd ? "Add your first file" : "No material yet"}
            action={
              canAdd && (
                <Button size="sm" onClick={() => setAdding("material")} icon={<Plus className="size-4" />}>
                  Add material
                </Button>
              )
            }
          >
            {canAdd
              ? isClass
                ? "Upload notes, slides or a reading. Students in this class can learn from them as soon as they're ready."
                : "Upload a book, notes or a web page to study from."
              : "Your lecturer hasn't added any files yet. Check back soon."}
          </EmptyState>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {material.map((d) => (
              <DocCard key={d.id} doc={d} manage={manage} onChange={() => void mutate()} />
            ))}
          </div>
        )}
      </Section>

      {(isClass || references.length > 0) && (
        <Section
          title="Past papers and syllabus"
          hint="Used to shape practice exams in the style of real ones."
          action={
            canAdd && (
              <Button size="sm" variant="outline" onClick={() => setAdding("past_paper")} icon={<Plus className="size-4" />}>
                Add past paper
              </Button>
            )
          }
        >
          {references.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line bg-cream/60 px-4 py-5 text-[14px] text-muted">
              {canAdd ? "Add a past exam paper or the syllabus so practice exams match what students will really face." : "None added yet."}
            </p>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
              {references.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sage text-moss">
                    <ClipboardList className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/app/docs/${d.id}`} className="block truncate text-[14px] font-semibold hover:underline">
                      {d.title}
                    </Link>
                    <div className="text-[12px] text-muted">
                      {d.purpose === "past_paper" ? "Past paper" : "Syllabus"}
                      {d.pageCount ? ` · ${d.pageCount} pages` : ""}
                      {d.status === "failed" && d.error ? <span className="text-coral"> · {d.error}</span> : null}
                    </div>
                  </div>
                  <DocStatusChip status={d.status} />
                  {manage && <RefActions doc={d} onChange={() => void mutate()} />}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section
        id="exams"
        title="Exams"
        hint={isClass && !manage ? "Exams from your lecturer, and practice exams you make yourself." : "Timed practice built from this space's material."}
        action={
          <Button
            size="sm"
            variant={readyMaterial ? "primary" : "outline"}
            onClick={() => {
              if (me.user.needsGuardianConsent) return setConsentNote(true);
              setExamOpen(true);
            }}
            disabled={!readyMaterial}
            title={readyMaterial ? undefined : "Add material and wait until it's ready"}
            icon={<Plus className="size-4" />}
          >
            {manage ? "New exam" : "Practice exam"}
          </Button>
        }
      >
        {consentNote && <ErrorNote>Your school needs a parent&apos;s or guardian&apos;s consent before you can make practice exams.</ErrorNote>}
        {exams.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line bg-cream/60 px-4 py-5 text-[14px] text-muted">
            {readyMaterial ? "No exams yet. Make one from the material above." : "Once material is ready you can build an exam from it."}
          </p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
            {exams.map((e) => {
              const best = e.best === null || e.best === undefined ? null : Math.round(Number(e.best) * 100);
              return (
                <li key={e.id}>
                  <Link href={`/app/exams/${e.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-cream">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-lime/60 text-ink">
                      <ClipboardList className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-semibold">{e.title}</div>
                      <div className="text-[12px] text-muted">
                        {e.questionCount ? `${e.questionCount} questions` : "Questions on the way"}
                        {best !== null ? ` · best ${best}%` : ""}
                      </div>
                    </div>
                    {space.kind === "class" && <HelpLevelBadge level={cardHelpLevel(e, space.settings, { id: me.user.id, manage })} short className="shrink-0" />}
                    {examStatus(e, manage)}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {isClass && (
        <WritingSection spaceId={space.id} manage={manage} docs={material.filter((d) => d.status === "ready").map((d) => ({ id: d.id, title: d.title }))} Section={Section} />
      )}
      {isClass && (
        <DebateSection spaceId={space.id} docs={material.filter((d) => d.status === "ready").map((d) => ({ id: d.id, title: d.title }))} Section={Section} />
      )}

      <AddMaterial
        open={adding !== null}
        onClose={() => setAdding(null)}
        spaceId={space.id}
        defaultPurpose={adding ?? "material"}
        onAdded={() => {
          setAdding(null);
          void mutate();
          void globalMutate("/api/home");
          void globalMutate(`/api/spaces/${space.id}/readiness`);
        }}
      />
      <ExamBuilder
        spaceId={space.id}
        open={examOpen || (newExamAsked && manage)}
        onClose={() => {
          setExamOpen(false);
          setNewExamAsked(false);
        }}
        documents={examDocs}
        helpChoice={manage && space.kind === "class" ? { courseLevel: cardHelpLevel(null, space.settings) } : undefined}
        onCreated={(examId) => {
          setExamOpen(false);
          setNewExamAsked(false);
          router.push(`/app/exams/${examId}`);
        }}
      />
    </div>
  );
}

function RefActions({ doc, onChange }: { doc: SpaceDoc; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex shrink-0 gap-1">
      {doc.status === "failed" && (
        <button
          type="button"
          className="rounded-lg p-1.5 text-muted hover:bg-sage hover:text-ink"
          aria-label={`Retry ${doc.title}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/api/documents/${doc.id}/retry`, { method: "POST" });
              onChange();
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw className="size-4" />
        </button>
      )}
      <button
        type="button"
        className="rounded-lg p-1.5 text-muted hover:bg-coral/10 hover:text-coral"
        aria-label={`Delete ${doc.title}`}
        disabled={busy}
        onClick={async () => {
          if (!window.confirm(`Delete "${doc.title}"?`)) return;
          setBusy(true);
          try {
            await api(`/api/documents/${doc.id}`, { method: "DELETE" });
            onChange();
          } finally {
            setBusy(false);
          }
        }}
      >
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}
