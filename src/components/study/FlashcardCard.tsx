"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { Badge, Pages, Spinner, cn } from "@/components/ui";
import { comesBackThisSession, formatWhen, type ReviewGrade } from "./flashcardQueue";
import { useOutboxSync } from "@/lib/client/offline";

// The maths renderer (markdown + KaTeX, ~115 kB gzipped) loads after the first card shows, so the review page opens
// fast on 4G; until then the card shows its plain words.
type InlineComp = typeof import("./views/shared").InlineText;
let inlineText: InlineComp | null = null;
let inlineLoading: Promise<InlineComp> | null = null;
function loadInlineText(): Promise<InlineComp> {
  inlineLoading ??= import("./views/shared").then((m) => (inlineText = m.InlineText));
  inlineLoading.catch(() => {
    inlineLoading = null; // offline: try again next time
  });
  return inlineLoading;
}

function CardText({ text }: { text: string }) {
  const [Inline, setInline] = useState<InlineComp | null>(() => inlineText);
  useEffect(() => {
    if (Inline) return;
    let live = true;
    loadInlineText()
      .then((c) => live && setInline(() => c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [Inline]);
  return Inline ? <Inline text={text} /> : <span>{text}</span>;
}

/** What saving one rating gave: the next due date, or "kept on this device" when the connection was gone. */
export type GradeOutcome = { due: string } | { queued: true };

export interface ReviewItem {
  /** unique per card, e.g. `${setId}:${cardNo}` */
  key: string;
  front: string;
  back: string;
  concept?: string;
  pages?: number[];
  /** shown above the card, e.g. the document title */
  label?: ReactNode;
  onJump?: (page: number) => void;
}

export interface SessionStats {
  reviewed: number;
  again: number;
  hard: number;
  good: number;
  easy: number;
}

const GRADE_UI: { grade: ReviewGrade; label: string; hint: string; cls: string }[] = [
  { grade: "again", label: "Again", hint: "I forgot", cls: "bg-coral/12 text-[#a8432c] hover:bg-coral/20" },
  { grade: "hard", label: "Hard", hint: "Barely", cls: "bg-amber/20 text-[#8a5322] hover:bg-amber/30" },
  { grade: "good", label: "Good", hint: "Got it", cls: "bg-mint/45 text-ink hover:bg-mint/65" },
  { grade: "easy", label: "Easy", hint: "Too easy", cls: "bg-sky/35 text-ink hover:bg-sky/50" },
];
const GRADE_LABEL: Record<ReviewGrade, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.closest("dialog[open]") !== null);

/** The flip card itself: tap, Enter or Space to turn it over. */
export function FlashcardCard({
  front,
  back,
  concept,
  pages,
  onJump,
  label,
  flipped,
  onFlip,
}: Omit<ReviewItem, "key"> & { flipped: boolean; onFlip: () => void }) {
  return (
    <div className="[perspective:1400px]">
      <div
        role="button"
        tabIndex={0}
        aria-label={flipped ? "Answer shown. Tap to see the question" : "Question. Tap to show the answer"}
        aria-pressed={flipped}
        onClick={onFlip}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault();
            onFlip();
          }
        }}
        className={cn(
          "relative grid cursor-pointer select-none rounded-2xl transition-transform duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] transform-3d motion-reduce:transition-none",
          flipped && "rotate-y-180",
        )}
      >
        <Face hidden={flipped} className="bg-paper">
          <FaceTop label={label} side="Question" />
          <div className="flex flex-1 items-center justify-center py-4 text-center font-display text-[18px] font-bold leading-snug sm:text-[19px]">
            <CardText text={front} />
          </div>
          <p className="flex items-center justify-center gap-1.5 text-[12px] text-muted">
            <RotateCw className="size-3.5" aria-hidden /> Tap to show the answer
          </p>
        </Face>
        <Face hidden={!flipped} className="rotate-y-180 bg-cream">
          <FaceTop label={label} side="Answer" />
          <div className="flex flex-1 items-center justify-center py-4 text-center text-[16px] leading-relaxed">
            <CardText text={back} />
          </div>
          {(concept || pages?.length) && (
            <div className="flex flex-wrap items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
              {concept && concept !== "General" && <Badge tone="sage">{concept}</Badge>}
              <Pages pages={pages} onJump={onJump} />
            </div>
          )}
        </Face>
      </div>
    </div>
  );
}

function Face({ hidden, className, children }: { hidden: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      aria-hidden={hidden}
      inert={hidden}
      className={cn(
        "flex min-h-[14rem] flex-col rounded-2xl border border-line p-4 shadow-[var(--shadow-soft)] backface-hidden [grid-area:1/1] sm:min-h-[15rem] sm:p-5",
        className,
      )}
    >
      {children}
    </div>
  );
}

function FaceTop({ label, side }: { label?: ReactNode; side: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-muted">
      <span>{side}</span>
      {label && <span className="min-w-0 truncate text-right normal-case tracking-normal">{label}</span>}
    </div>
  );
}

/** Again / Hard / Good / Easy. Keys 1-4 work too. */
export function GradeBar({ onGrade, disabled }: { onGrade: (g: ReviewGrade) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="How well did you know it?">
      {GRADE_UI.map((g, i) => (
        <button
          key={g.grade}
          type="button"
          disabled={disabled}
          onClick={() => onGrade(g.grade)}
          className={cn("flex flex-col items-center rounded-xl px-1 py-2 transition active:scale-[0.97] disabled:opacity-50", g.cls)}
          aria-keyshortcuts={String(i + 1)}
        >
          <span className="text-[14px] font-bold">{g.label}</span>
          <span className="text-[11px] opacity-75">
            {g.hint}
            <span className="hidden sm:inline"> · {i + 1}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Space/Enter flips, 1-4 grades once the answer shows. Ignored while typing elsewhere on the page. */
export function useStudyKeys(opts: { enabled: boolean; flipped: boolean; onFlip: () => void; onGrade: (g: ReviewGrade) => void }) {
  const ref = useRef(opts);
  useEffect(() => {
    ref.current = opts;
  });
  useEffect(() => {
    if (!opts.enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const o = ref.current;
      // Buttons and links keep their own Space/Enter behaviour.
      const onControl = e.target instanceof HTMLElement && e.target.closest("button, a, [role=button], summary") !== null;
      if ((e.key === " " || e.key === "Enter") && !onControl) {
        e.preventDefault();
        o.onFlip();
        return;
      }
      const n = Number(e.key);
      if (o.flipped && n >= 1 && n <= 4) {
        e.preventDefault();
        o.onGrade(GRADE_UI[n - 1].grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [opts.enabled]);
}

const MAX_REPEATS = 3;

/**
 * A whole review sitting: shows cards in the given order, saves each rating with `onGrade`,
 * and brings a card back at the end when its next review falls inside this sitting.
 */
export function ReviewSession({
  items,
  onGrade,
  renderDone,
}: {
  items: ReviewItem[];
  onGrade: (item: ReviewItem, grade: ReviewGrade) => Promise<GradeOutcome>;
  renderDone: (stats: SessionStats) => ReactNode;
}) {
  const [queue, setQueue] = useState<ReviewItem[]>(items);
  const [flipped, setFlipped] = useState(false);
  const [stats, setStats] = useState<SessionStats>({ reviewed: 0, again: 0, hard: 0, good: 0, easy: 0 });
  const [pending, setPending] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const repeats = useRef(new Map<string, number>());
  const current = queue[0];
  // Ratings kept on this device while offline are sent once the connection is back.
  useOutboxSync();

  const grade = useCallback(
    (g: ReviewGrade) => {
      if (!current || !flipped) return;
      setQueue((q) => q.slice(1));
      setFlipped(false);
      setStats((s) => ({ ...s, reviewed: s.reviewed + 1, [g]: s[g] + 1 }));
      setPending((n) => n + 1);
      onGrade(current, g)
        .then((out) => {
          if (!("due" in out)) {
            setFeedback({ text: `${GRADE_LABEL[g]}: saved on this device. It will be sent when you're back online.` });
            return;
          }
          const { due } = out;
          setFeedback({ text: `${GRADE_LABEL[g]}: you'll see it again ${formatWhen(due)}.` });
          const seen = repeats.current.get(current.key) ?? 0;
          if (comesBackThisSession(due) && seen < MAX_REPEATS) {
            repeats.current.set(current.key, seen + 1);
            setQueue((q) => [...q, current]);
          }
        })
        .catch(() => {
          setFeedback({ text: "That rating didn't save. The card is back at the end so you can try again.", error: true });
          setQueue((q) => [...q, current]);
        })
        .finally(() => setPending((n) => n - 1));
    },
    [current, flipped, onGrade],
  );
  const flip = useCallback(() => current && setFlipped((f) => !f), [current]);
  useStudyKeys({ enabled: Boolean(current), flipped, onFlip: flip, onGrade: grade });

  if (!current) {
    if (pending > 0)
      return (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted" role="status">
          <Spinner /> Saving your last rating…
        </div>
      );
    return <>{renderDone(stats)}</>;
  }

  const total = stats.reviewed + queue.length;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-[12px] font-semibold text-muted">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sage" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={stats.reviewed} aria-label="Cards reviewed">
          <div className="h-full rounded-full bg-moss transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${total ? (stats.reviewed / total) * 100 : 0}%` }} />
        </div>
        <span className="tabular-nums">{queue.length} left</span>
      </div>

      <FlashcardCard
        key={`${current.key}#${stats.reviewed}`}
        front={current.front}
        back={current.back}
        concept={current.concept}
        pages={current.pages}
        label={current.label}
        onJump={current.onJump}
        flipped={flipped}
        onFlip={flip}
      />

      <div className="min-h-[3.6rem]">
        {flipped ? (
          <GradeBar onGrade={grade} />
        ) : (
          <button
            type="button"
            onClick={flip}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink text-[15px] font-semibold text-paper transition hover:bg-ink-3 active:scale-[0.99]"
          >
            Show answer <span className="hidden text-[12px] font-normal text-paper/60 sm:inline">Space</span>
          </button>
        )}
      </div>

      <p role="status" className={cn("min-h-[1.25rem] text-center text-[12.5px]", feedback?.error ? "text-coral" : "text-muted")}>
        {feedback?.text ?? ""}
      </p>
    </div>
  );
}

/** Small summary shown when a sitting ends. */
export function SessionDone({ stats, title = "Session complete", children }: { stats: SessionStats; title?: string; children?: ReactNode }) {
  return (
    <div className="animate-rise rounded-2xl border border-line bg-cream/70 px-5 py-7 text-center">
      <div className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-lime font-display text-[18px] font-extrabold text-ink" aria-hidden>
        ✓
      </div>
      <h3 className="text-[17px] font-bold">{title}</h3>
      <p className="mt-1 text-sm text-muted">
        You reviewed {stats.reviewed} {stats.reviewed === 1 ? "card" : "cards"}.
      </p>
      {stats.reviewed > 0 && (
        <dl className="mx-auto mt-4 grid max-w-xs grid-cols-4 gap-1.5 text-center">
          {GRADE_UI.map((g) => (
            <div key={g.grade} className={cn("rounded-xl px-1 py-2", g.cls)}>
              <dt className="text-[11px] font-semibold">{g.label}</dt>
              <dd className="font-display text-[17px] font-extrabold tabular-nums">{stats[g.grade]}</dd>
            </div>
          ))}
        </dl>
      )}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
