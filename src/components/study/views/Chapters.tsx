"use client";
import { ListChecks, Presentation } from "lucide-react";
import type { z } from "zod";
import type { chaptersSchema } from "@/lib/study/schemas";
import { Badge, Button } from "@/components/ui";
import type { StudyViewProps } from "../types";
import { InlineText, OfflineNote } from "./shared";

type Chapters = z.infer<typeof chaptersSchema>;

const range = (a: number, b: number) => (!b || b <= a ? `p. ${a}` : `pp. ${a}–${b}`);

export function ChaptersView({ content, onJump, onOpenTool }: StudyViewProps<Chapters>) {
  const chapters = content.chapters ?? [];
  return (
    <div className="text-ink">
      <OfflineNote show={(content as { offline?: boolean }).offline === true} />
      {chapters.length === 0 ? (
        <p className="text-sm text-muted">No chapters were found in this document.</p>
      ) : (
        <ol className="space-y-2.5">
          {chapters.map((c, i) => (
            <li key={i} className="rounded-xl border border-line bg-paper transition hover:border-ink/20">
              <button
                type="button"
                onClick={() => onJump(c.startPage)}
                className="flex w-full gap-3 rounded-t-xl px-3 pb-2 pt-3 text-left"
                aria-label={`${c.title}, ${range(c.startPage, c.endPage)}. Open in the document`}
              >
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-sage font-display text-[13px] font-extrabold text-moss" aria-hidden>
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-display text-[15px] font-bold leading-snug">
                      <InlineText text={c.title} />
                    </span>
                    <span className="shrink-0 text-[12px] font-semibold text-moss">{range(c.startPage, c.endPage)}</span>
                  </span>
                  {c.summary?.trim() && (
                    <span className="mt-1 block text-[13.5px] leading-relaxed text-ink-3">
                      <InlineText text={c.summary} />
                    </span>
                  )}
                </span>
              </button>
              {(c.concepts?.length > 0 || onOpenTool) && (
                <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3 pl-[3.25rem]">
                  {c.concepts?.slice(0, 6).map((t, ti) => (
                    <Badge key={ti} tone="sage">
                      {t}
                    </Badge>
                  ))}
                  {onOpenTool && (
                    <span className="flex w-full flex-wrap gap-1.5 pt-1">
                      <Button variant="soft" size="sm" icon={<ListChecks className="size-3.5" />} onClick={() => onOpenTool("quiz", { focus: c.title })} aria-label={`Quiz me on ${c.title}`}>
                        Quiz me on this
                      </Button>
                      <Button variant="soft" size="sm" icon={<Presentation className="size-3.5" />} onClick={() => onOpenTool("whiteboard", { focus: c.title })} aria-label={`Whiteboard lesson on ${c.title}`}>
                        Whiteboard lesson
                      </Button>
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
