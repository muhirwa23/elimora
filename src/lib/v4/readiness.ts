import crypto from "node:crypto";
import { db } from "@/lib/db";
import { randomToken, encryptSecret, decryptSecret } from "@/lib/crypto";
import { appBaseUrl } from "@/lib/base-url";
import { badRequest, notFound, HttpError } from "@/lib/http";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant, gradeWithSympy, publicWalkthrough } from "./sympy";
import { MAX_SEED, TRACK_TAGS, type AnswerKind, type PublicWalkthrough } from "./types";

/**
 * Algojua v5 Phase 1 — Free 10-minute AI-off Readiness Check + shareable Readiness Card.
 *
 * - 5 parametric questions from verified Tier-A (algojua_ip) SymPy templates tagged with the chosen track.
 * - Cold run: no hints, no walkthroughs, no worked examples, no AI. Graded deterministically by SymPy.
 * - Optional hinted retry of missed questions (worked-example hint) records hinted_score.
 * - The question set travels to the client as an AES-256-GCM encrypted, authenticated opaque bundle (template keys + seeds only),
 *   so readiness_checks stays lean and nothing about the answers is exposed.
 * - Never touches mastery: a readiness check is self-tested practice evidence only.
 */

export const READINESS_TRACKS = TRACK_TAGS;
export type ReadinessTrack = (typeof READINESS_TRACKS)[number];

export const READINESS_TRACK_NAMES: Record<ReadinessTrack, string> = {
  "nesa-s6": "NESA S6 Math/STEM",
  "igcse-0580": "IGCSE 0580",
  "ib-aa-sl": "IB AA SL",
  "university-stem": "University STEM",
  "quant-finance": "Quantitative Finance Skills",
  "accounting-ratios": "Accounting & Financial Ratios",
};

export const READINESS_QUESTION_COUNT = 5;
export const READINESS_DURATION_SECONDS = 600;
/** Network / clock slack after the 10-minute limit before a cold submission is refused. */
export const READINESS_GRACE_SECONDS = 90;
/** Percentile is shown only when the track has at least this many checks in the last 90 days. */
export const PERCENTILE_MIN_CHECKS = 200;
export const SELF_TESTED_LABEL = "Self-tested, not proctored";

const BUNDLE_TTL_MS = 2 * 60 * 60 * 1000;
const RESULT_TTL_MS = 24 * 60 * 60 * 1000;
const SLUG_RE = /^[A-Za-z0-9_-]{8,40}$/;

export function isReadinessTrack(track: unknown): track is ReadinessTrack {
  return typeof track === "string" && (READINESS_TRACKS as readonly string[]).includes(track);
}

export function isValidShareSlug(slug: unknown): slug is string {
  return typeof slug === "string" && SLUG_RE.test(slug);
}

export function trackName(track: string): string {
  return isReadinessTrack(track) ? READINESS_TRACK_NAMES[track] : track;
}

// ---------- signed tokens ----------

// Bundles and result tokens are encrypted (AES-256-GCM, authenticated), not merely signed, so the client
// cannot base64-decode them to learn the (template key, seed) pairs and probe /api/v4/grade for answers.
const TOKEN_PREFIX = "v4r1.";

function seal(payload: unknown): string {
  return TOKEN_PREFIX + encryptSecret(JSON.stringify(payload));
}

function unseal<T>(token: unknown): T {
  if (typeof token !== "string" || token.length > 4000 || !token.startsWith(TOKEN_PREFIX)) {
    throw badRequest("Invalid readiness token.");
  }
  try {
    return JSON.parse(decryptSecret(token.slice(TOKEN_PREFIX.length))) as T;
  } catch {
    throw badRequest("Invalid readiness token.");
  }
}

/** Stable hash of a bundle token, stored to make each bundle single-use. */
export function readinessBundleHash(bundle: string): string {
  return crypto.createHash("sha256").update(bundle).digest("hex");
}

let bundleUseTableReady: Promise<void> | null = null;
/**
 * Replay protection lives in a small side table created idempotently on first use, so no schema
 * migration is required. bundle_hash is the primary key, so concurrent replays cannot both succeed.
 */
function ensureBundleUseTable(): Promise<void> {
  if (!bundleUseTableReady) {
    bundleUseTableReady = (async () => {
      await db()`
        create table if not exists v4_readiness_bundle_uses (
          bundle_hash text primary key,
          created_at timestamptz not null default now()
        )`;
    })().catch((err) => {
      bundleUseTableReady = null;
      throw err;
    });
  }
  return bundleUseTableReady;
}

interface BundleItem {
  k: string;
  s: number;
}

interface BundlePayload {
  v: 1;
  t: "bundle";
  track: ReadinessTrack;
  items: BundleItem[];
  iat: number;
}

interface ResultPayload {
  v: 1;
  t: "result";
  slug: string;
  track: ReadinessTrack;
  items: BundleItem[];
  cold: boolean[];
  iat: number;
}

function validItems(items: unknown): items is BundleItem[] {
  return (
    Array.isArray(items) &&
    items.length === READINESS_QUESTION_COUNT &&
    items.every(
      (it) =>
        it &&
        typeof it === "object" &&
        typeof (it as BundleItem).k === "string" &&
        (it as BundleItem).k.length > 0 &&
        (it as BundleItem).k.length <= 200 &&
        Number.isInteger((it as BundleItem).s) &&
        (it as BundleItem).s >= 0 &&
        (it as BundleItem).s <= MAX_SEED,
    )
  );
}

// ---------- sampling ----------

/** Deterministic PRNG (mulberry32) so a given run seed always yields the same question set. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(arr: readonly T[], rand: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Verified Tier-A template keys carrying this track in track_tags (never uploads, never proofs). */
export async function tierATemplateKeysForTrack(track: ReadinessTrack): Promise<string[]> {
  await ensureAlgojuaIpTemplatesSeeded();
  const rows = await db()<{ templateKey: string }[]>`
    select template_key
    from problem_templates
    where tier = 'algojua_ip'
      and owner_user_id is null
      and institution_id is null
      and is_proof = false
      and ${track}::text = any(track_tags)
    order by template_key`;
  return rows.map((r) => r.templateKey);
}

/**
 * Pick 5 (template, seed) pairs for a track. Distinct templates are preferred; when a track has fewer
 * than 5 templates, templates repeat with different seeds. Deterministic for a given runSeed.
 */
export function pickItems(keys: readonly string[], runSeed: number): BundleItem[] {
  if (keys.length === 0) throw new HttpError(503, "No verified templates are available for this track yet.", "no_templates");
  const rand = prng(runSeed);
  const sorted = [...keys].sort();
  const items: BundleItem[] = [];
  const usedSeeds = new Map<string, Set<number>>();
  let pool: string[] = [];
  while (items.length < READINESS_QUESTION_COUNT) {
    if (pool.length === 0) pool = shuffled(sorted, rand);
    const k = pool.pop() as string;
    const seeds = usedSeeds.get(k) ?? new Set<number>();
    let s = 1 + Math.floor(rand() * (MAX_SEED - 1));
    while (seeds.has(s)) s = 1 + Math.floor(rand() * (MAX_SEED - 1));
    seeds.add(s);
    usedSeeds.set(k, seeds);
    items.push({ k, s });
  }
  return items;
}

export interface ReadinessQuestion {
  index: number;
  prompt: string;
  promptLatex: string;
  unit: string | null;
  answerKind: AnswerKind;
}

export interface ReadinessStart {
  track: ReadinessTrack;
  trackName: string;
  durationSeconds: number;
  questions: ReadinessQuestion[];
  bundle: string;
  startedAt: string;
}

/** Build a fresh 5-question cold run for a track. Never includes answer keys or worked examples. */
export async function startReadinessCheck(track: ReadinessTrack, runSeed?: number): Promise<ReadinessStart> {
  const keys = await tierATemplateKeysForTrack(track);
  const seed = runSeed ?? crypto.randomBytes(4).readUInt32BE(0);
  const items = pickItems(keys, seed);
  const questions: ReadinessQuestion[] = [];
  for (let i = 0; i < items.length; i++) {
    const v = await generateVariant(items[i].k, items[i].s);
    questions.push({
      index: i,
      prompt: v.prompt,
      promptLatex: v.promptLatex,
      unit: v.answerKind === "percent" ? "%" : v.unit,
      answerKind: v.answerKind,
    });
  }
  const iat = Date.now();
  const payload: BundlePayload = { v: 1, t: "bundle", track, items, iat };
  return {
    track,
    trackName: READINESS_TRACK_NAMES[track],
    durationSeconds: READINESS_DURATION_SECONDS,
    questions,
    bundle: seal(payload),
    startedAt: new Date(iat).toISOString(),
  };
}

// ---------- grading ----------

async function gradeItem(item: BundleItem, answer: string | null | undefined): Promise<boolean> {
  const text = (answer ?? "").trim();
  if (!text) return false;
  const v = await generateVariant(item.k, item.s);
  const g = await gradeWithSympy(text.slice(0, 300), v.canonicalExpr, v.tolerance, v.answerKind);
  return g.isCorrect;
}

export interface RetryQuestion {
  index: number;
  prompt: string;
  promptLatex: string;
  unit: string | null;
  answerKind: AnswerKind;
  /** Worked example of a similar problem (different numbers) plus up to 3 concept lines. */
  hint: PublicWalkthrough;
}

export interface ColdResult {
  shareSlug: string;
  cardPath: string;
  track: ReadinessTrack;
  trackName: string;
  coldScore: number;
  results: { index: number; answered: boolean; isCorrect: boolean }[];
  /** Signed token proving the cold outcome; required for the optional hinted retry. */
  resultToken: string;
  retry: RetryQuestion[];
}

function newShareSlug(): string {
  return randomToken(9).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12) || crypto.randomBytes(9).toString("hex");
}

export async function submitColdRun(input: {
  bundle: unknown;
  answers: unknown;
  userId: string | null;
  now?: number;
}): Promise<ColdResult> {
  const payload = unseal<BundlePayload>(input.bundle);
  if (!payload || payload.v !== 1 || payload.t !== "bundle" || !isReadinessTrack(payload.track) || !validItems(payload.items)) {
    throw badRequest("Invalid readiness token.");
  }
  const now = input.now ?? Date.now();
  const elapsed = now - payload.iat;
  if (elapsed < 0 || elapsed > BUNDLE_TTL_MS) throw badRequest("This readiness check has expired. Start a new one.");
  if (elapsed > (READINESS_DURATION_SECONDS + READINESS_GRACE_SECONDS) * 1000) {
    throw new HttpError(400, "The 10-minute time limit has passed. Start a new readiness check.", "time_expired");
  }
  if (!Array.isArray(input.answers) || input.answers.length !== READINESS_QUESTION_COUNT) {
    throw badRequest(`answers must be a list of ${READINESS_QUESTION_COUNT} answers.`);
  }
  const answers = input.answers.map((a) => {
    if (a === null || a === undefined) return "";
    if (typeof a !== "string") throw badRequest("Each answer must be text.");
    if (a.length > 300) throw badRequest("An answer is too long.");
    return a;
  });

  // Single use: claim this bundle before grading; a second submission of the same bundle is refused.
  await ensureBundleUseTable();
  const claimed = await db()<{ bundleHash: string }[]>`
    insert into v4_readiness_bundle_uses (bundle_hash) values (${readinessBundleHash(input.bundle as string)})
    on conflict (bundle_hash) do nothing
    returning bundle_hash`;
  if (!claimed[0]) throw new HttpError(409, "This readiness check was already submitted. Start a new one.", "bundle_replayed");

  const cold: boolean[] = [];
  for (let i = 0; i < payload.items.length; i++) cold.push(await gradeItem(payload.items[i], answers[i]));
  const coldScore = cold.filter(Boolean).length;

  const sql = db();
  let shareSlug = "";
  for (let attempt = 0; attempt < 5 && !shareSlug; attempt++) {
    const candidate = newShareSlug();
    const rows = await sql<{ shareSlug: string }[]>`
      insert into readiness_checks (user_id, track_tag, cold_score, share_slug)
      values (${input.userId}, ${payload.track}, ${coldScore}, ${candidate})
      on conflict (share_slug) do nothing
      returning share_slug`;
    if (rows[0]) shareSlug = rows[0].shareSlug;
  }
  if (!shareSlug) throw new HttpError(500, "Could not save the readiness check. Please try again.");

  const retry: RetryQuestion[] = [];
  for (let i = 0; i < payload.items.length; i++) {
    if (cold[i]) continue;
    const v = await generateVariant(payload.items[i].k, payload.items[i].s);
    retry.push({
      index: i,
      prompt: v.prompt,
      promptLatex: v.promptLatex,
      unit: v.answerKind === "percent" ? "%" : v.unit,
      answerKind: v.answerKind,
      hint: publicWalkthrough(v.walkthrough),
    });
  }

  const result: ResultPayload = { v: 1, t: "result", slug: shareSlug, track: payload.track, items: payload.items, cold, iat: now };
  return {
    shareSlug,
    cardPath: `/readiness/${shareSlug}`,
    track: payload.track,
    trackName: READINESS_TRACK_NAMES[payload.track],
    coldScore,
    results: cold.map((ok, index) => ({ index, answered: answers[index].trim() !== "", isCorrect: ok })),
    resultToken: seal(result),
    retry,
  };
}

export interface HintedResult {
  shareSlug: string;
  cardPath: string;
  coldScore: number;
  hintedScore: number;
  results: { index: number; isCorrect: boolean }[];
}

/**
 * Optional hinted retry of missed questions. hinted_score = cold correct + retried questions now correct,
 * so it is always >= cold_score. Re-submitting keeps the best hinted score.
 */
export async function submitHintedRetry(input: {
  slug: string;
  resultToken: unknown;
  answers: unknown;
  now?: number;
}): Promise<HintedResult> {
  if (!isValidShareSlug(input.slug)) throw notFound("Readiness card not found.");
  const payload = unseal<ResultPayload>(input.resultToken);
  if (
    !payload ||
    payload.v !== 1 ||
    payload.t !== "result" ||
    payload.slug !== input.slug ||
    !isReadinessTrack(payload.track) ||
    !validItems(payload.items) ||
    !Array.isArray(payload.cold) ||
    payload.cold.length !== READINESS_QUESTION_COUNT
  ) {
    throw badRequest("Invalid readiness token.");
  }
  const now = input.now ?? Date.now();
  if (now - payload.iat > RESULT_TTL_MS) throw badRequest("The hinted retry window for this check has closed.");

  const answers: Record<string, unknown> =
    input.answers && typeof input.answers === "object" && !Array.isArray(input.answers)
      ? (input.answers as Record<string, unknown>)
      : {};

  const sql = db();
  const [row] = await sql<{ coldScore: number; hintedScore: number | null }[]>`
    select cold_score, hinted_score from readiness_checks where share_slug = ${input.slug}`;
  if (!row) throw notFound("Readiness card not found.");

  const outcome: boolean[] = [];
  let hinted = 0;
  for (let i = 0; i < payload.items.length; i++) {
    if (payload.cold[i]) {
      outcome.push(true);
      hinted++;
      continue;
    }
    const raw = answers[String(i)];
    if (raw !== undefined && raw !== null && typeof raw !== "string") throw badRequest("Each answer must be text.");
    const ok = await gradeItem(payload.items[i], typeof raw === "string" ? raw : "");
    outcome.push(ok);
    if (ok) hinted++;
  }
  hinted = Math.max(hinted, row.coldScore, row.hintedScore ?? 0);

  const [updated] = await sql<{ coldScore: number; hintedScore: number }[]>`
    update readiness_checks
    set hinted_score = greatest(coalesce(hinted_score, 0), cold_score, ${hinted})
    where share_slug = ${input.slug}
    returning cold_score, hinted_score`;

  return {
    shareSlug: input.slug,
    cardPath: `/readiness/${input.slug}`,
    coldScore: updated.coldScore,
    hintedScore: updated.hintedScore,
    results: outcome.map((isCorrect, index) => ({ index, isCorrect })),
  };
}

// ---------- card ----------

export interface ReadinessCard {
  shareSlug: string;
  track: string;
  trackName: string;
  coldScore: number;
  hintedScore: number | null;
  createdAt: string;
  label: string;
  /** Null unless the track has >= 200 checks in the last 90 days. */
  percentile: number | null;
  trackChecks90d: number;
  cardUrl: string;
  whatsappUrl: string;
  shareText: string;
}

export function buildShareText(card: { trackName: string; coldScore: number; hintedScore: number | null; cardUrl: string }): string {
  const hinted = card.hintedScore === null ? "" : ` · Hinted ${card.hintedScore}/${READINESS_QUESTION_COUNT}`;
  return `My Algojua Readiness Check (${card.trackName}): Cold ${card.coldScore}/${READINESS_QUESTION_COUNT}${hinted}. ${SELF_TESTED_LABEL}. ${card.cardUrl}`;
}

export async function loadReadinessCard(slug: string, baseUrl = appBaseUrl()): Promise<ReadinessCard | null> {
  if (!isValidShareSlug(slug)) return null;
  const sql = db();
  const [row] = await sql<
    { shareSlug: string; trackTag: string; coldScore: number; hintedScore: number | null; createdAt: Date | string }[]
  >`
    select share_slug, track_tag, cold_score, hinted_score, created_at
    from readiness_checks where share_slug = ${slug}`;
  if (!row) return null;

  const [stats] = await sql<{ n: number; atOrBelow: number }[]>`
    select count(*)::int as n,
           count(*) filter (where cold_score <= ${row.coldScore})::int as at_or_below
    from readiness_checks
    where track_tag = ${row.trackTag}
      and created_at >= now() - interval '90 days'`;
  const n = Number(stats?.n ?? 0);
  const percentile = n >= PERCENTILE_MIN_CHECKS ? Math.round((100 * Number(stats.atOrBelow)) / n) : null;

  const cardUrl = `${baseUrl.replace(/\/$/, "")}/readiness/${row.shareSlug}`;
  const name = trackName(row.trackTag);
  const shareText = buildShareText({ trackName: name, coldScore: row.coldScore, hintedScore: row.hintedScore, cardUrl });
  return {
    shareSlug: row.shareSlug,
    track: row.trackTag,
    trackName: name,
    coldScore: row.coldScore,
    hintedScore: row.hintedScore,
    createdAt: new Date(row.createdAt).toISOString(),
    label: SELF_TESTED_LABEL,
    percentile,
    trackChecks90d: n,
    cardUrl,
    whatsappUrl: `https://wa.me/?text=${encodeURIComponent(shareText)}`,
    shareText,
  };
}
