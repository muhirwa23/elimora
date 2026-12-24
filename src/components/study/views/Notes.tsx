"use client";
import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { z } from "zod";
import type { notesSchema } from "@/lib/study/schemas";
import { Button, ErrorNote, Pages, cn } from "@/components/ui";
import type { StudyViewProps } from "../types";
import { pagesText, parsePages } from "../flashcardQueue";
import { IconButton, InlineText, OfflineNote, smallInput, useSaveContent } from "./shared";

type Notes = z.infer<typeof notesSchema>;
type DraftSection = { heading: string; points: { text: string; pages: string }[] };

const toDraft = (c: Notes): DraftSection[] =>
  (c.sections ?? []).map((s) => ({ heading: s.heading, points: (s.points ?? []).map((p) => ({ text: p.text, pages: pagesText(p.pages) })) }));

export function NotesView({ set, content, access, onJump, refresh }: StudyViewProps<Notes>) {
  const sections = content.sections ?? [];
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const [draft, setDraft] = useState<DraftSection[] | null>(null);
  const { save, saving, error } = useSaveContent(set.id, refresh);
  const [formError, setFormError] = useState<string | null>(null);

  if (draft) {
    const update = (fn: (d: DraftSection[]) => void) =>
      setDraft((d) => {
        const next = structuredClone(d ?? []);
        fn(next);
        return next;
      });
    const onSave = async () => {
      const cleaned = draft
        .map((s) => ({ heading: s.heading.trim(), points: s.points.filter((p) => p.text.trim()).map((p) => ({ text: p.text.trim(), pages: parsePages(p.pages) })) }))
        .filter((s) => s.heading || s.points.length);
      if (!cleaned.length) return setFormError("Keep at least one section.");
      if (cleaned.some((s) => !s.points.length)) return setFormError("Every section needs at least one point.");
      setFormError(null);
      if (await save({ sections: cleaned.map((s) => ({ ...s, heading: s.heading || "Untitled" })) })) setDraft(null);
    };
    return (
      <div className="space-y-4">
        {draft.map((s, si) => (
          <fieldset key={si} className="rounded-xl border border-line bg-cream/50 p-3">
            <legend className="sr-only">Section {si + 1}</legend>
            <div className="flex items-center gap-2">
              <input
                className={cn(smallInput, "font-semibold")}
                value={s.heading}
                placeholder="Section heading"
                aria-label={`Heading of section ${si + 1}`}
                onChange={(e) => update((d) => void (d[si].heading = e.target.value))}
              />
              <IconButton label={`Remove section ${si + 1}`} onClick={() => update((d) => void d.splice(si, 1))} disabled={draft.length <= 1}>
                <Trash2 className="size-4" />
              </IconButton>
            </div>
            <ul className="mt-2 space-y-2">
              {s.points.map((p, pi) => (
                <li key={pi} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <textarea
                      className={cn(smallInput, "min-h-[3.2rem] resize-y")}
                      rows={2}
                      value={p.text}
                      placeholder="Point (you can use **bold** and $math$)"
                      aria-label={`Point ${pi + 1} of section ${si + 1}`}
                      onChange={(e) => update((d) => void (d[si].points[pi].text = e.target.value))}
                    />
                    <input
                      className={cn(smallInput, "h-8 max-w-[11rem] py-1 text-[12.5px]")}
                      value={p.pages}
                      inputMode="numeric"
                      placeholder="Pages, e.g. 3, 5-6"
                      aria-label={`Pages for point ${pi + 1}`}
                      onChange={(e) => update((d) => void (d[si].points[pi].pages = e.target.value))}
                    />
                  </div>
                  <IconButton label={`Remove point ${pi + 1}`} onClick={() => update((d) => void d[si].points.splice(pi, 1))}>
                    <Trash2 className="size-4" />
                  </IconButton>
                </li>
              ))}
            </ul>
            <Button variant="ghost" size="sm" className="mt-2" icon={<Plus className="size-4" />} onClick={() => update((d) => void d[si].points.push({ text: "", pages: "" }))}>
              Add point
            </Button>
          </fieldset>
        ))}
        <Button variant="outline" size="sm" icon={<Plus className="size-4" />} onClick={() => update((d) => void d.push({ heading: "", points: [{ text: "", pages: "" }] }))}>
          Add section
        </Button>
        <ErrorNote>{formError ?? error}</ErrorNote>
        <div className="sticky bottom-0 flex gap-2 border-t border-line bg-paper/95 py-3 backdrop-blur">
          <Button onClick={onSave} loading={saving}>
            Save notes
          </Button>
          <Button variant="ghost" onClick={() => {
              setDraft(null);
              setFormError(null);
            }} disabled={saving}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  const allOpen = collapsed.size === 0;
  return (
    <div className="text-ink">
      <OfflineNote show={(content as { offline?: boolean }).offline === true} />
      {sections.length === 0 ? (
        <p className="text-sm text-muted">There are no notes yet.</p>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-end gap-1">
            {sections.length > 1 && (
              <Button variant="ghost" size="sm" onClick={() => setCollapsed(allOpen ? new Set(sections.map((_, i) => i)) : new Set())}>
                {allOpen ? "Collapse all" : "Expand all"}
              </Button>
            )}
            {access === "manage" && (
              <Button variant="outline" size="sm" icon={<Pencil className="size-3.5" />} onClick={() => setDraft(toDraft(content))}>
                Edit
              </Button>
            )}
          </div>
          <div className="space-y-2">
            {sections.map((s, si) => {
              const open = !collapsed.has(si);
              const id = `notes-${set.id}-${si}`;
              return (
                <section key={si} className="rounded-xl border border-line bg-paper">
                  <h3 className="text-[15px] font-bold">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={id}
                      onClick={() =>
                        setCollapsed((c) => {
                          const n = new Set(c);
                          if (n.has(si)) n.delete(si);
                          else n.add(si);
                          return n;
                        })
                      }
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left hover:bg-cream"
                    >
                      <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform motion-reduce:transition-none", !open && "-rotate-90")} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <InlineText text={s.heading} />
                      </span>
                      <span className="text-[11px] font-semibold text-muted">{s.points?.length ?? 0}</span>
                    </button>
                  </h3>
                  {open && (
                    <ul id={id} className="space-y-1.5 px-3 pb-3 pl-9">
                      {(s.points ?? []).map((p, pi) => (
                        <li key={pi} className="relative text-[14.5px] leading-relaxed before:absolute before:-left-3.5 before:top-[0.6em] before:size-1.5 before:rounded-full before:bg-moss/60">
                          <InlineText text={p.text} />
                          <Pages pages={p.pages} onJump={onJump} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
