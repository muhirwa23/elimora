import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, route, HttpError } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureAlgojuaIpTemplatesSeeded } from "@/lib/v4/sympy";
import { listVisibleTemplates } from "@/lib/v4/access";
import type { TemplateSummary } from "@/lib/v4/types";

const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 60_000;
const MAX_TOPICS = 60;
/** Largest request body accepted (the 8 MB PDF plus multipart framing). Checked from Content-Length before reading. */
export const MAX_UPLOAD_BODY_BYTES = MAX_PDF_BYTES + 64 * 1024;
/** Largest pasted-text JSON body accepted. */
const MAX_JSON_BODY_BYTES = 1024 * 1024;
/** Maximum PDF pages parsed for topic routing. */
export const MAX_PDF_PAGES = 50;
/** Wall-clock budget for PDF text extraction. */
export const PDF_PARSE_TIMEOUT_MS = 10_000;

const tooLarge = (msg: string) => new HttpError(413, msg, "payload_too_large");

/** Read the raw body with a hard byte cap, so a missing/lying Content-Length cannot exhaust memory. */
async function readBodyCapped(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    throw tooLarge("That upload is too large (max 8 MB).");
  }
  if (!req.body) return new Uint8Array(await req.arrayBuffer()).slice(0, maxBytes + 1);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw tooLarge("That upload is too large (max 8 MB).");
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new HttpError(408, "Reading that PDF took too long. Try a smaller file or paste the text instead.", "pdf_timeout"));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Count pages without extracting text, so oversized PDFs are rejected before the expensive parse. */
async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    return doc.numPages;
  } finally {
    await task.destroy().catch(() => {});
  }
}

/** Extract text from a PDF with page-count and time limits. */
export async function extractPdfTextLimited(bytes: Uint8Array): Promise<string> {
  const started = Date.now();
  let pages: number;
  try {
    pages = await withTimeout(pdfPageCount(bytes), PDF_PARSE_TIMEOUT_MS, () => {});
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw badRequest("That PDF could not be read. Try another file or paste the text instead.");
  }
  if (pages > MAX_PDF_PAGES) {
    throw badRequest(`That PDF has too many pages (max ${MAX_PDF_PAGES}). Upload just the study list or paste the text.`);
  }
  const { parsePdf } = await import("@/lib/ingest/pdf");
  const remaining = Math.max(1, PDF_PARSE_TIMEOUT_MS - (Date.now() - started));
  let doc: Awaited<ReturnType<typeof parsePdf>>;
  try {
    doc = await withTimeout(parsePdf(bytes), remaining, () => {});
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw badRequest("That PDF could not be read. Try another file or paste the text instead.");
  }
  return doc.pages.flatMap((p) => p.paragraphs.map((x) => x.text)).join("\n");
}

export interface RoutableTemplate {
  id: string;
  topic: string;
  title: string;
  methodTags: string[];
  syllabusCode: string;
}

export interface RoutedTopic {
  topic: string;
  mode: "verified_quant_track" | "guided_concept_mode";
  label: string;
  templateId: string | null;
  templateTitle: string | null;
  practiceUrl: string | null;
  graded: boolean;
}

/** Extra deterministic keywords per template key (beyond topic/title/method tags). */
const KEYWORDS: Record<string, string[]> = {
  "IGCSE-0580-E2.5": ["linear equation", "linear equations", "fractional equation"],
  "IGCSE-0580-E2.7": ["simultaneous", "systems of equations", "system of equations"],
  "IGCSE-0580-E3.2": ["gradient", "slope", "y-intercept", "straight line"],
  "IGCSE-0580-E5.3": ["volume", "cylinder", "cone", "mensuration"],
  "IGCSE-0580-E8.3": ["probability", "without replacement"],
  "IB-AA-SL-1.3": ["geometric sequence", "geometric series", "sequences"],
  "IB-AA-SL-2.4": ["quadratic", "discriminant", "vertex", "parabola"],
  "IB-AA-SL-2.9": ["logarithm", "logarithms", "exponential equation", "logs"],
  "IB-AA-SL-5.3": ["derivative", "differentiation", "chain rule"],
  "IB-AA-SL-5.5": ["integral", "integrals", "definite integral", "integration"],
  "NESA-S6-MATH-C1": ["limit", "limits", "indeterminate"],
  "NESA-S6-MATH-C2": ["substitution", "integration by substitution"],
  "NESA-S6-MATH-M1": ["determinant", "determinants", "matrices", "matrix"],
  "NESA-S6-PHY-K1": ["suvat", "kinematics", "equations of motion"],
  "NESA-S6-PHY-M2": ["projectile"],
  "NESA-S6-PHY-E1": ["circuit", "circuits", "resistance", "ohm"],
  "ECON-MIC-1.2": ["equilibrium", "demand and supply", "supply and demand"],
  "ECON-MIC-1.5": ["elasticity"],
  "ECON-MAC-2.1": ["multiplier", "keynesian"],
  "ACC-FIN-1.1": ["break-even", "break even", "breakeven", "contribution margin", "cost-volume-profit", "cvp"],
  "ACC-FIN-2.1": ["compound interest", "future value", "compounding"],
  "ACC-FIN-2.3": ["npv", "net present value"],
  "STAT-INF-1.1": ["z-score", "z score", "standard score", "sample mean"],
  "STAT-INF-2.2": ["bayes", "conditional probability", "posterior"],
  "CS-ALG-1.1": ["modular arithmetic", "modulo", "base conversion", "binary"],
  fin_pv_fv_annuity: ["annuity", "annuities"],
  fin_irr_two_period: ["irr", "internal rate of return"],
  fin_bond_price: ["bond price", "bond pricing", "bond valuation", "coupon bond"],
  fin_current_yield: ["current yield"],
  fin_macaulay_duration: ["duration", "macaulay"],
  fin_holding_period_return: ["holding period return", "holding-period return", "hpr"],
  acc_current_quick_ratios: ["current ratio", "quick ratio", "acid test", "liquidity ratio"],
  acc_inventory_turnover_days: ["inventory turnover", "days in inventory", "stock turnover"],
  fin_wacc: ["wacc", "weighted average cost of capital", "cost of capital"],
  fin_capm_expected_return: ["capm", "capital asset pricing", "beta"],
};

const STOP = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "your", "you", "are", "was", "will", "can",
  "topic", "topics", "chapter", "unit", "week", "lesson", "study", "list", "notes", "review", "exam", "test",
  "introduction", "intro", "basics", "basic", "of", "to", "in", "on", "a", "an", "or", "by",
]);

function norm(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9\-\s]/g, " ").replace(/\s+/g, " ").trim();
}

function tokens(s: string): string[] {
  return norm(s).split(/[\s\-]+/).filter((t) => t.length >= 3 && !STOP.has(t));
}

/** Split pasted text / extracted PDF text into candidate topic lines. */
export function extractTopics(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.slice(0, MAX_TEXT_CHARS).split(/\r?\n|[;•·]|\u2022/)) {
    const line = raw.replace(/^\s*(?:[-*–—]|\d+[.)]|[a-z][.)])\s*/i, "").replace(/\s+/g, " ").trim();
    if (line.length < 3 || line.length > 160) continue;
    const key = norm(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= MAX_TOPICS) break;
  }
  return out;
}

/**
 * Deterministic keyword/topic matching of one learner topic against the verified templates.
 * Returns the best template when a keyword phrase matches or token overlap is strong enough.
 */
export function matchTopic(topic: string, templates: RoutableTemplate[]): { template: RoutableTemplate; score: number } | null {
  const t = norm(topic);
  if (!t) return null;
  const tt = new Set(tokens(topic));
  let best: { template: RoutableTemplate; score: number } | null = null;
  for (const tpl of templates) {
    let score = 0;
    const phrases = [
      ...(KEYWORDS[tpl.id] ?? []),
      ...(KEYWORDS[tpl.syllabusCode] ?? []),
      tpl.title,
      ...tpl.methodTags.map((m) => m.replace(/_/g, " ")),
    ].map(norm);
    for (const p of phrases) {
      if (!p) continue;
      const re = new RegExp(`(^|[^a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`);
      if (re.test(t)) score = Math.max(score, p.includes(" ") ? 1 : 0.8);
    }
    const hay = new Set([...tokens(tpl.topic), ...tokens(tpl.title), ...tpl.methodTags.flatMap((m) => tokens(m.replace(/_/g, " ")))]);
    if (tt.size) {
      const overlap = [...tt].filter((x) => hay.has(x)).length;
      score = Math.max(score, (overlap / tt.size) * 0.75);
      if (overlap >= 2) score = Math.max(score, 0.7);
    }
    if (norm(tpl.topic) === t) score = Math.max(score, 0.6);
    if (score >= 0.6 && (!best || score > best.score)) best = { template: tpl, score };
  }
  return best;
}

/** Route each topic: matched -> Verified Quant Track, unmatched -> Guided Concept Mode (never graded). */
export function routeTopics(topics: string[], templates: RoutableTemplate[]): RoutedTopic[] {
  return topics.map((topic) => {
    const m = matchTopic(topic, templates);
    if (m) {
      return {
        topic,
        mode: "verified_quant_track",
        label: "Verified Quant Track",
        templateId: m.template.id,
        templateTitle: m.template.title,
        practiceUrl: `/app/practice?template=${encodeURIComponent(m.template.id)}`,
        graded: true,
      };
    }
    return {
      topic,
      mode: "guided_concept_mode",
      label: "Guided Concept Mode — study support only, never graded",
      templateId: null,
      templateTitle: null,
      practiceUrl: null,
      graded: false,
    };
  });
}

async function readInput(req: Request): Promise<{ text: string; source: "text" | "pdf" }> {
  const type = req.headers.get("content-type") ?? "";
  // Reject oversized bodies before buffering them.
  const declared = req.headers.get("content-length");
  const isMultipart = type.includes("multipart/form-data");
  const maxBody = isMultipart ? MAX_UPLOAD_BODY_BYTES : MAX_JSON_BODY_BYTES;
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBody) {
    throw tooLarge(isMultipart ? "That upload is too large (max 8 MB)." : "That text is too large.");
  }
  const rawBody = await readBodyCapped(req, maxBody);
  if (isMultipart) {
    let form: FormData;
    try {
      form = await new Response(rawBody as BodyInit, { headers: { "content-type": type } }).formData();
    } catch {
      throw badRequest("Expected a file upload.");
    }
    const file = form.get("file");
    const text = form.get("text");
    if (file instanceof File) {
      if (file.size > MAX_PDF_BYTES) throw badRequest("That file is too large (max 8 MB).");
      const name = file.name.toLowerCase();
      if (name.endsWith(".pdf") || file.type === "application/pdf") {
        const extracted = await extractPdfTextLimited(new Uint8Array(await file.arrayBuffer()));
        if (!extracted.trim()) throw badRequest("No text could be read from that PDF. Scanned images aren't supported; paste the text instead.");
        return { text: extracted, source: "pdf" };
      }
      if (name.endsWith(".txt") || name.endsWith(".md") || file.type.startsWith("text/")) {
        return { text: await file.text(), source: "text" };
      }
      throw badRequest("Upload a PDF or text file, or paste your study list.");
    }
    if (typeof text === "string") return { text, source: "text" };
    throw badRequest("Paste a study list or attach a file.");
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    throw badRequest("Expected JSON or a file upload.");
  }
  const text = (body as { text?: unknown })?.text;
  if (typeof text !== "string" || !text.trim()) throw badRequest("Paste your study list or notes.");
  return { text, source: "text" };
}

/**
 * POST /api/v4/uploads  (JSON { text } or multipart file/text)
 * Solo upload / custom study list routing. Text is extracted locally (no OCR, no model) and each topic is
 * matched deterministically to the verified SymPy templates:
 *  - matched   -> Verified Quant Track (SymPy-graded practice on the existing template)
 *  - unmatched -> Guided Concept Mode: stored privately (personal_upload, owner_user_id) with
 *                 mastery_records.guided_concept_only = true. Never graded, never sets mastery,
 *                 never appears on Readiness Cards, and never generates graded questions.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-uploads:${user.id}`, 30, 60_000);
  const { text, source } = await readInput(req);
  const topics = extractTopics(text);
  if (!topics.length) throw badRequest("No topics found. Put one topic per line.");

  await ensureAlgojuaIpTemplatesSeeded();
  const visible = await listVisibleTemplates(user);
  const verified: RoutableTemplate[] = visible
    .filter((t: TemplateSummary) => t.tier === "algojua_ip" || t.tier === "nesa_public")
    .map((t) => ({ id: t.id, topic: t.topic, title: t.title, methodTags: t.methodTags, syllabusCode: t.syllabusCode }));
  const routed = routeTopics(topics, verified);

  const sql = db();
  const guided: { topic: string; id: string }[] = [];
  for (const r of routed) {
    if (r.mode !== "guided_concept_mode") continue;
    const slug = norm(r.topic).replace(/\s+/g, "-").slice(0, 80) || "topic";
    const hash = createHash("sha1").update(`${user.id}:${slug}`).digest("hex").slice(0, 16);
    const id = `personal-${hash}`;
    await sql`
      insert into problem_templates (id, syllabus_code, subject, topic, title, tier, owner_user_id, template_key, metadata)
      values (${id}, ${`guided:${slug}`}, 'math', ${r.topic}, ${r.topic}, 'personal_upload', ${user.id}, 'guided_concept',
              ${sql.json({ source, guidedConceptOnly: true })})
      on conflict (id) do nothing`;
    await sql`
      insert into mastery_records (user_id, syllabus_code, state, guided_concept_only, last_active_at)
      values (${user.id}, ${`guided:${slug}`}, 'not_started', true, now())
      on conflict (user_id, syllabus_code) do update set guided_concept_only = true`;
    guided.push({ topic: r.topic, id });
  }

  return Response.json(
    {
      source,
      topics: routed,
      matchedCount: routed.filter((r) => r.mode === "verified_quant_track").length,
      guidedCount: guided.length,
      privacy: "Your upload is private to you.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

/** GET /api/v4/uploads -> the caller's private guided-concept topics. */
export const GET = route(async () => {
  const user = await requireUser();
  const rows = await db()<{ id: string; topic: string; createdAt: Date }[]>`
    select id, topic, created_at from problem_templates
    where tier = 'personal_upload' and owner_user_id = ${user.id}
    order by created_at desc limit 200`;
  return Response.json(
    { guidedConcepts: rows.map((r) => ({ ...r, label: "Guided Concept Mode", graded: false })) },
    { headers: { "Cache-Control": "no-store" } },
  );
});
