import crypto from "node:crypto";
import { db } from "@/lib/db";
import { checkSignature, decryptSecret, encryptSecret, signValue } from "@/lib/crypto";
import type { Intervention } from "./types";

/**
 * Server-issued, HMAC-signed tokens for Algojua v4 anti-gaming checks.
 *
 * - variantToken: issued by GET /api/v4/templates/[id]/variant. Carries { userId, templateId, seed, issuedAtMs }
 *   so POST /api/v4/coaching/hint can compute the 45 s think time on the server instead of trusting the client.
 * - interventionToken: issued when the server actually delivers help (a Socratic hint or isomorphic worked
 *   example from POST /api/v4/coaching/hint, or the novice walkthrough from the variant route). POST
 *   /api/v4/attempts verifies it before recording help / solo_outcomes, so clients cannot fabricate help.
 *
 * Tokens are signed (tamper-proof) but readable; they never contain answers.
 */

export const VARIANT_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
export const INTERVENTION_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
/** Tolerance for clock differences between servers issuing and verifying tokens. */
const FUTURE_SKEW_MS = 5_000;

export interface VariantTokenPayload {
  v: 1;
  t: "variant";
  userId: string;
  templateId: string;
  seed: number;
  issuedAtMs: number;
}

export type HelpIntervention = Exclude<Intervention, "none">;

export interface InterventionTokenPayload {
  v: 1;
  t: "intervention";
  userId: string;
  templateId: string;
  /** Seed of the problem the help was given on (for a walkthrough: the seed the walkthrough was built for). */
  seed: number;
  intervention: HelpIntervention;
  issuedAtMs: number;
  /** Random id so a token can be recognised if needed; not secret. */
  nonce: string;
}

function seal(payload: unknown): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${signValue(`v4-token.${body}`)}`;
}

function unseal(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string" || token.length < 3 || token.length > 2000) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  if (!checkSignature(`v4-token.${body}`, token.slice(dot + 1))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function fresh(issuedAtMs: unknown, ttl: number, now: number): issuedAtMs is number {
  return (
    typeof issuedAtMs === "number" &&
    Number.isFinite(issuedAtMs) &&
    issuedAtMs <= now + FUTURE_SKEW_MS &&
    now - issuedAtMs <= ttl
  );
}

const isSeed = (s: unknown): s is number => typeof s === "number" && Number.isInteger(s) && s >= 0;

export function issueVariantToken(input: { userId: string; templateId: string; seed: number; issuedAtMs?: number }): string {
  const payload: VariantTokenPayload = {
    v: 1,
    t: "variant",
    userId: input.userId,
    templateId: input.templateId,
    seed: input.seed,
    issuedAtMs: input.issuedAtMs ?? Date.now(),
  };
  return seal(payload);
}

/** Verify a variant token belongs to this user, template and seed and is not expired. Returns null otherwise. */
export function verifyVariantToken(
  token: unknown,
  expect: { userId: string; templateId: string; seed: number },
  now: number = Date.now(),
): VariantTokenPayload | null {
  const p = unseal(token);
  if (!p || p.v !== 1 || p.t !== "variant") return null;
  if (p.userId !== expect.userId || p.templateId !== expect.templateId || p.seed !== expect.seed) return null;
  if (!isSeed(p.seed) || !fresh(p.issuedAtMs, VARIANT_TOKEN_TTL_MS, now)) return null;
  return p as unknown as VariantTokenPayload;
}

export function issueInterventionToken(input: {
  userId: string;
  templateId: string;
  seed: number;
  intervention: HelpIntervention;
  issuedAtMs?: number;
}): string {
  const payload: InterventionTokenPayload = {
    v: 1,
    t: "intervention",
    userId: input.userId,
    templateId: input.templateId,
    seed: input.seed,
    intervention: input.intervention,
    issuedAtMs: input.issuedAtMs ?? Date.now(),
    nonce: crypto.randomBytes(9).toString("base64url"),
  };
  return seal(payload);
}

/** Verify an intervention token was issued by the server to this user for this template. Returns null otherwise. */
export function verifyInterventionToken(
  token: unknown,
  expect: { userId: string; templateId: string },
  now: number = Date.now(),
): InterventionTokenPayload | null {
  const p = unseal(token);
  if (!p || p.v !== 1 || p.t !== "intervention") return null;
  if (p.userId !== expect.userId || p.templateId !== expect.templateId) return null;
  if (!isSeed(p.seed) || !fresh(p.issuedAtMs, INTERVENTION_TOKEN_TTL_MS, now)) return null;
  if (!["hint", "worked_example", "walkthrough"].includes(String(p.intervention))) return null;
  return p as unknown as InterventionTokenPayload;
}

/**
 * Server-side think time (seconds) for the 45 s "I'm stuck" timer.
 * Start = the variant token's issuedAtMs when a valid token is supplied; otherwise the earliest recorded
 * attempt on this (user, template, seed). With neither, the start cannot be proven and think time is 0.
 * The client-reported thinkSeconds is never used.
 */
export async function serverThinkSeconds(input: {
  userId: string;
  templateId: string;
  seed: number;
  variantToken?: unknown;
  now?: number;
}): Promise<{ seconds: number; source: "variant_token" | "first_attempt" | "unknown" }> {
  const now = input.now ?? Date.now();
  const starts: { at: number; source: "variant_token" | "first_attempt" }[] = [];
  const tok = verifyVariantToken(input.variantToken, input, now);
  if (tok) starts.push({ at: tok.issuedAtMs, source: "variant_token" });
  const [first] = await db()<{ createdAt: Date }[]>`
    select min(created_at) as created_at from attempt_submissions
    where user_id = ${input.userId} and template_id = ${input.templateId} and seed = ${input.seed} and quiz_id is null`;
  if (first?.createdAt) starts.push({ at: new Date(first.createdAt).getTime(), source: "first_attempt" });
  if (!starts.length) return { seconds: 0, source: "unknown" };
  // Use the earliest provable start.
  const earliest = starts.reduce((a, b) => (b.at < a.at ? b : a));
  return { seconds: Math.max(0, (now - earliest.at) / 1000), source: earliest.source };
}

// --------------------------------------------------------------------------- v5.1 prerequisite tune-up token

/** Short-lived: the whole tune-up is a <= 3-minute flow; 2 hours leaves room for pauses. */
export const TUNEUP_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Signed by GET /api/v4/tuneup (or the grade/attempts response that delivers an offer). Binds
 * { userId, targetTemplateId: B, prereqTemplateId: A, offeredAt } so the micro-repair solo on A and the
 * return attempt on B are linked server-side without trusting client-supplied template ids.
 */
export interface TuneupTokenPayload {
  v: 1;
  t: "tuneup";
  userId: string;
  targetTemplateId: string;
  prereqTemplateId: string;
  offeredAt: number;
}

export function issueTuneupToken(input: {
  userId: string;
  targetTemplateId: string;
  prereqTemplateId: string;
  offeredAt?: number;
}): string {
  const payload: TuneupTokenPayload = {
    v: 1,
    t: "tuneup",
    userId: input.userId,
    targetTemplateId: input.targetTemplateId,
    prereqTemplateId: input.prereqTemplateId,
    offeredAt: input.offeredAt ?? Date.now(),
  };
  return seal(payload);
}

/**
 * Verify a tune-up token was issued to this user and is not expired. Optionally require that the
 * template being graded is the prerequisite A (micro-repair solo) or the target B (return attempt).
 */
export function verifyTuneupToken(
  token: unknown,
  expect: { userId: string; prereqTemplateId?: string; targetTemplateId?: string },
  now: number = Date.now(),
): TuneupTokenPayload | null {
  const p = unseal(token);
  if (!p || p.v !== 1 || p.t !== "tuneup") return null;
  if (p.userId !== expect.userId) return null;
  if (typeof p.targetTemplateId !== "string" || typeof p.prereqTemplateId !== "string") return null;
  if (expect.prereqTemplateId !== undefined && p.prereqTemplateId !== expect.prereqTemplateId) return null;
  if (expect.targetTemplateId !== undefined && p.targetTemplateId !== expect.targetTemplateId) return null;
  if (!fresh(p.offeredAt, TUNEUP_TOKEN_TTL_MS, now)) return null;
  return p as unknown as TuneupTokenPayload;
}

// --------------------------------------------------------------------------- v5.1 mixed-set item token

/** Mixed-set items expire after 2 hours. */
export const MIXED_ITEM_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const MIXED_ITEM_TOKEN_PREFIX = "v5m1.";

/**
 * Payload of a mixed-set item token. Encrypted (AES-256-GCM, authenticated), not merely signed, so the
 * client cannot base64-decode it to learn the template, method family or accepted alternatives.
 */
export interface MixedItemTokenPayload {
  v: 1;
  t: "mixed_item";
  userId: string;
  cluster: string;
  templateId: string;
  templateKey: string;
  seed: number;
  methodFamily: string;
  acceptedMethodFamilies: string[];
  /** Whether the method picker was hidden when this item was served. */
  fadeMethodPrompt: boolean;
  issuedAt: number;
}

/** Issue an opaque mixed-set item token: `v5m1.<iv>.<tag>.<ciphertext>`. */
export function issueMixedItemToken(input: {
  userId: string;
  cluster: string;
  templateId: string;
  templateKey: string;
  seed: number;
  methodFamily: string;
  acceptedMethodFamilies: string[];
  fadeMethodPrompt?: boolean;
  issuedAt?: number;
}): string {
  const payload: MixedItemTokenPayload = {
    v: 1,
    t: "mixed_item",
    userId: input.userId,
    cluster: input.cluster,
    templateId: input.templateId,
    templateKey: input.templateKey,
    seed: input.seed,
    methodFamily: input.methodFamily,
    acceptedMethodFamilies: [...input.acceptedMethodFamilies],
    fadeMethodPrompt: input.fadeMethodPrompt ?? false,
    issuedAt: input.issuedAt ?? Date.now(),
  };
  const blob = encryptSecret(JSON.stringify(payload)); // "v1.<iv>.<tag>.<ciphertext>"
  return MIXED_ITEM_TOKEN_PREFIX + blob.slice("v1.".length);
}

/**
 * Decrypt and verify a mixed-set item token: authentic, issued to this user, not expired.
 * Returns null for forged, tampered, other-user or expired tokens.
 */
export function verifyMixedItemToken(
  token: unknown,
  expect: { userId: string },
  now: number = Date.now(),
): MixedItemTokenPayload | null {
  if (typeof token !== "string" || token.length < 8 || token.length > 4000) return null;
  if (!token.startsWith(MIXED_ITEM_TOKEN_PREFIX)) return null;
  let p: Record<string, unknown>;
  try {
    const parsed = JSON.parse(decryptSecret("v1." + token.slice(MIXED_ITEM_TOKEN_PREFIX.length)));
    if (!parsed || typeof parsed !== "object") return null;
    p = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (p.v !== 1 || p.t !== "mixed_item") return null;
  if (typeof p.userId !== "string" || p.userId !== expect.userId) return null;
  if (typeof p.cluster !== "string" || typeof p.templateId !== "string" || typeof p.templateKey !== "string") return null;
  if (typeof p.methodFamily !== "string") return null;
  if (!Array.isArray(p.acceptedMethodFamilies) || !p.acceptedMethodFamilies.every((f) => typeof f === "string")) return null;
  if (!isSeed(p.seed) || !fresh(p.issuedAt, MIXED_ITEM_TOKEN_TTL_MS, now)) return null;
  return {
    v: 1,
    t: "mixed_item",
    userId: p.userId,
    cluster: p.cluster,
    templateId: p.templateId,
    templateKey: p.templateKey,
    seed: p.seed,
    methodFamily: p.methodFamily,
    acceptedMethodFamilies: p.acceptedMethodFamilies as string[],
    fadeMethodPrompt: p.fadeMethodPrompt === true,
    issuedAt: p.issuedAt as number,
  };
}

/** v5.1: server-signed token authorising flow = 'daily_cold' for a specific (user, template, seed). */
export const DAILY_COLD_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export interface DailyColdTokenPayload {
  v: 1;
  t: "daily_cold";
  userId: string;
  templateId: string;
  seed: number;
  issuedAtMs: number;
  nonce: string;
}

export function issueDailyColdToken(input: {
  userId: string;
  templateId: string;
  seed: number;
  issuedAtMs?: number;
}): string {
  const payload: DailyColdTokenPayload = {
    v: 1,
    t: "daily_cold",
    userId: input.userId,
    templateId: input.templateId,
    seed: input.seed,
    issuedAtMs: input.issuedAtMs ?? Date.now(),
    nonce: crypto.randomBytes(9).toString("base64url"),
  };
  return seal(payload);
}

export function verifyDailyColdToken(
  token: unknown,
  expect: { userId: string; templateId: string; seed: number },
  now: number = Date.now(),
): DailyColdTokenPayload | null {
  const p = unseal(token);
  if (!p || p.v !== 1 || p.t !== "daily_cold") return null;
  if (p.userId !== expect.userId || p.templateId !== expect.templateId || p.seed !== expect.seed) return null;
  if (!isSeed(p.seed) || !fresh(p.issuedAtMs, DAILY_COLD_TOKEN_TTL_MS, now)) return null;
  return p as unknown as DailyColdTokenPayload;
}
