// Where the test set's course documents live while it runs. Two kinds of place, neither visible to any school:
// - a throwaway institution, course and user that the script makes and deletes again (throwawaySandbox);
// - one hidden, platform-owned institution and course that the team console makes once and reuses (platformSandbox).
// Both are class courses that keep the tutor to its material, exactly as a school's course does by default.
import crypto from "node:crypto";
import { db } from "../db";
import { encryptSecret } from "../crypto";
import { runIngest } from "../ingest";
import type { AnswerSpace } from "../answer";
import type { EvalSet } from "./score";

/** Course texts by the set's document file ("courses/x.md"). */
export type CourseTexts = Record<string, string>;

export interface Sandbox {
  institutionId: string;
  space: AnswerSpace;
}

/** Slug and marker of the hidden institution the console uses. It has no members, no licence and is suspended. */
export const PLATFORM_SANDBOX_SLUG = "algojua-answer-check-internal";
export const SANDBOX_MARKER = "answer-check";

const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 32);

async function makeCourse(institutionId: string, name: string, ownerId: string | null): Promise<AnswerSpace> {
  const [space] = await db()<AnswerSpace[]>`
    insert into spaces (institution_id, kind, name, subject, owner_id, settings, status)
    values (${institutionId}, 'class', ${name}, 'Answer check', ${ownerId}, ${db().json({ allowOutsideKnowledge: false, internal: SANDBOX_MARKER } as never)}, 'archived')
    returning id, institution_id, kind, name, settings`;
  return space;
}

/** Adds one course document as plain text and reads it in now (the same ingest a lecturer's upload gets). */
async function addDocument(spaceId: string, set: EvalSet, text: string, uploadedBy: string | null): Promise<string> {
  const sql = db();
  const bytes = Buffer.from(text, "utf8");
  const [doc] = await sql<{ id: string }[]>`
    insert into documents (space_id, title, kind, purpose, uploaded_by, byte_size, visibility, published_at, published_by)
    values (${spaceId}, ${set.document.title}, 'text', 'material', ${uploadedBy}, ${bytes.length}, 'published', now(), ${uploadedBy})
    returning id`;
  await sql`insert into document_files (document_id, mime, bytes) values (${doc.id}, 'text/plain', ${bytes})`;
  try {
    await runIngest(doc.id);
  } catch (err) {
    await sql`update documents set status = 'failed', error = ${err instanceof Error ? err.message.slice(0, 300) : "failed"} where id = ${doc.id}`;
    throw err;
  }
  return doc.id;
}

function textFor(set: EvalSet, texts: CourseTexts): string {
  const text = texts[set.document.file];
  if (!text) throw new Error(`The course text ${set.document.file} for the test set "${set.name}" is missing.`);
  return text;
}

/** An OpenAI-compatible model given to the script instead of the server's own (stored like a school's own key). */
export interface GivenProvider {
  baseUrl: string;
  apiKey: string;
  model: string;
  embeddingModel: string | null;
}

/**
 * A fresh institution, course and user for one script run, with the documents read in. cleanup() deletes them all
 * (documents, chunks, AI usage and the provider row go with the institution).
 */
export async function throwawaySandbox(
  sets: EvalSet[],
  texts: CourseTexts,
  provider?: GivenProvider,
): Promise<Sandbox & { userId: string; cleanup: () => Promise<void> }> {
  const sql = db();
  const tag = crypto.randomBytes(4).toString("hex");
  const [inst] = await sql<{ id: string }[]>`
    insert into institutions (name, kind, slug, status, settings)
    values (${`Answer check ${tag}`}, 'organisation', ${`answer-check-${tag}`}, 'active', ${sql.json({ internal: SANDBOX_MARKER } as never)})
    returning id`;
  const [user] = await sql<{ id: string }[]>`
    insert into users (email, name, email_verified) values (${`answer-check-${tag}@eval.invalid`}, 'Student', false) returning id`;
  const cleanup = async () => {
    await sql`delete from institutions where id = ${inst.id}`;
    await sql`delete from users where id = ${user.id}`;
  };
  try {
    if (provider) {
      await sql`
        insert into ai_providers (institution_id, name, base_url, api_key_enc, models, default_model, embedding_model)
        values (${inst.id}, 'Answer check model', ${provider.baseUrl}, ${encryptSecret(provider.apiKey)},
                ${sql.json([{ id: provider.model, label: provider.model }] as never)}, ${provider.model}, ${provider.embeddingModel})`;
    }
    const space = await makeCourse(inst.id, "Answer check course", null);
    for (const set of sets) await addDocument(space.id, set, textFor(set, texts), null);
    return { institutionId: inst.id, space, userId: user.id, cleanup };
  } catch (err) {
    await cleanup().catch(() => {});
    throw err;
  }
}

/**
 * The console's hidden course, made on first use and reused. A document is read in again only when its course
 * text has changed since (its hash is kept in the course settings), so a run normally starts at once.
 */
export async function platformSandbox(sets: EvalSet[], texts: CourseTexts, adminId: string): Promise<Sandbox> {
  const sql = db();
  const [inst] = await sql<{ id: string }[]>`
    insert into institutions (name, kind, slug, status, settings)
    values ('Algojua answer check (internal)', 'organisation', ${PLATFORM_SANDBOX_SLUG}, 'suspended', ${sql.json({ internal: SANDBOX_MARKER } as never)})
    on conflict (slug) do update set slug = excluded.slug
    returning id`;
  return sql.begin(async (tx) => {
    // One console run at a time sets the course up; the others wait and then find it ready.
    await tx`select pg_advisory_xact_lock(7310948261547116)`;
    let [space] = await tx<(AnswerSpace & { settings: { docs?: Record<string, { id: string; sha: string }> } })[]>`
      select id, institution_id, kind, name, settings from spaces
      where institution_id = ${inst.id} and settings->>'internal' = ${SANDBOX_MARKER} order by created_at limit 1`;
    if (!space) space = (await makeCourse(inst.id, "Answer check course", null)) as typeof space;
    const docs = { ...(space.settings.docs ?? {}) };
    let changed = false;
    for (const set of sets) {
      const text = textFor(set, texts);
      const want = sha(text);
      const have = docs[set.name];
      if (have?.sha === want) {
        const [ok] = await tx`select 1 from documents where id = ${have.id} and space_id = ${space.id} and status = 'ready'`;
        if (ok) continue;
      }
      if (have) await tx`delete from documents where id = ${have.id} and space_id = ${space.id}`;
      docs[set.name] = { id: await addDocument(space.id, set, text, adminId), sha: want };
      changed = true;
    }
    if (changed) {
      const settings = { ...space.settings, docs };
      await tx`update spaces set settings = ${tx.json(settings as never)} where id = ${space.id}`;
      space = { ...space, settings };
    }
    return { institutionId: inst.id, space };
  });
}
