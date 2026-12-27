import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { documentAccess, spaceAccess, recordActivity, visibleDocumentIds } from "@/lib/access";
import { forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { providerFor, streamChat, pickModel, friendlyAiError, type ChatMessage } from "@/lib/ai/provider";
import { searchPassages, openingPassages } from "@/lib/retrieval";
import {
  chatTitle,
  detectTool,
  offlineAnswer,
  sourcesBlock,
  splitFollowups,
  toSources,
  tutorSystemPrompt,
  withoutIntro,
  validateCitations,
} from "@/lib/tutor";
import { memoryForTurn, recordTurn, safely } from "@/lib/memory";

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
  await rateLimit(`ai-chat:${user.id}`, 30, 10 * 60_000);

  const history = await sql<{ role: "user" | "assistant"; content: string }[]>`
    select role, content from messages where chat_id = ${id} order by created_at desc limit 8`;
  history.reverse();
  await sql`insert into messages (chat_id, role, content) values (${id}, 'user', ${input.content})`;
  if (chat.title === "New chat") await sql`update chats set title = ${chatTitle(input.content)} where id = ${id}`;
  await sql`update chats set updated_at = now() where id = ${id}`;
  await recordActivity(user.id, chat.spaceId);

  const provider = await providerFor(space.institutionId);
  // Learners only ever search material published to them; a document taken down since the chat began drops out.
  const visible = await visibleDocumentIds(user, chat.spaceId, access);
  const wanted = input.scope === "document" && chat.documentId ? [chat.documentId] : undefined;
  const docIds = wanted && visible ? wanted.filter((d) => visible.includes(d)) : (wanted ?? visible);
  // Search with the question plus the last question for follow-ups like "why?".
  const lastUser = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
  const searchText = `${input.content} ${input.content.split(/\s+/).length < 6 ? lastUser : ""} ${input.selection ?? ""}`;
  let passages = await searchPassages({ spaceId: chat.spaceId, query: searchText, documentIds: docIds, limit: 8, provider, institutionId: space.institutionId });
  if (passages.length < 2 && docIds) {
    const more = await searchPassages({ spaceId: chat.spaceId, query: searchText, documentIds: visible, limit: 6, provider, institutionId: space.institutionId });
    const seen = new Set(passages.map((p) => Number(p.id)));
    passages = [...passages, ...more.filter((p) => !seen.has(Number(p.id)))].slice(0, 8);
  }
  if (!passages.length) passages = await openingPassages(chat.spaceId, docIds ?? null, 4);
  const sources = toSources(passages);
  const tool = detectTool(input.content);
  // What the tutor remembers about this student that touches this question (often nothing; then it costs nothing).
  const memory = provider ? await safely("chat recall", () => memoryForTurn(user.id, chat.spaceId, `${input.content} ${input.selection ?? ""}`)) : undefined;

  const encoder = new TextEncoder();
  const send = (ctl: ReadableStreamDefaultController, obj: unknown) => ctl.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));

  const stream = new ReadableStream({
    async start(ctl) {
      let full = "";
      let model: string | null = null;
      try {
        send(ctl, { type: "status", text: "Reading your notes" });
        send(ctl, { type: "sources", sources });
        if (provider) {
          model = pickModel(provider, input.model);
          const messages: ChatMessage[] = [
            {
              role: "system",
              content: tutorSystemPrompt(user, {
                allowOutside: Boolean((space.settings as { allowOutsideKnowledge?: boolean }).allowOutsideKnowledge) || space.kind === "personal",
                spaceName: space.name,
                minor: access === "learn" && user.memberships.some((m) => m.institutionId === space.institutionId && m.institutionKind === "school"),
                firstTurn: history.length === 0,
              }) + (memory?.block ? `\n\n${memory.block}` : ""),
            },
            ...history.map((m) => ({ role: m.role, content: (m.role === "assistant" ? withoutIntro(m.content) : m.content).slice(0, 3000) })),
            {
              role: "user",
              content: `SOURCES:\n${sourcesBlock(passages)}\n\n${input.selection ? `The student selected this text in the document:\n"""${input.selection}"""\n\n` : ""}QUESTION:\n${input.content}`,
            },
          ];
          send(ctl, { type: "status", text: "Writing the answer" });
          for await (const delta of streamChat(provider, { institutionId: space.institutionId, userId: user.id, purpose: "chat" }, messages, { model, speed: "fast", deadlineMs: 45_000 })) {
            full += delta;
            send(ctl, { type: "delta", text: delta });
          }
        } else {
          full = offlineAnswer(passages);
          send(ctl, { type: "delta", text: full });
        }
        const { answer, followups } = splitFollowups(full);
        const { answer: checked, used } = validateCitations(answer, sources);
        const extras = { followups, tool, offline: !provider };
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
