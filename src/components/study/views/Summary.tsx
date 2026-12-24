"use client";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import type { z } from "zod";
import type { summarySchema } from "@/lib/study/schemas";
import { Button, Pages } from "@/components/ui";
import type { StudyViewProps } from "../types";
import { InlineText, OfflineNote } from "./shared";

type Summary = z.infer<typeof summarySchema>;

function summaryText(c: Summary): string {
  const lines = [(c.overview ?? "").trim()];
  const items = c.takeaways ?? [];
  if (items.length) {
    lines.push("", "Key takeaways");
    items.forEach((t, i) => lines.push(`${i + 1}. ${t.text.trim()}${t.pages?.length ? ` (p. ${[...new Set(t.pages)].join(", ")})` : ""}`));
  }
  return lines.join("\n").trim();
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older phones / non-secure pages: fall back to a hidden textarea.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function SummaryView({ content, onJump }: StudyViewProps<Summary>) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  const takeaways = content.takeaways ?? [];
  const overview = content.overview?.trim() ?? "";

  return (
    <div className="text-ink">
      <OfflineNote show={(content as { offline?: boolean }).offline === true} />
      {overview && (
        <p className="text-[15px] leading-relaxed text-ink-3">
          <InlineText text={overview} />
        </p>
      )}

      {takeaways.length > 0 && (
        <>
          <h3 className="mb-2 mt-5 text-[12px] font-bold uppercase tracking-wider text-muted">Key takeaways</h3>
          <ol className="space-y-2">
            {takeaways.map((t, i) => (
              <li key={i} className="flex gap-3 rounded-xl bg-cream/80 px-3 py-2.5">
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-lime text-[12px] font-bold text-ink" aria-hidden>
                  {i + 1}
                </span>
                <p className="min-w-0 flex-1 text-[14.5px] leading-relaxed">
                  <InlineText text={t.text} />
                  <Pages pages={t.pages} onJump={onJump} />
                </p>
              </li>
            ))}
          </ol>
        </>
      )}

      {!overview && takeaways.length === 0 ? (
        <p className="text-sm text-muted">This summary is empty. Try making it again.</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            icon={copied === "yes" ? <Check className="size-4 text-moss" /> : <Copy className="size-4" />}
            onClick={async () => setCopied((await copyText(summaryText(content))) ? "yes" : "no")}
          >
            {copied === "yes" ? "Copied" : "Copy summary"}
          </Button>
          <span role="status" className="text-[12.5px] text-muted">
            {copied === "no" ? "Couldn't copy here. Select the text instead." : ""}
          </span>
        </div>
      )}
    </div>
  );
}
