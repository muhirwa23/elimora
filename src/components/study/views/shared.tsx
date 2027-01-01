"use client";
import { Info } from "lucide-react";
import { memo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import { api } from "@/lib/client/api";
import { cn } from "@/components/ui";
import { keepThousandsTogether } from "@/lib/math-text";

/** Shown when a set was made without an AI model. */
export function OfflineNote({ show }: { show?: boolean }) {
  if (!show) return null;
  return (
    <p className="mb-3 flex items-start gap-2 rounded-xl bg-cream px-3 py-2 text-[12.5px] leading-snug text-muted">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      Made from your notes without an AI model. Connect a model in Settings for richer results.
    </p>
  );
}

// Block elements are unwrapped so text always stays inline (lists, headings and code blocks become plain runs).
const BLOCKS = ["h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "table", "thead", "tbody", "tr", "td", "th", "hr", "img", "a"];
const components: Components = { p: ({ children }) => <>{children}</> };
const NEEDS_MARKDOWN = /[$*_`\\~]/;

/** Inline markdown + LaTeX ($x^2$). Plain strings skip the parser entirely to stay fast. */
export const InlineText = memo(function InlineText({ text, className }: { text: string; className?: string }) {
  if (!NEEDS_MARKDOWN.test(text)) return <span className={className}>{text}</span>;
  return (
    <span className={cn("[&_code]:rounded-[5px] [&_code]:bg-sage [&_code]:px-1 [&_code]:text-[0.9em] [&_strong]:font-semibold", className)}>
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]} components={components} disallowedElements={BLOCKS} unwrapDisallowed>
        {keepThousandsTogether(text)}
      </ReactMarkdown>
    </span>
  );
});

/** Lecturer edits: PATCH the set's content, then re-fetch. */
export function useSaveContent(setId: string, refresh: () => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(content: unknown): Promise<boolean> {
    setSaving(true);
    setError(null);
    try {
      await api(`/api/study-sets/${setId}`, { method: "PATCH", body: { content } });
      refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Please try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { save, saving, error, clearError: () => setError(null) };
}

export function IconButton({ label, onClick, children, className, disabled }: { label: string; onClick: () => void; children: React.ReactNode; className?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn("grid size-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-sage hover:text-ink disabled:pointer-events-none disabled:opacity-40", className)}
    >
      {children}
    </button>
  );
}

export const smallInput =
  "w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[14px] text-ink placeholder:text-muted/70 outline-none transition focus:border-moss focus:ring-2 focus:ring-lime/40";
