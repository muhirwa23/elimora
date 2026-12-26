"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { mutate as globalMutate } from "swr";
import {
  AlignLeft,
  ArrowRight,
  BookOpen,
  FileText,
  Flame,
  Globe,
  GraduationCap,
  KeyRound,
  Layers,
  Link2,
  Plus,
  Presentation,
  Sparkles,
  Type,
  UploadCloud,
  Users,
  X,
  Clapperboard,
} from "lucide-react";
import { api, useApi, useMe, type Me } from "@/lib/client/api";
import { AddMaterial, type MaterialTab } from "@/components/AddMaterial";
import { Badge, Button, Card, cn, ErrorNote, Input, Label, Modal, Segmented, Spinner } from "@/components/ui";

interface HomeSpace {
  id: string;
  name: string;
  subject: string | null;
  level: string | null;
  kind: "class" | "personal";
  access: "manage" | "learn";
  institutionId: string | null;
  institutionName: string | null;
  documentCount: number;
  studentCount: number;
}

interface RecentDoc {
  id: string;
  title: string;
  kind: "pdf" | "docx" | "pptx" | "text" | "web" | "video";
  status: "queued" | "processing" | "ready" | "failed";
  pageCount: number | null;
  spaceName: string;
  spaceId: string;
}

interface HomeData {
  spaces: HomeSpace[];
  recent: RecentDoc[];
  dueCards: number;
}

const KIND_ICON: Record<RecentDoc["kind"], ReactNode> = {
  pdf: <FileText className="size-5" />,
  docx: <FileText className="size-5" />,
  pptx: <Presentation className="size-5" />,
  video: <Clapperboard className="size-5" />,
  text: <AlignLeft className="size-5" />,
  web: <Globe className="size-5" />,
};

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function StatusChip({ status }: { status: RecentDoc["status"] }) {
  if (status === "ready") return <Badge tone="mint">Ready</Badge>;
  if (status === "failed") return <Badge tone="coral">Couldn&apos;t read</Badge>;
  return (
    <Badge tone="amber">
      <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
      Getting ready
    </Badge>
  );
}

function NewSpaceModal({ open, onClose, me }: { open: boolean; onClose: () => void; me: Me }) {
  const router = useRouter();
  const canClass = me.can.createCourse;
  const [kind, setKind] = useState<"class" | "personal">(canClass ? "class" : "personal");
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [level, setLevel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return setError("Give it a name.");
    setBusy(true);
    setError(null);
    try {
      const { id } = await api<{ id: string }>("/api/spaces", {
        body: { name: name.trim(), subject: subject.trim() || undefined, level: level.trim() || undefined, kind },
      });
      await Promise.all([globalMutate("/api/spaces"), globalMutate("/api/home")]);
      router.push(`/app/spaces/${id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={kind === "class" ? "New class" : "New personal space"}>
      <form onSubmit={submit} className="space-y-4">
        {canClass && (
          <Segmented<"class" | "personal">
            value={kind}
            onChange={setKind}
            options={[
              { value: "class", label: "Class" },
              { value: "personal", label: "Personal space" },
            ]}
          />
        )}
        <p className="text-[13px] text-muted">
          {kind === "class"
            ? "Students join a class with its code and learn from the material you add."
            : "Only you can see a personal space. Use it for your own books and notes."}
        </p>
        <label className="block">
          <Label>Name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "class" ? "e.g. S5 Biology" : "e.g. Exam revision"} maxLength={120} autoFocus />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <Label hint="optional">Subject</Label>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Biology" maxLength={80} />
          </label>
          <label className="block">
            <Label hint="optional">Level</Label>
            <Input value={level} onChange={(e) => setLevel(e.target.value)} placeholder={me.institution.kind === "school" ? "e.g. S5" : "e.g. Year 2"} maxLength={80} />
          </label>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" loading={busy} className="w-full">
          Create
        </Button>
      </form>
    </Modal>
  );
}

function JoinClassModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [askYear, setAskYear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (code.trim().length < 4) return setError("Enter the code from your institution.");
    if (askYear && !/^\d{4}$/.test(birthYear)) return setError("Add your year of birth.");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string | null; institutionName: string }>("/api/spaces/join", {
        body: { code: code.trim(), ...(birthYear ? { birthYear: Number(birthYear) } : {}) },
      });
      await Promise.all([globalMutate("/api/spaces"), globalMutate("/api/home"), globalMutate("/api/me")]);
      if (r.id) router.push(`/app/spaces/${r.id}`);
      else {
        setJoined(r.institutionName);
        setBusy(false);
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (/year of birth/i.test(msg)) setAskYear(true);
      setError(msg);
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Join with a code">
      {joined ? (
        <div className="space-y-4">
          <p className="rounded-xl bg-mint/40 px-3 py-2 text-[15px]" role="status">You&apos;ve joined <strong>{joined}</strong>. Its courses appear on your home page as soon as you&apos;re enrolled in them.</p>
          <Button className="w-full" onClick={onClose}>Done</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-[14px] text-muted">Use the code from your school, university, lecturer or organisation.</p>
          <label className="block">
            <Label>Code</Label>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16))}
              placeholder="e.g. K7M2QXPA"
              autoCapitalize="characters"
              autoComplete="off"
              className="font-display text-[17px] font-bold tracking-[0.18em]"
              autoFocus
            />
          </label>
          {askYear && (
            <label className="block">
              <Label hint="schools need it to protect students under 16">Year of birth</Label>
              <Input inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, "").slice(0, 4))} />
            </label>
          )}
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" loading={busy} className="w-full">Join</Button>
        </form>
      )}
    </Modal>
  );
}

/** My library first, then one group per institution. */
function groupSpaces(spaces: HomeSpace[]) {
  const groups: { key: string; label: string | null; spaces: HomeSpace[] }[] = [];
  const personal = spaces.filter((s) => s.kind === "personal");
  if (personal.length) groups.push({ key: "personal", label: spaces.some((s) => s.kind === "class") ? "My library" : null, spaces: personal });
  for (const s of spaces.filter((x) => x.kind === "class")) {
    const key = s.institutionId ?? "none";
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, label: s.institutionName, spaces: [] }));
    g.spaces.push(s);
  }
  return groups;
}

function ActionTile({ icon, label, hint, onClick }: { icon: ReactNode; label: string; hint: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex items-center gap-3 rounded-2xl border border-line bg-paper p-3.5 text-left transition hover:border-ink/25 hover:shadow-[var(--shadow-soft)] sm:flex-col sm:items-start sm:p-4"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sage text-moss transition group-hover:bg-lime group-hover:text-ink">{icon}</span>
      <span>
        <span className="block text-[15px] font-bold">{label}</span>
        <span className="block text-[12px] text-muted">{hint}</span>
      </span>
    </button>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-9">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-extrabold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function StaffGettingStarted({ onNewClass, onUpload }: { onNewClass: () => void; onUpload: () => void }) {
  const steps = [
    { title: "Create a class", text: "Give it a name, subject and level.", action: <Button size="sm" onClick={onNewClass} icon={<Plus className="size-4" />}>New class</Button> },
    { title: "Upload your notes", text: "Slides, PDFs, Word files or past papers.", action: <Button size="sm" variant="outline" onClick={onUpload} icon={<UploadCloud className="size-4" />}>Upload</Button> },
    { title: "Share the code", text: "Students sign up with the class code and start learning.", action: null },
  ];
  return (
    <Card className="p-5 sm:p-6">
      <h3 className="text-[16px] font-extrabold">Get your first class ready</h3>
      <p className="mt-1 text-[14px] text-muted">Three steps and your students have a tutor that knows your notes.</p>
      <ol className="mt-5 grid gap-3 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex flex-col rounded-2xl bg-cream/80 p-4">
            <span className="grid size-7 place-items-center rounded-full bg-ink text-[13px] font-bold text-lime">{i + 1}</span>
            <span className="mt-3 text-[15px] font-bold">{s.title}</span>
            <span className="mt-0.5 flex-1 text-[13px] text-muted">{s.text}</span>
            {s.action && <span className="mt-3">{s.action}</span>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function HomeInner() {
  const router = useRouter();
  const search = useSearchParams();
  const { data: me } = useMe();
  const { data, error, mutate } = useApi<HomeData>("/api/home", {
    refreshInterval: (latest) => (latest?.recent.some((d) => d.status === "queued" || d.status === "processing") ? 3000 : 0),
  });
  const [spaceModal, setSpaceModal] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [addTab, setAddTab] = useState<MaterialTab | null>(null);
  const [bannerHidden, setBannerHidden] = useState(() => typeof window !== "undefined" && sessionStorage.getItem("elimora:ai-banner") === "hidden");

  if (!me || !data) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        {error ? <ErrorNote>{error.message}</ErrorNote> : <Spinner />}
      </div>
    );
  }

  const newFromUrl = search.get("new") === "space";
  const showSpaceModal = spaceModal || newFromUrl;
  const closeSpaceModal = () => {
    setSpaceModal(false);
    if (newFromUrl) router.replace("/app");
  };

  const isStaff = me.hasStaffRole;
  const isStudent = !isStaff;
  const blocked = me.memberships.filter((m) => m.status !== "active");
  const firstName = me.user.name.trim().split(/\s+/)[0] || me.user.name;
  const classes = data.spaces.filter((s) => s.kind === "class");
  const managedClass = classes.find((s) => s.access === "manage");
  const defaultSpace = isStaff && managedClass ? managedClass.id : null;
  const brandNew = data.recent.length === 0 && data.spaces.every((s) => s.documentCount === 0);
  const showAiBanner = me.user.role === "admin" && !me.ai.connected && !bannerHidden;

  return (
    <div className="animate-fade-in">
      {showAiBanner && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-lime-2 bg-lime/40 p-3.5 sm:items-center">
          <Sparkles className="mt-0.5 size-5 shrink-0 text-ink sm:mt-0" />
          <p className="flex-1 text-[14px]">
            Connect an AI model so the tutor, lessons and exams can work.{" "}
            <Link href="/app/settings" className="font-bold underline underline-offset-4">
              Open settings
            </Link>
          </p>
          <button
            type="button"
            className="rounded-lg p-1.5 hover:bg-lime"
            aria-label="Dismiss"
            onClick={() => {
              sessionStorage.setItem("elimora:ai-banner", "hidden");
              setBannerHidden(true);
            }}
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-hand text-[22px] leading-none text-moss">{greeting()},</p>
          <h1 className="mt-1 text-[28px] font-extrabold leading-tight sm:text-[32px]">{firstName}</h1>
        </div>
        <div className="flex items-center gap-2 rounded-full bg-paper px-3 py-1.5 text-[13px] font-semibold shadow-[var(--shadow-soft)]" title={`${me.streak.daysThisWeek} of ${me.streak.goal} study days this week`}>
          <Flame className={cn("size-4", me.streak.weeks > 0 ? "text-amber" : "text-muted")} />
          {me.streak.weeks > 0 ? `${me.streak.weeks}-week streak` : "No streak yet"}
          <span className="font-normal text-muted">
            · {me.streak.daysThisWeek}/{me.streak.goal} days
          </span>
        </div>
      </header>

      <Card className="mt-6 overflow-hidden border-0 bg-ink p-5 text-paper sm:p-7">
        <h2 className="text-[22px] font-extrabold leading-tight sm:text-[26px]">What do you want to learn today?</h2>
        <p className="mt-1 text-[14px] text-paper/70">
          {isStaff ? "Add material to a class and your students can learn from it right away." : "Add a book, notes, a web page or a YouTube video and start asking questions."}
        </p>
        <div className={cn("mt-5 grid gap-2.5 text-ink", isStudent ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-2 lg:grid-cols-4")}>
          <ActionTile icon={<UploadCloud className="size-5" />} label="Upload a file" hint="PDF, Word, PowerPoint" onClick={() => setAddTab("upload")} />
          <ActionTile icon={<Link2 className="size-5" />} label="Paste a link" hint="A web page or article" onClick={() => setAddTab("link")} />
          <ActionTile icon={<Clapperboard className="size-5" />} label="YouTube video" hint="Learn from a video" onClick={() => setAddTab("video")} />
          <ActionTile icon={<Type className="size-5" />} label="Paste text" hint="Notes from anywhere" onClick={() => setAddTab("text")} />
          {isStudent && <ActionTile icon={<KeyRound className="size-5" />} label="Join with a code" hint="From your school or organisation" onClick={() => setJoinOpen(true)} />}
        </div>
      </Card>

      {brandNew && isStaff && (
        <div className="mt-6">
          <StaffGettingStarted onNewClass={() => setSpaceModal(true)} onUpload={() => setAddTab("upload")} />
        </div>
      )}

      <Section title="Continue learning">
        {data.recent.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-cream/60 px-5 py-8 text-center">
            <p className="text-[15px] font-bold">Nothing here yet</p>
            <p className="mx-auto mt-1 max-w-sm text-[14px] text-muted">
              {isStudent
                ? "Join your class with its code, or upload your own notes to My library."
                : "Upload your first file and it shows up here."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button size="sm" onClick={() => setAddTab("upload")} icon={<UploadCloud className="size-4" />}>
                Upload a file
              </Button>
              {isStudent && (
                <Button size="sm" variant="outline" onClick={() => setJoinOpen(true)} icon={<KeyRound className="size-4" />}>
                  Join a class
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="scroll-thin -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
            {data.recent.map((d) => (
              <Link
                key={d.id}
                href={`/app/docs/${d.id}`}
                className="group flex w-[72%] shrink-0 snap-start flex-col rounded-[var(--radius-card)] border border-line bg-paper p-4 shadow-[var(--shadow-soft)] transition hover:border-ink/25 sm:w-auto"
              >
                <span className="grid size-10 place-items-center rounded-xl bg-sage text-moss">{KIND_ICON[d.kind]}</span>
                <span className="mt-3 line-clamp-2 text-[15px] font-bold leading-snug">{d.title}</span>
                <span className="mt-1 truncate text-[12px] text-muted">
                  {d.spaceName}
                  {d.pageCount ? ` · ${d.pageCount} ${d.kind === "video" ? "part" : "page"}${d.pageCount === 1 ? "" : "s"}` : ""}
                </span>
                <span className="mt-3 flex items-center justify-between">
                  <StatusChip status={d.status} />
                  <ArrowRight className="size-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-ink" />
                </span>
              </Link>
            ))}
          </div>
        )}
      </Section>

      <div className="grid gap-x-6 lg:grid-cols-[1fr_300px]">
        <Section
          title="Your spaces"
          action={
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setJoinOpen(true)} icon={<KeyRound className="size-4" />}>
                <span className="hidden sm:inline">Join with a code</span>
                <span className="sm:hidden">Join</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => setSpaceModal(true)} icon={<Plus className="size-4" />}>
                {me.can.createCourse ? "New course" : "New personal space"}
              </Button>
            </div>
          }
        >
          {blocked.length > 0 && (
            <div className="mb-3 space-y-2">
              {blocked.map((m) => (
                <p key={m.id} className="rounded-xl bg-amber/15 px-3 py-2 text-[13px] text-[#7a4a1d]" role="status">
                  {m.status === "institution_suspended"
                    ? `${m.institutionName}'s account is paused, so its courses are hidden for now.`
                    : m.status === "licence_ended"
                      ? `${m.institutionName}'s Algojua licence has ended, so its courses are hidden until the institution renews it. Your own library still works.`
                      : m.status === "suspended"
                      ? `Your access at ${m.institutionName} is suspended. Contact the institution if you think this is a mistake.`
                      : `Your account at ${m.institutionName} has been closed.`}
                </p>
              ))}
            </div>
          )}
          {groupSpaces(data.spaces).map((g) => (
          <div key={g.key} className="mb-4 last:mb-0">
          {g.label && <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-muted">{g.label}</h3>}
          <div className="grid gap-3 sm:grid-cols-2">
            {g.spaces.map((s) => (
              <Link
                key={s.id}
                href={`/app/spaces/${s.id}`}
                className="group flex items-start gap-3 rounded-[var(--radius-card)] border border-line bg-paper p-4 shadow-[var(--shadow-soft)] transition hover:border-ink/25"
              >
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", s.kind === "class" ? "bg-ink text-lime" : "bg-sage text-moss")}>
                  {s.kind === "class" ? <GraduationCap className="size-5" /> : <BookOpen className="size-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">{s.name}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {[s.subject, s.level].filter(Boolean).join(" · ") || (s.kind === "class" ? "Class" : "Personal")}
                  </span>
                  <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ink-3">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="size-3.5 text-moss" />
                      {s.documentCount} {s.documentCount === 1 ? "file" : "files"}
                    </span>
                    {s.kind === "class" && (
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3.5 text-moss" />
                        {s.studentCount} {s.studentCount === 1 ? "student" : "students"}
                      </span>
                    )}
                  </span>
                </span>
              </Link>
            ))}
          </div>
          </div>
          ))}
          {isStudent && classes.length === 0 && (
            <p className="mt-3 text-[13px] text-muted">
              Not in a class yet?{" "}
              <button type="button" onClick={() => setJoinOpen(true)} className="font-semibold text-moss underline-offset-4 hover:underline">
                Join with a code from your institution
              </button>
            </p>
          )}
        </Section>

        <Section title="Review">
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <span className="grid size-11 place-items-center rounded-xl bg-lime text-ink">
                <Layers className="size-5" />
              </span>
              <div>
                <div className="font-display text-[26px] font-extrabold leading-none">{data.dueCards}</div>
                <div className="text-[13px] text-muted">{data.dueCards === 1 ? "card due" : "cards due"}</div>
              </div>
            </div>
            <p className="mt-3 text-[13px] text-muted">
              {data.dueCards > 0 ? "A few minutes now keeps them fresh for the exam." : "You're up to date. Make flashcards from any file to start reviewing."}
            </p>
            <Link
              href="/app/review"
              className={cn(
                "mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition",
                data.dueCards > 0 ? "bg-ink text-paper hover:bg-ink-3" : "border border-line bg-paper text-ink hover:bg-cream",
              )}
            >
              {data.dueCards > 0 ? "Start review" : "Open review"} <ArrowRight className="size-4" />
            </Link>
          </Card>
        </Section>
      </div>

      <AddMaterial
        open={addTab !== null}
        onClose={() => setAddTab(null)}
        initialTab={addTab ?? "upload"}
        spaceId={defaultSpace}
        allowSpacePick
        onAdded={() => {
          setAddTab(null);
          void mutate();
          void globalMutate("/api/spaces");
        }}
      />
      {showSpaceModal && <NewSpaceModal open onClose={closeSpaceModal} me={me} />}
      {joinOpen && <JoinClassModal open onClose={() => setJoinOpen(false)} />}
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-[50vh] place-items-center">
          <Spinner />
        </div>
      }
    >
      <HomeInner />
    </Suspense>
  );
}
