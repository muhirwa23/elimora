"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { CalendarCheck, ExternalLink, Layers } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { Button, EmptyState, ErrorNote, Spinner } from "@/components/ui";
import { ReviewSession, SessionDone, type GradeOutcome, type ReviewItem } from "@/components/study/FlashcardCard";
import { sendOrQueue } from "@/lib/client/offline";
import { formatWhen, type ReviewGrade } from "@/components/study/flashcardQueue";

interface ReviewRow {
  setId: string;
  cardNo: number;
  dueAt?: string;
  card: { front: string; back: string; concept?: string; pages?: number[] } | null;
  spaceId: string;
  documentTitle: string;
  documentId: string;
}
interface ReviewData {
  due: ReviewRow[];
  fresh: ReviewRow[];
  /** optional: when the next card falls due (not sent by the API yet) */
  nextDueAt?: string | null;
}

export default function ReviewPage() {
  const { data, error, isLoading, mutate } = useApi<ReviewData>("/api/review");
  const router = useRouter();
  const [sessionId, setSessionId] = useState<number | null>(null);

  const rows = useMemo(() => {
    const seen = new Set<string>();
    return [...(data?.due ?? []), ...(data?.fresh ?? [])].filter((r) => {
      const k = `${r.setId}:${r.cardNo}`;
      if (!r.card?.front || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [data]);
  const dueCount = rows.filter((r) => r.dueAt).length;
  const freshCount = rows.length - dueCount;

  const items: ReviewItem[] = useMemo(
    () =>
      rows.map((r) => ({
        key: `${r.setId}:${r.cardNo}`,
        front: r.card!.front,
        back: r.card!.back,
        concept: r.card!.concept,
        pages: r.card!.pages,
        label: (
          <Link
            href={`/app/docs/${r.documentId}`}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex max-w-full items-center gap-1 text-moss hover:underline"
            title={`Open ${r.documentTitle}`}
          >
            <span className="truncate">{r.documentTitle}</span>
            <ExternalLink className="size-3 shrink-0" aria-hidden />
          </Link>
        ),
        onJump: (p: number) => router.push(`/app/docs/${r.documentId}?page=${p}`),
      })),
    [rows, router],
  );

  const onGrade = useCallback(async (item: ReviewItem, grade: ReviewGrade): Promise<GradeOutcome> => {
    const [setId, cardNo] = item.key.split(":");
    // Offline, the rating is kept on this device and sent later.
    const out = await sendOrQueue<{ due: string }>(`/api/study-sets/${setId}/review`, { cardNo: Number(cardNo), grade }, { kind: "flashcard" });
    return out.status === "sent" ? { due: String(out.data.due) } : { queued: true };
  }, []);

  const docCount = new Set(rows.map((r) => r.documentId)).size;

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-6 sm:py-10">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-[24px] font-extrabold tracking-[-0.03em]">
          <Layers className="size-6 text-moss" aria-hidden /> Review cards
        </h1>
        <p className="mt-1 text-[14px] text-muted">A few minutes a day keeps what you learned fresh. Cards from all your classes come together here.</p>
      </header>

      {isLoading && !data ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : error && !data ? (
        <div className="space-y-3">
          <ErrorNote>{error instanceof Error ? error.message : "Couldn't load your cards."}</ErrorNote>
          <Button variant="outline" onClick={() => mutate()}>
            Try again
          </Button>
        </div>
      ) : rows.length === 0 && sessionId === null ? (
        <EmptyState icon={<CalendarCheck className="size-5" />} title="All caught up" action={<Link href="/app" className="text-sm font-semibold text-moss hover:underline">Back to my classes</Link>}>
          {data?.nextDueAt ? `Nothing is due right now. Come back ${formatWhen(data.nextDueAt)} for your next cards.` : "Nothing is due right now. Come back tomorrow, or make flashcards from a document to start a new deck."}
        </EmptyState>
      ) : sessionId === null ? (
        <div className="rounded-2xl border border-line bg-cream/60 px-5 py-7 text-center">
          <dl className="mx-auto mb-4 grid max-w-xs grid-cols-2 gap-2">
            <div className="rounded-xl bg-lime/60 px-2 py-2">
              <dt className="text-[11px] font-semibold text-ink-3">Due</dt>
              <dd className="font-display text-[22px] font-extrabold tabular-nums">{dueCount}</dd>
            </div>
            <div className="rounded-xl bg-sky/25 px-2 py-2">
              <dt className="text-[11px] font-semibold text-ink-3">New</dt>
              <dd className="font-display text-[22px] font-extrabold tabular-nums">{freshCount}</dd>
            </div>
          </dl>
          <p className="mb-4 text-[13.5px] text-muted">
            {rows.length} {rows.length === 1 ? "card" : "cards"} from {docCount} {docCount === 1 ? "document" : "documents"}. Due cards come first.
          </p>
          <Button variant="lime" size="lg" onClick={() => setSessionId(Date.now())}>
            Start review
          </Button>
          <p className="mt-4 hidden text-[11.5px] text-muted sm:block">Keys: Space to flip, 1–4 to rate.</p>
        </div>
      ) : (
        <ReviewSession
          key={sessionId}
          items={items}
          onGrade={onGrade}
          renderDone={(stats) => (
            <SessionDone stats={stats} title="Nice work">
              <Button
                variant="primary"
                onClick={async () => {
                  await mutate();
                  setSessionId(null);
                }}
              >
                Check for more cards
              </Button>
              <Link href="/app" className="inline-flex h-10 items-center rounded-xl px-4 text-sm font-semibold text-ink hover:bg-sage">
                Back to my classes
              </Link>
            </SessionDone>
          )}
        />
      )}
    </div>
  );
}
