"use client";
import { GalleryHorizontal, List, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { z } from "zod";
import type { flashcardsSchema } from "@/lib/study/schemas";
import { api } from "@/lib/client/api";
import { Badge, Button, ErrorNote, Pages, Segmented, cn } from "@/components/ui";
import type { StudyViewProps } from "../types";
import { ReviewSession, SessionDone, type ReviewItem } from "../FlashcardCard";
import { cardCounts, formatWhen, mergeProgress, pagesText, parsePages, studyQueue, type ReviewGrade } from "../flashcardQueue";
import { IconButton, InlineText, OfflineNote, smallInput, useSaveContent } from "./shared";

type Deck = z.infer<typeof flashcardsSchema>;
type Card = Deck["cards"][number];
type DraftCard = { front: string; back: string; concept: string; pages: string };

export function FlashcardsView({ set, content, access, onJump, refresh, progress }: StudyViewProps<Deck>) {
  const cards = useMemo(() => content.cards ?? [], [content.cards]);
  const [mode, setMode] = useState<"study" | "list">("study");
  const [session, setSession] = useState<{ id: number; order: number[] } | null>(null);
  // Due dates from ratings made here, so counts stay right without re-fetching after every card.
  const [updates, setUpdates] = useState<Map<number, string>>(() => new Map());
  const [draft, setDraft] = useState<DraftCard[] | null>(null);
  const merged = useMemo(() => mergeProgress(progress, updates), [progress, updates]);
  const [now, setNow] = useState(() => Date.now());
  const counts = useMemo(() => cardCounts(cards.length, merged, now), [cards.length, merged, now]);

  const start = (all: boolean) => {
    const t = Date.now();
    setNow(t);
    const order = studyQueue(cards.length, merged, { now: t, all });
    if (order.length) setSession({ id: t, order });
  };

  const onGrade = useCallback(
    async (item: ReviewItem, grade: ReviewGrade) => {
      const cardNo = Number(item.key);
      const out = await api<{ due: string }>(`/api/study-sets/${set.id}/review`, { body: { cardNo, grade } });
      setUpdates((m) => new Map(m).set(cardNo, String(out.due)));
      return { due: String(out.due) };
    },
    [set.id],
  );

  const offline = (content as { offline?: boolean }).offline === true;

  if (draft) return <DeckEditor setId={set.id} draft={draft} setDraft={setDraft} refresh={refresh} />;

  if (cards.length === 0)
    return (
      <div>
        <OfflineNote show={offline} />
        <p className="text-sm text-muted">This deck has no cards yet.</p>
        {access === "manage" && (
          <Button className="mt-3" variant="outline" size="sm" icon={<Plus className="size-4" />} onClick={() => setDraft([{ front: "", back: "", concept: "", pages: "" }])}>
            Add cards
          </Button>
        )}
      </div>
    );

  if (session) {
    const items: ReviewItem[] = session.order.map((n) => ({ key: String(n), ...cards[n], onJump }));
    return (
      <ReviewSession
        key={session.id}
        items={items}
        onGrade={onGrade}
        renderDone={(stats) => (
          <SessionDone stats={stats}>
            <Button
              variant="primary"
              onClick={() => {
                setSession(null);
                setNow(Date.now());
                refresh();
              }}
            >
              Back to deck
            </Button>
          </SessionDone>
        )}
      />
    );
  }

  const ready = counts.due + counts.fresh;
  const nextDue = merged.filter((p) => p.cardNo < cards.length).reduce<string | null>((min, p) => (!min || Date.parse(p.dueAt) < Date.parse(min) ? p.dueAt : min), null);

  return (
    <div className="text-ink">
      <OfflineNote show={offline} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "study", label: <span className="inline-flex items-center gap-1.5"><GalleryHorizontal className="size-3.5" aria-hidden />Study</span> },
            { value: "list", label: <span className="inline-flex items-center gap-1.5"><List className="size-3.5" aria-hidden />All cards</span> },
          ]}
        />
        {access === "manage" && (
          <Button
            variant="outline"
            size="sm"
            icon={<Pencil className="size-3.5" />}
            onClick={() => setDraft(cards.map((c) => ({ front: c.front, back: c.back, concept: c.concept === "General" ? "" : c.concept, pages: pagesText(c.pages) })))}
          >
            Edit
          </Button>
        )}
      </div>

      <dl className="mb-4 grid grid-cols-3 gap-2 text-center">
        <Count label="New" value={counts.fresh} className="bg-sky/25" />
        <Count label="Due" value={counts.due} className="bg-lime/60" />
        <Count label="Learned" value={counts.learned} className="bg-sage" />
      </dl>

      {mode === "study" ? (
        <div className="rounded-2xl border border-line bg-cream/60 px-4 py-6 text-center">
          {ready > 0 ? (
            <>
              <h3 className="text-[16px] font-bold">
                {ready} {ready === 1 ? "card" : "cards"} ready
              </h3>
              <p className="mx-auto mt-1 max-w-xs text-[13.5px] text-muted">
                {counts.due > 0 ? "Cards you're due to review come first, then new ones." : "Flip each card, then say how well you knew it."}
              </p>
              <div className="mt-4 flex flex-col items-center gap-2">
                <Button variant="lime" size="lg" onClick={() => start(false)}>
                  Start studying
                </Button>
                {counts.learned > 0 && (
                  <button type="button" onClick={() => start(true)} className="text-[13px] font-semibold text-moss underline-offset-2 hover:underline">
                    Study all {cards.length} cards
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <h3 className="text-[16px] font-bold">All caught up</h3>
              <p className="mx-auto mt-1 max-w-xs text-[13.5px] text-muted">
                {nextDue ? `Your next card is due ${formatWhen(nextDue, now)}.` : "Nothing is due right now."} Spacing reviews out helps you remember for longer.
              </p>
              <Button className="mt-4" variant="outline" onClick={() => start(true)}>
                Study all {cards.length} cards anyway
              </Button>
            </>
          )}
          <p className="mt-4 hidden text-[11.5px] text-muted sm:block">Keys: Space to flip, 1–4 to rate.</p>
        </div>
      ) : (
        <CardList cards={cards} progress={merged} now={now} onJump={onJump} />
      )}
    </div>
  );
}

function Count({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div className={cn("rounded-xl px-2 py-2", className)}>
      <dt className="text-[11px] font-semibold text-ink-3">{label}</dt>
      <dd className="font-display text-[20px] font-extrabold tabular-nums leading-tight">{value}</dd>
    </div>
  );
}

function CardList({ cards, progress, now, onJump }: { cards: Card[]; progress: { cardNo: number; dueAt: string }[]; now: number; onJump: (p: number) => void }) {
  const byNo = new Map(progress.map((p) => [p.cardNo, p.dueAt]));
  return (
    <ol className="space-y-2">
      {cards.map((c, i) => {
        const due = byNo.get(i);
        const status = !due ? "New" : Date.parse(due) <= now ? "Due now" : `Next ${formatWhen(due, now)}`;
        return (
          <li key={i} className="rounded-xl border border-line bg-paper px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-[14.5px] font-semibold leading-snug">
                <InlineText text={c.front} />
              </p>
              <span className={cn("shrink-0 text-[11px] font-semibold", !due ? "text-[#2f6b8f]" : Date.parse(due) <= now ? "text-moss" : "text-muted")}>{status}</span>
            </div>
            <p className="mt-1 text-[14px] leading-relaxed text-ink-3">
              <InlineText text={c.back} />
            </p>
            {((c.concept && c.concept !== "General") || c.pages?.length > 0) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {c.concept && c.concept !== "General" && <Badge tone="sage">{c.concept}</Badge>}
                <Pages pages={c.pages} onJump={onJump} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function DeckEditor({ setId, draft, setDraft, refresh }: { setId: string; draft: DraftCard[]; setDraft: (d: DraftCard[] | null) => void; refresh: () => void }) {
  const { save, saving, error } = useSaveContent(setId, refresh);
  const [formError, setFormError] = useState<string | null>(null);
  const edit = (i: number, patch: Partial<DraftCard>) => setDraft(draft.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  const onSave = async () => {
    const cleaned = draft
      .filter((c) => c.front.trim() || c.back.trim())
      .map((c) => ({ front: c.front.trim(), back: c.back.trim(), concept: c.concept.trim() || "General", pages: parsePages(c.pages) }));
    if (!cleaned.length) return setFormError("Keep at least one card.");
    if (cleaned.some((c) => !c.front || !c.back)) return setFormError("Each card needs both a question and an answer.");
    setFormError(null);
    if (await save({ cards: cleaned })) setDraft(null);
  };

  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-muted">Fix wording, add cards or remove ones you don&apos;t want students to see. New cards go at the end.</p>
      <ol className="space-y-2.5">
        {draft.map((c, i) => (
          <li key={i} className="rounded-xl border border-line bg-cream/50 p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] font-bold text-muted">Card {i + 1}</span>
              <IconButton label={`Remove card ${i + 1}`} onClick={() => setDraft(draft.filter((_, j) => j !== i))} disabled={draft.length <= 1}>
                <Trash2 className="size-4" />
              </IconButton>
            </div>
            <div className="space-y-1.5">
              <textarea className={cn(smallInput, "resize-y font-semibold")} rows={2} value={c.front} placeholder="Question" aria-label={`Question for card ${i + 1}`} onChange={(e) => edit(i, { front: e.target.value })} />
              <textarea className={cn(smallInput, "resize-y")} rows={2} value={c.back} placeholder="Answer" aria-label={`Answer for card ${i + 1}`} onChange={(e) => edit(i, { back: e.target.value })} />
              <div className="flex gap-1.5">
                <input className={cn(smallInput, "h-8 py-1 text-[12.5px]")} value={c.concept} placeholder="Topic (optional)" aria-label={`Topic for card ${i + 1}`} onChange={(e) => edit(i, { concept: e.target.value })} />
                <input className={cn(smallInput, "h-8 max-w-[8.5rem] py-1 text-[12.5px]")} value={c.pages} inputMode="numeric" placeholder="Pages" aria-label={`Pages for card ${i + 1}`} onChange={(e) => edit(i, { pages: e.target.value })} />
              </div>
            </div>
          </li>
        ))}
      </ol>
      <Button variant="outline" size="sm" icon={<Plus className="size-4" />} onClick={() => setDraft([...draft, { front: "", back: "", concept: "", pages: "" }])}>
        Add card
      </Button>
      <ErrorNote>{formError ?? error}</ErrorNote>
      <div className="sticky bottom-0 flex gap-2 border-t border-line bg-paper/95 py-3 backdrop-blur">
        <Button onClick={onSave} loading={saving}>
          Save cards
        </Button>
        <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
