"use client";
import { memo, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { keepThousandsTogether } from "@/lib/math-text";

const TABLE_ROW = /^\s*\|.*\|\s*$/;

/**
 * A stored paragraph of text read from a photo or scan, made ready for markdown: tables and $$ blocks get a blank
 * line on each side (short paragraphs were joined to their neighbours with a single line break when the document
 * was split up, which would otherwise run a table into the text after it).
 */
export function readTextMarkdown(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.length) blocks.push(prose.join("\n"));
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) {
      flush();
      continue;
    }
    if (TABLE_ROW.test(t)) {
      flush();
      const rows: string[] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i].trim())) rows.push(lines[i++].trim());
      i--;
      blocks.push(rows.join("\n"));
      continue;
    }
    if (t.startsWith("$$")) {
      flush();
      // "$$x$$" on one line would be drawn inside the line; on its own lines it is drawn as a centred formula.
      if (t.length > 4 && t.endsWith("$$")) {
        blocks.push(`$$\n${t.slice(2, -2).trim()}\n$$`);
        continue;
      }
      const block = [t];
      if (!(t.length > 2 && t.endsWith("$$"))) {
        while (++i < lines.length) {
          block.push(lines[i].trim());
          if (lines[i].trim().endsWith("$$")) break;
        }
      }
      blocks.push(block.join("\n"));
      continue;
    }
    prose.push(t);
  }
  flush();
  return keepThousandsTogether(blocks.join("\n\n"));
}

// A wide table scrolls inside its own box on a phone instead of pushing the page sideways.
const COMPONENTS: Components = {
  table: ({ children, className }) => (
    <div className="overflow-x-auto">
      <table className={className}>{children}</table>
    </div>
  ),
};

/** Text read from a photo or scan, drawn with its tables and formulas (the model writes them as markdown and LaTeX). */
export const ReadText = memo(function ReadText({ text }: { text: string }) {
  const md = useMemo(() => readTextMarkdown(text), [text]);
  return (
    <div className="read-text [&_.katex-display]:my-2 [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-0 [&_p+p]:mt-2 [&_strong]:font-bold [&_table]:my-1 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[0.92em] [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_th]:border [&_th]:border-line [&_th]:bg-sage/60 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={COMPONENTS} skipHtml>
        {md}
      </ReactMarkdown>
    </div>
  );
});
