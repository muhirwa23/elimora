import { db } from "../db";
import { providerFor, completeJson } from "../ai/provider";
import { documentText } from "../retrieval";
import { schemaFor, type StudyKind } from "./schemas";
import { studySystemPrompt, studyUserPrompt, type StudyOptions } from "./prompts";
import { offlineStudySet, type Para } from "./offline";
import { ensureSetupSchema } from "../schema-0019";

interface SetRow {
  id: string;
  spaceId: string;
  documentId: string | null;
  kind: StudyKind;
  options: StudyOptions;
  createdBy: string;
  title: string;
}

export async function loadParas(documentId: string): Promise<Para[]> {
  return db()<Para[]>`select page_no, heading, text from chunks where document_id = ${documentId} order by page_no, para_no`;
}

/**
 * Makes a study set. With remake, the set keeps its current content (and stays "ready") while the new
 * version is made, and the content is only replaced once the new version is ready; a failed remake
 * leaves the old version as it was.
 */
export async function runStudySet(setId: string, opts: { remake?: boolean } = {}): Promise<void> {
  const sql = db();
  await ensureSetupSchema();
  const [set] = opts.remake
    ? await sql<SetRow[]>`select id, space_id, document_id, kind, options, created_by, title from study_sets where id = ${setId}`
    : await sql<SetRow[]>`
      update study_sets set status = 'running', error = null, updated_at = now() where id = ${setId}
      returning id, space_id, document_id, kind, options, created_by, title`;
  if (!set || !set.documentId) return;
  const [ctx] = await sql<{ institutionId: string | null; kind: string | null; docTitle: string }[]>`
    select s.institution_id, i.kind, d.title as doc_title
    from spaces s left join institutions i on i.id = s.institution_id join documents d on d.id = ${set.documentId}
    where s.id = ${set.spaceId}`;
  const provider = await providerFor(ctx.institutionId);
  let content: unknown;
  let model: string | null = null;
  if (provider) {
    const { text } = await documentText(set.documentId, 70000);
    const schema = schemaFor[set.kind];
    content = await completeJson(
      provider,
      { institutionId: ctx.institutionId, userId: set.createdBy, purpose: `study:${set.kind}` },
      [
        { role: "system", content: studySystemPrompt((ctx.kind ?? "personal") as never, set.options.language) },
        { role: "user", content: studyUserPrompt(set.kind, text, set.options, ctx.docTitle) },
      ],
      schema as never,
      { maxTokens: set.kind === "whiteboard" || set.kind === "quiz" || set.kind === "notes" ? 7000 : 4000, temperature: 0.4 },
    );
    model = provider.defaultModel;
  } else {
    const paras = await loadParas(set.documentId);
    content = { ...(schemaFor[set.kind].parse(offlineStudySet(set.kind, paras, set.options)) as object), offline: true };
  }
  await sql`update study_sets set status = 'ready', content = ${sql.json(content as never)}, model = ${model}, updated_at = now(),
    ready_at = coalesce(ready_at, now()) where id = ${setId}`;
}
