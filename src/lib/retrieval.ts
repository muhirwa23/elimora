import { embedPace, takeEmbedSlots } from "./ai/embed-pace";
import { db } from "./db";
import { embed, type ProviderConfig } from "./ai/provider";

export interface Passage {
  id: number;
  documentId: string;
  documentTitle: string;
  pageNo: number;
  paraNo: number;
  heading: string | null;
  text: string;
  rects: { x: number; y: number; w: number; h: number }[];
  score: number;
}

const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i in is it its me my of on or our so that the their them then there these this to was what when where which who why will with you your about into than tell explain please give show make".split(" "),
);

export function queryTerms(q: string): string[] {
  return [
    ...new Set(
      q
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((w) => w.length > 1 && !STOP.has(w)),
    ),
  ].slice(0, 24);
}

/** Prefix-matching OR query so "cells" also finds "cell" and the best overlap ranks first. */
function tsQuery(terms: string[]): string {
  return terms.map((t) => `${t.replace(/'/g, "")}:*`).join(" | ");
}

interface SearchOpts {
  spaceId: string;
  query: string;
  documentIds?: string[];
  limit?: number;
  provider?: ProviderConfig | null;
  institutionId?: string | null;
  purposes?: ("material" | "past_paper" | "syllabus")[];
}

export async function searchPassages(opts: SearchOpts): Promise<Passage[]> {
  const limit = opts.limit ?? 8;
  const terms = queryTerms(opts.query);
  // undefined = every document in the space; an empty list = nothing visible (e.g. a learner with no published material).
  const docFilter = opts.documentIds ?? null;
  if (docFilter && docFilter.length === 0) return [];
  const purposes = opts.purposes ?? ["material", "syllabus"];
  const sql = db();

  const lexical = terms.length
    ? await sql<Passage[]>`
      select c.id, c.document_id, d.title as document_title, c.page_no, c.para_no, c.heading, c.text, c.rects,
             ts_rank_cd(c.tsv, to_tsquery('simple', ${tsQuery(terms)}), 32) as score
      from chunks c join documents d on d.id = c.document_id
      where c.space_id = ${opts.spaceId}
        and d.status = 'ready' and d.purpose = any(${purposes})
        and (${docFilter}::uuid[] is null or c.document_id = any(${docFilter}::uuid[]))
        and c.tsv @@ to_tsquery('simple', ${tsQuery(terms)})
      order by score desc
      limit ${limit * 3}`
    : [];

  let semantic: Passage[] = [];
  // A question waits for no one: when the per-minute limit is used up it is answered from word search alone.
  const pace = opts.provider ? embedPace(opts.provider) : null;
  const room = opts.provider?.embeddingModel ? (pace ? (await takeEmbedSlots(pace, 1, pace.perMinute).catch(() => 0)) === 0 : true) : false;
  if (opts.provider?.embeddingModel && room) {
    try {
      const [vec] = (await embed(opts.provider, { institutionId: opts.institutionId ?? null, purpose: "search" }, [opts.query])) ?? [];
      if (vec) {
        semantic = await sql<Passage[]>`
          select c.id, c.document_id, d.title as document_title, c.page_no, c.para_no, c.heading, c.text, c.rects,
                 1 - (c.embedding <=> ${JSON.stringify(vec)}::vector) as score
          from chunks c join documents d on d.id = c.document_id
          where c.space_id = ${opts.spaceId} and c.embedding is not null
            and vector_dims(c.embedding) = ${vec.length}
            and d.status = 'ready' and d.purpose = any(${purposes})
            and (${docFilter}::uuid[] is null or c.document_id = any(${docFilter}::uuid[]))
          order by c.embedding <=> ${JSON.stringify(vec)}::vector
          limit ${limit * 3}`;
      }
    } catch (err) {
      console.error("semantic search failed, using keyword search only", err);
    }
  }

  // Reciprocal rank fusion of keyword and meaning-based results.
  const fused = new Map<number, Passage & { fused: number }>();
  const add = (list: Passage[]) =>
    list.forEach((p, rank) => {
      const prev = fused.get(Number(p.id));
      const s = 1 / (60 + rank);
      if (prev) prev.fused += s;
      else fused.set(Number(p.id), { ...p, id: Number(p.id), fused: s });
    });
  add(lexical);
  add(semantic);
  let results = [...fused.values()].sort((a, b) => b.fused - a.fused);

  // Headings alone make poor evidence; prefer body paragraphs when we have them.
  const bodies = results.filter((r) => r.text.split(/\s+/).length > 8);
  if (bodies.length >= Math.min(3, results.length)) results = [...bodies, ...results.filter((r) => !bodies.includes(r))];
  return results.slice(0, limit).map((r) => ({ ...r, score: r.fused }));
}

/** Fallback when a question shares no words with the notes: the opening passages of the document(s). */
export async function openingPassages(spaceId: string, documentIds: string[] | null, limit = 4): Promise<Passage[]> {
  if (documentIds && documentIds.length === 0) return [];
  return db()<Passage[]>`
    select c.id, c.document_id, d.title as document_title, c.page_no, c.para_no, c.heading, c.text, c.rects, 0 as score
    from chunks c join documents d on d.id = c.document_id
    where c.space_id = ${spaceId} and d.status = 'ready' and d.purpose = 'material'
      and (${documentIds}::uuid[] is null or c.document_id = any(${documentIds}::uuid[]))
      and length(c.text) > 60
    order by d.created_at, c.page_no, c.para_no
    limit ${limit}`;
}

/** Full text of a document laid out with page markers, trimmed to a character budget. */
export async function documentText(documentId: string, budget = 60000): Promise<{ text: string; pages: number; truncated: boolean }> {
  const pages = await db()<{ pageNo: number; text: string }[]>`
    select page_no, text from pages where document_id = ${documentId} order by page_no`;
  const total = pages.reduce((n, p) => n + p.text.length, 0);
  const perPage = total > budget ? Math.max(400, Math.floor(budget / Math.max(1, pages.length))) : Infinity;
  const text = pages.map((p) => `[p.${p.pageNo}]\n${p.text.slice(0, perPage)}`).join("\n\n");
  return { text, pages: pages.length, truncated: total > budget };
}
