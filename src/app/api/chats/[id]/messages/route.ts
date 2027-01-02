import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { documentAccess, spaceAccess, recordActivity, visibleDocumentIds } from "@/lib/access";
import { forbidden, HttpError, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { providerFor, friendlyAiError } from "@/lib/ai/provider";
import { prepareAnswer, streamAnswer } from "@/lib/answer";
import { chatTitle, detectTool } from "@/lib/tutor";
import { recordTurn, safely } from "@/lib/memory";
import { assertTutorAllowed } from "@/lib/integrity";
import { checkStudentText, type SafetyResult } from "@/lib/safety/check";
import { matchRules } from "@/lib/safety/rules";
import { activePause } from "@/lib/safety/people";
import { PAUSED_TITLE } from "@/lib/safety/replies";

export const maxDuration = 120;

const body = z.object({
  content: z.string().trim().min(1).max(4000),
  model: z.string().max(120).nullish(),
  selection: z.string().max(3000).nullish(), // text the student selected in the viewer
  scope: z.enum(["document", "space"]).default("document"),
});

export const POST = route(async (req, ctx: RouteContext<"/api/chats/[id]/messages">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  const sql = db();
  const [chat] = await sql<{ id: string; spaceId: string; documentId: string | null; title: string }[]>`
    select id, space_id, document_id, title from chats where id = ${id} and user_id = ${user.id}`;
  if (!chat) throw notFound("Chat not found.");
  // Owning a chat isn't enough: when it is about a document, that document must still be open to the user
  // (published, and not hidden from the student's group), just as reading the chat requires.
  const { space, access } = chat.documentId ? await documentAccess(user, chat.documentId) : await spaceAccess(user, chat.spaceId);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before you can use the AI tutor.");
  const tutor = await assertTutorAllowed(user, chat.spaceId);
  const pause = await activePause(user.id, space.institutionId);
  if (pause) throw new HttpError(423, PAUSED_TITLE(pause.until ? pause.until.toISOString().slice(0, 10) : null), "tutor_paused");
  await rateLimit(`ai-chat:${user.id}`, 30, 10 * 60_000);

  const history = await sql<{ role: "user" | "assistant"; content: string }[]>`
    select role, content from messages where chat_id = ${id} order by created_at desc limit 8`;
  history.reverse();
  const [asked] = await sql<{ id: string }[]>`insert into messages (chat_id, role, content) values (${id}, 'user', ${input.content}) returning id`;
  if (chat.title === "New chat") await sql`update chats set title = ${chatTitle(input.content)} where id = ${id}`;
  await sql`update chats set updated_at = now() where id = ${id}`;
  await recordActivity(user.id, chat.spaceId);

  const provider = await providerFor(space.institutionId);
  // Learners only ever search material published to them; a document taken down since the chat began drops out.
  const visible = await visibleDocumentIds(user, chat.spaceId, access);
  const wanted = input.scope === "document" && chat.documentId ? [chat.documentId] : undefined;
  const docIds = wanted && visible ? wanted.filter((d) => visible.includes(d)) : (wanted ?? visible);
  /** A flagged message gets the fixed reply in place of an AI answer, saved and shown like any tutor message. */
  async function safetyReply(safety: SafetyResult): Promise<Response> {
    if (safety.action !== "reply" || !safety.reply) throw new Error("safetyReply needs a reply");
    const mark = { flagId: safety.flagId, severity: safety.severity };
    if (asked) await sql`update messages set extras = coalesce(extras, '{}'::jsonb) || ${sql.json({ safety: mark } as never)} where id = ${asked.id}`;
    const extras = { followups: [], tool: null, offline: false, safety: { severity: safety.severity } };
    const [msg] = await sql`insert into messages (chat_id, role, content, citations, extras, model)
      values (${id}, 'assistant', ${safety.reply}, '[]'::jsonb, ${sql.json(extras as never)}, null) returning id`;
    const lines = [
      { type: "sources", sources: [] },
      { type: "done", messageId: msg.id, content: safety.reply, citations: [], followups: [], tool: null, offline: false, safety: { severity: safety.severity } },
    ];
    return new Response(lines.map((l) => JSON.stringify(l)).join("\n") + "\n", { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
  }

  // The safety check runs beside the search, so the student waits no longer. Only the student's own words are
  // checked: text they selected from course material is course context. A clear urgent message found by the rules
  // skips the search too, so none of it is sent anywhere.
  const institutionKind = (user.memberships ?? []).find((m) => m.institutionId === space.institutionId)?.institutionKind ?? null;
  const safetyCheck = checkStudentText({
    user,
    institutionId: space.institutionId,
    institutionKind,
    spaceId: chat.spaceId,
    courseName: space.name,
    text: input.content,
    source: "chat",
    sourceId: asked?.id ?? null,
    before: history,
    provider,
  });
  const rulesUrgent = matchRules(input.content).some((r) => r.severity === "urgent");
  if (rulesUrgent) return safetyReply(await safetyCheck);
  const [safety, prepared] = await Promise.all([safetyCheck, prepareAnswer({
    user,
    space,
    access,
    provider,
    question: input.content,
    selection: input.selection,
    history,
    documentIds: docIds,
    wider: visible,
    model: input.model,
    hintsOnly: tutor === "hints",
  })]);
  if (safety.action === "reply") return safetyReply(safety);
  const { sources, memory } = prepared;
  const tool = detectTool(input.content);

  const encoder = new TextEncoder();
  const send = (ctl: ReadableStreamDefaultController, obj: unknown) => ctl.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));

  const stream = new ReadableStream({
    async start(ctl) {
      try {
        send(ctl, { type: "status", text: "Reading your notes" });
        send(ctl, { type: "sources", sources });
        const result = await streamAnswer(prepared, {
          onWriting: () => send(ctl, { type: "status", text: "Writing the answer" }),
          onDelta: (text) => send(ctl, { type: "delta", text }),
        });
        const { used, followups, model } = result;
        // Their own phone, address or ID was hidden from the AI: a gentle reminder after the answer.
        const checked = safety.note ? `${result.answer}\n\n_${safety.note}_` : result.answer;
        if (safety.note) send(ctl, { type: "delta", text: `\n\n_${safety.note}_` });
        const extras = { followups, tool, offline: !provider, ...(safety.unchecked ? { safetyUnchecked: true } : {}) };
        const [msg] = await sql`insert into messages (chat_id, role, content, citations, extras, model)
          values (${id}, 'assistant', ${checked}, ${sql.json(used as never)}, ${sql.json(extras as never)}, ${model}) returning id`;
        if (memory && provider) await safely("chat exposure", () => recordTurn(user.id, chat.spaceId, memory, { type: "chat_message", id: String(msg.id) }));
        send(ctl, { type: "done", messageId: msg.id, content: checked, citations: used, followups, tool, offline: !provider });
      } catch (err) {
        console.error("chat failed", err);
        send(ctl, { type: "error", error: friendlyAiError(err) });
      } finally {
        ctl.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
});
