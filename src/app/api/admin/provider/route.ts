import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { audit } from "@/lib/access";
import { readJson, route } from "@/lib/http";
import { envProvider } from "@/lib/ai/provider";
import { checkProviderBaseUrl } from "@/lib/ai/provider-url";

export const GET = route(async () => {
  const user = await requireUser();
  const inst = requirePermission(user, requireStaffInstitution(user).institutionId, { institution: ["update"] }).institutionId;
  const [row] = await db()<{ apiKeyEnc: string; [k: string]: unknown }[]>`select id, name, base_url, models, default_model, embedding_model, created_at, api_key_enc
    from ai_providers where institution_id = ${inst} order by created_at desc limit 1`;
  // Only the server default's name and model go to the browser, never its key.
  const env = envProvider();
  const serverDefault = env ? { name: env.name, model: env.defaultModel } : null;
  if (!row) return Response.json({ provider: null, serverDefault });
  const { apiKeyEnc, ...rest } = row;
  let keyHint = "saved";
  try {
    keyHint = "••••" + decryptSecret(apiKeyEnc).slice(-4);
  } catch {
    keyHint = "saved (cannot be read: APP_SECRET changed)";
  }
  return Response.json({ provider: { ...rest, keyHint }, serverDefault });
});

const body = z.object({
  name: z.string().trim().min(1).max(60),
  baseUrl: z.string().trim().url().refine((u) => u.startsWith("https://") || process.env.NODE_ENV !== "production", "Use an https address"),
  apiKey: z.string().trim().min(8).max(400).optional(),
  models: z.array(z.object({ id: z.string().trim().min(1).max(120), label: z.string().trim().min(1).max(60) })).min(1).max(12),
  defaultModel: z.string().trim().min(1),
  embeddingModel: z.string().trim().max(120).nullish(),
});

/** Saves the institution's model provider. The key is encrypted at rest and never sent back to the browser. */
export const PUT = route(async (req) => {
  const user = await requireUser();
  const inst = requirePermission(user, requireStaffInstitution(user).institutionId, { institution: ["update"] }).institutionId;
  const input = body.parse(await readJson(req));
  await checkProviderBaseUrl(input.baseUrl);
  if (!input.models.some((m) => m.id === input.defaultModel)) input.models.unshift({ id: input.defaultModel, label: input.defaultModel });
  const sql = db();
  const [existing] = await sql<{ id: string; apiKeyEnc: string }[]>`select id, api_key_enc from ai_providers where institution_id = ${inst} order by created_at desc limit 1`;
  if (!existing && !input.apiKey) return Response.json({ error: "Add the API key." }, { status: 400 });
  const keyEnc = input.apiKey ? encryptSecret(input.apiKey) : existing.apiKeyEnc;
  if (existing) {
    await sql`update ai_providers set name = ${input.name}, base_url = ${input.baseUrl.replace(/\/$/, "")}, api_key_enc = ${keyEnc}, models = ${sql.json(input.models as never)},
      default_model = ${input.defaultModel}, embedding_model = ${input.embeddingModel || null} where id = ${existing.id}`;
  } else {
    await sql`insert into ai_providers (institution_id, name, base_url, api_key_enc, models, default_model, embedding_model)
      values (${inst}, ${input.name}, ${input.baseUrl.replace(/\/$/, "")}, ${keyEnc}, ${sql.json(input.models as never)}, ${input.defaultModel}, ${input.embeddingModel || null})`;
  }
  await audit(user, "ai_provider.save", { baseUrl: input.baseUrl, keyChanged: Boolean(input.apiKey) }, inst);
  return Response.json({ ok: true });
});

export const DELETE = route(async () => {
  const user = await requireUser();
  const inst = requirePermission(user, requireStaffInstitution(user).institutionId, { institution: ["update"] }).institutionId;
  await db()`delete from ai_providers where institution_id = ${inst}`;
  await audit(user, "ai_provider.delete", {}, inst);
  return Response.json({ ok: true });
});
