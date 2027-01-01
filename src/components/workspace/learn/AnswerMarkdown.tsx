"use client";
import { memo, useMemo } from "react";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { keepThousandsTogether } from "@/lib/math-text";
import { FileText, PlayCircle } from "lucide-react";
import { citationPlace, clock, linkCitations, plainSnippet, resolveCitation, shortTitle, type Citation } from "../lib";

const chipClass =
  "mx-0.5 inline-flex h-5 translate-y-[-1px] items-center gap-0.5 rounded-md bg-sage px-1.5 align-middle text-[11px] font-bold text-moss no-underline transition hover:bg-lime hover:text-ink";

/** Tutor answer as markdown + maths, with [n] markers drawn as page chips. */
export const AnswerMarkdown = memo(function AnswerMarkdown({
  content,
  citations,
  docId,
  onCite,
}: {
  content: string;
  citations: Citation[];
  docId: string;
  onCite: (c: Citation) => void;
}) {
  const source = useMemo(
    () => linkCitations(keepThousandsTogether(content), (n) => citationPlace(resolveCitation(n, citations))),
    [content, citations],
  );
  const components = useMemo<Components>(
    () => ({
      a({ href, children, ...rest }) {
        if (href?.startsWith("#cite-")) {
          const c = resolveCitation(Number(href.slice(6)), citations);
          if (!c) return null;
          if (c.documentId && c.documentId !== docId) {
            return (
              <Link
                href={`/app/docs/${c.documentId}?page=${c.pageNo}${c.chunkId != null ? `&chunk=${c.chunkId}` : ""}`}
                className={chipClass}
                title={c.time != null ? `Open ${c.documentTitle ?? "the video"} at ${clock(c.time)}` : `Open ${c.documentTitle ?? "the other document"}, page ${c.pageNo}`}
              >
                {c.time != null ? <PlayCircle className="size-3" aria-hidden /> : <FileText className="size-3" aria-hidden />}
                {shortTitle(c.documentTitle ?? "Doc", 14)} {c.time != null ? clock(c.time) : <>p.&nbsp;{c.pageNo}</>}
              </Link>
            );
          }
          return (
            <button
              type="button"
              onClick={() => onCite(c)}
              className={chipClass}
              title={c.time != null ? `Play from ${clock(c.time)}${c.snippet ? `: ${plainSnippet(c.snippet)}` : ""}` : c.snippet ? `Page ${c.pageNo}: ${plainSnippet(c.snippet)}` : `Open page ${c.pageNo}`}
            >
              {c.time != null ? (
                <>
                  <PlayCircle className="size-3" aria-hidden />
                  {clock(c.time)}
                </>
              ) : (
                <>p.&nbsp;{c.pageNo}</>
              )}
            </button>
          );
        }
        return (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-moss underline underline-offset-2" {...rest}>
            {children}
          </a>
        );
      },
    }),
    [citations, docId, onCite],
  );
  return (
    <div className="prose-el break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
});

export default AnswerMarkdown;
