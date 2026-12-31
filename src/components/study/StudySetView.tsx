"use client";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { BadgeCheck, CircleDashed, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Badge, Button, cn, Spinner } from "@/components/ui";
import { KIND_LABEL } from "@/lib/study/schemas";
import type { StudyKind, StudySet, StudyViewProps } from "./types";
import dynamic from "next/dynamic";

type AnyView = ComponentType<StudyViewProps<never>>;

// Each study view loads only when it is opened, so a document page doesn't carry the whiteboard, the quiz and the
// rest in its first download (the whiteboard alone is about 77 kB gzipped).
const viewLoading = () => (
  <div className="grid min-h-[30vh] place-items-center">
    <Spinner />
  </div>
);
const VIEWS: Record<StudyKind, AnyView> = {
  summary: dynamic(() => import("./views/Summary").then((m) => m.SummaryView as AnyView), { loading: viewLoading }),
  notes: dynamic(() => import("./views/Notes").then((m) => m.NotesView as AnyView), { loading: viewLoading }),
  chapters: dynamic(() => import("./views/Chapters").then((m) => m.ChaptersView as AnyView), { loading: viewLoading }),
  flashcards: dynamic(() => import("./views/Flashcards").then((m) => m.FlashcardsView as AnyView), { loading: viewLoading }),
  quiz: dynamic(() => import("./views/Quiz").then((m) => m.QuizView as AnyView), { loading: viewLoading }),
  lesson_plan: dynamic(() => import("./views/LessonPlan").then((m) => m.LessonPlanView as AnyView), { loading: viewLoading }),
  podcast: dynamic(() => import("./views/Podcast").then((m) => m.PodcastView as AnyView), { loading: viewLoading }),
  whiteboard: dynamic(() => import("./whiteboard/WhiteboardPlayer").then((m) => m.WhiteboardView as AnyView), { loading: viewLoading }),
};

const MAKING: Record<StudyKind, string> = {
  summary: "summary",
  notes: "notes",
  chapters: "chapter map",
  flashcards: "flashcards",
  quiz: "quiz",
  lesson_plan: "study plan",
  podcast: "audio recap",
  whiteboard: "whiteboard lesson",
};

interface SetResponse {
  set: StudySet;
  access: "manage" | "learn";
  progress: { cardNo: number; dueAt: string; reps: number; lapses: number }[];
  /** A "Remake" of a ready set: the current version stays in use until the new one is ready. */
  remake?: { status: "making" | "failed"; error: string | null; jobId: number } | null;
}

/** Fetches one study set, shows its making/failed/ready state and renders the right view. */
export function StudySetView({
  setId,
  onJump,
  onOpenTool,
  onDeleted,
  spaceKind,
  onStatusChange,
}: {
  setId: string;
  onJump: (page: number) => void;
  onOpenTool?: (kind: StudyKind, options?: Record<string, unknown>) => void;
  onDeleted?: () => void;
  /** "class" spaces show "Not checked yet" on sets the lecturer hasn't approved. Looked up when not given. */
  spaceKind?: "class" | "personal";
  /** Called when the set's state changes (made, failed, remade), so lists elsewhere can refresh. */
  onStatusChange?: () => void;
}) {
  const { data, error, mutate, isLoading } = useApi<SetResponse>(`/api/study-sets/${setId}`, {
    refreshInterval: (d) => (d && (d.set.status === "queued" || d.set.status === "running" || d.remake?.status === "making") ? 2500 : 0),
  });
  // Tell the study tools list when this set's state changes, so it never says "Ready" for a failed set.
  const stateKey = data ? `${data.set.status}|${data.set.updatedAt}|${data.remake?.status ?? ""}` : "";
  const lastState = useRef(stateKey);
  useEffect(() => {
    if (!stateKey || stateKey === lastState.current) return;
    const first = lastState.current === "";
    lastState.current = stateKey;
    if (!first) onStatusChange?.();
  }, [stateKey, onStatusChange]);
  const [dismissedRemake, setDismissedRemake] = useState<number | null>(null);
  const set = data?.set;
  const { data: spaceData } = useApi<{ space: { kind: "class" | "personal" } }>(!spaceKind && set ? `/api/spaces/${set.spaceId}` : null);
  const kindOfSpace = spaceKind ?? spaceData?.space.kind;
  const [busy, setBusy] = useState<null | "approve" | "remake" | "delete">(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const act = async (what: "approve" | "remake" | "delete", fn: () => Promise<unknown>) => {
    setBusy(what);
    setActionError(null);
    try {
      await fn();
      if (what === "delete") onDeleted?.();
      else await mutate();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "That didn't work. Please try again.");
    } finally {
      setBusy(null);
    }
  };
  const remake = () => act("remake", () => api(`/api/study-sets/${setId}/regenerate`, { method: "POST" }));

  if (error) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <TriangleAlert className="mx-auto mb-2 size-6 text-coral" />
          <p className="text-[14px] font-semibold">We couldn&apos;t open this study set.</p>
          <p className="mt-1 text-[13px] text-muted">{error instanceof Error ? error.message : ""}</p>
          {onDeleted && (
            <Button variant="outline" size="sm" className="mt-3" onClick={onDeleted}>
              Close it
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (isLoading || !set || !data) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    );
  }

  const access = data.access;
  const label = MAKING[set.kind] ?? KIND_LABEL[set.kind]?.toLowerCase() ?? "study set";

  if (set.status === "queued" || set.status === "running") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 px-6 text-center" role="status" aria-live="polite">
        <div className="relative grid size-16 place-items-center rounded-2xl bg-sage">
          <span className="absolute inset-0 rounded-2xl bg-lime/50 motion-safe:animate-ping motion-safe:[animation-duration:2.2s]" aria-hidden />
          <Spinner className="relative size-6" />
        </div>
        <div>
          <h2 className="font-display text-[18px] font-bold">Making your {label}…</h2>
          <MakingNote since={set.updatedAt} onRetry={remake} retrying={busy === "remake"} />
        </div>
        <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-sage" aria-hidden>
          <div className="el-shimmer h-full w-1/3 rounded-full bg-gradient-to-r from-lime via-mint to-lime" />
        </div>
        <style>{`@keyframes el-shimmer { 0% { transform: translateX(-100%) } 100% { transform: translateX(300%) } }
@media (prefers-reduced-motion: no-preference) { .el-shimmer { animation: el-shimmer 1.6s ease-in-out infinite } }`}</style>
      </div>
    );
  }

  if (set.status === "failed" || !set.content) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-coral/10 text-coral">
          <TriangleAlert className="size-5" />
        </span>
        <div>
          <h2 className="font-display text-[17px] font-bold">We couldn&apos;t make this {label}</h2>
          <p className="mt-1 max-w-sm text-[13.5px] text-muted">{set.error || "Something went wrong while making it."}</p>
        </div>
        {actionError && <p className="text-[13px] text-coral">{actionError}</p>}
        <Button variant="primary" size="sm" icon={<RefreshCw className="size-4" />} loading={busy === "remake"} onClick={remake}>
          Try again
        </Button>
      </div>
    );
  }

  const View = VIEWS[set.kind];
  const props: StudyViewProps<never> = {
    set: set as StudySet<never>,
    content: set.content as never,
    access,
    onJump,
    onOpenTool,
    refresh: () => void mutate(),
    progress: set.kind === "flashcards" ? data.progress : undefined,
  };
  const fullHeight = set.kind === "whiteboard";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-4 py-2.5">
        <h2 className="min-w-0 flex-1 truncate font-display text-[15.5px] font-bold" title={set.title}>
          {set.title}
        </h2>
        {/* Approval is a class thing: in a personal library nobody else checks the set. */}
        {kindOfSpace !== "class" ? null : set.approvedAt ? (
          <Badge tone="mint">
            <BadgeCheck className="size-3" /> Checked by your lecturer
          </Badge>
        ) : (
          kindOfSpace === "class" && (
            <Badge tone="amber">
              <CircleDashed className="size-3" /> Not checked yet
            </Badge>
          )
        )}
        {set.content.offline && <Badge tone="sage">Made without AI</Badge>}
        {access === "manage" && (
          <div className="flex w-full items-center gap-1 sm:w-auto">
            {kindOfSpace === "class" && <Button
              size="sm"
              variant={set.approvedAt ? "ghost" : "soft"}
              loading={busy === "approve"}
              onClick={() => act("approve", () => api(`/api/study-sets/${setId}`, { method: "PATCH", body: { approved: !set.approvedAt } }))}
              icon={<BadgeCheck className="size-3.5" />}
            >
              {set.approvedAt ? "Unapprove" : "Approve"}
            </Button>}
            <Button size="sm" variant="ghost" loading={busy === "remake"} onClick={remake} icon={<RefreshCw className="size-3.5" />}>
              Remake
            </Button>
            {confirmDelete ? (
              <span className="flex items-center gap-1">
                <Button size="sm" variant="danger" loading={busy === "delete"} onClick={() => act("delete", () => api(`/api/study-sets/${setId}`, { method: "DELETE" }))}>
                  Delete
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(true)} icon={<Trash2 className="size-3.5" />} aria-label="Delete this study set">
                <span className="hidden sm:inline">Delete</span>
              </Button>
            )}
          </div>
        )}
        {actionError && <p className="w-full text-[12.5px] text-coral">{actionError}</p>}
      </header>
      {data.remake && data.remake.jobId !== dismissedRemake && (
        <RemakeBanner
          remake={data.remake}
          retrying={busy === "remake"}
          onRetry={remake}
          onDismiss={() => setDismissedRemake(data.remake!.jobId)}
        />
      )}
      <div className={cn("min-h-0 flex-1", fullHeight ? "flex flex-col" : "scroll-thin overflow-y-auto px-4 py-4 sm:px-5")}>
        <View key={set.updatedAt} {...props} />
      </div>
    </div>
  );
}

/** Shown above a set while its new version is made, or when making it failed; the current version stays usable. */
function RemakeBanner({
  remake,
  retrying,
  onRetry,
  onDismiss,
}: {
  remake: NonNullable<SetResponse["remake"]>;
  retrying: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  if (remake.status === "making") {
    return (
      <div role="status" data-remake="making" className="flex shrink-0 items-center gap-2 border-b border-line bg-sage/60 px-4 py-2 text-[13px] text-ink">
        <Spinner className="size-3.5" />
        Making a new version. You can keep using this one until it&apos;s ready.
      </div>
    );
  }
  return (
    <div role="status" data-remake="failed" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-coral/10 px-4 py-2 text-[13px] text-ink">
      <TriangleAlert className="size-4 shrink-0 text-coral" />
      <span className="min-w-0 flex-1">
        We couldn&apos;t make a new version, so this one is kept. {remake.error ?? ""}
      </span>
      <Button size="sm" variant="outline" loading={retrying} onClick={onRetry} icon={<RefreshCw className="size-3.5" />}>
        Try again
      </Button>
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Hide
      </Button>
    </div>
  );
}

/** The wait message, with an honest update when it runs long and a way out (the server also gives up after a few minutes). */
function MakingNote({ since, onRetry, retrying }: { since: string; onRetry: () => void; retrying: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);
  const secs = Math.max(0, (now - new Date(since).getTime()) / 1000);
  return (
    <>
      <p className="mt-1 max-w-xs text-[13.5px] leading-relaxed text-muted">
        {secs < 75
          ? "We're reading the document page by page. This usually takes under a minute, so feel free to keep chatting."
          : "The AI model is slower than usual right now. We'll keep trying for a little longer."}
      </p>
      {secs >= 150 && (
        <Button variant="outline" size="sm" className="mt-3" icon={<RefreshCw className="size-4" />} loading={retrying} onClick={onRetry}>
          Start again
        </Button>
      )}
    </>
  );
}

