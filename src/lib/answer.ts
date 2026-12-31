// The core steps of a cited tutor answer, shared by the student chat and the cited-answer test set (src/lib/evals):
// find the passages, build the prompt, stream the model, split off the follow-ups and drop citations that point at
// no real source. The chat route keeps everything around it (access checks, saving messages, NDJSON streaming).
import type { Membership } from "./auth";
import type { SpaceAccess } from "./access";
import { streamChat, pickModel, type ChatMessage, type ProviderConfig } from "./ai/provider";
import { searchPassages, openingPassages, type Passage } from "./retrieval";
import { offlineAnswer, sourcesBlock, splitFollowups, toSources, tutorSystemPrompt, validateCitations, withoutIntro, type SourceRef } from "./tutor";
import { memoryForTurn, safely } from "./memory";

export interface AnswerSpace {
  id: string;
  institutionId: string | null;
  kind: "class" | "personal";
  name: string;
  settings: Record<string, unknown>;
}

export interface AnswerInput {
  user: { id: string; name: string; memberships: Pick<Membership, "institutionId" | "institutionKind">[] };
  space: AnswerSpace;
  access: SpaceAccess;
  provider: ProviderConfig | null;
  question: string;
  /** Text the student selected in the viewer. */
  selection?: string | null;
  /** Earlier turns of the chat, oldest first (the chat sends its last 8). */
  history?: { role: "user" | "assistant"; content: string }[];
  /** Documents to search first; undefined = every document in the space. */
  documentIds?: string[];
  /** Documents searched when the first search finds too little (what the student may see); undefined = all. */
  wider?: string[];
  model?: string | null;
  /** Bring in what the tutor remembers about the student (the chat does; the test set doesn't). Default true. */
  recall?: boolean;
  /** Purpose recorded with the AI usage. Default "chat". */
  purpose?: string;
  /** A test is in progress in this class: the tutor gives hints only (see tutorSystemPrompt). */
  hintsOnly?: boolean;
}

/** Everything worked out before the model is called. */
export interface PreparedAnswer {
  input: AnswerInput;
  passages: Passage[];
  sources: SourceRef[];
  memory: Awaited<ReturnType<typeof memoryForTurn>> | undefined;
  allowOutside: boolean;
  startedAt: number;
  msToSources: number;
}

export interface AnswerResult {
  /** The model's text as it arrived, before follow-ups and citation clean-up. */
  raw: string;
  /** The answer as shown to the student: follow-ups split off, citations to unknown sources removed. */
  answer: string;
  /** All sources given to the model. */
  sources: SourceRef[];
  /** Sources the cleaned answer cites. */
  used: SourceRef[];
  followups: string[];
  model: string | null;
  offline: boolean;
  timings: { msToSources: number; msToFirstToken: number | null; totalMs: number };
}

/** True when the course keeps the tutor to its material (personal libraries always allow general knowledge). */
export function allowsOutsideKnowledge(space: Pick<AnswerSpace, "kind" | "settings">): boolean {
  return Boolean((space.settings as { allowOutsideKnowledge?: boolean } | undefined)?.allowOutsideKnowledge) || space.kind === "personal";
}

/**
 * Finds the passages and recalls the student's memory. The chat runs this before it opens its stream, as it always
 * has (a search error is an HTTP error); the prompt is built and the model picked in streamAnswer, inside the stream.
 */
export async function prepareAnswer(input: AnswerInput): Promise<PreparedAnswer> {
  const startedAt = Date.now();
  const { space, provider, history = [] } = input;
  const docIds = input.documentIds;
  // Search with the question plus the last question for follow-ups like "why?".
  const lastUser = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
  const searchText = `${input.question} ${input.question.split(/\s+/).length < 6 ? lastUser : ""} ${input.selection ?? ""}`;
  let passages = await searchPassages({ spaceId: space.id, query: searchText, documentIds: docIds, limit: 8, provider, institutionId: space.institutionId });
  if (passages.length < 2 && docIds) {
    const more = await searchPassages({ spaceId: space.id, query: searchText, documentIds: input.wider, limit: 6, provider, institutionId: space.institutionId });
    const seen = new Set(passages.map((p) => Number(p.id)));
    passages = [...passages, ...more.filter((p) => !seen.has(Number(p.id)))].slice(0, 8);
  }
  if (!passages.length) passages = await openingPassages(space.id, docIds ?? null, 4);
  const sources = toSources(passages);
  const msToSources = Date.now() - startedAt;
  // What the tutor remembers about this student that touches this question (often nothing; then it costs nothing).
  const memory =
    provider && input.recall !== false
      ? await safely("chat recall", () => memoryForTurn(input.user.id, space.id, `${input.question} ${input.selection ?? ""}`))
      : undefined;
  return { input, passages, sources, memory, allowOutside: allowsOutsideKnowledge(space), startedAt, msToSources };
}

/** The messages for the model: the tutor's instructions (with the student's memory), the chat so far, then the sources and the question. */
export function answerMessages(prepared: PreparedAnswer): ChatMessage[] {
  const { input, passages, memory, allowOutside } = prepared;
  const { space, history = [] } = input;
  return [
    {
      role: "system",
      content:
        tutorSystemPrompt(input.user, {
          allowOutside,
          spaceName: space.name,
          minor: input.access === "learn" && input.user.memberships.some((m) => m.institutionId === space.institutionId && m.institutionKind === "school"),
          firstTurn: history.length === 0,
          ...(input.hintsOnly ? { hintsOnly: true } : {}),
        }) + (memory?.block ? `\n\n${memory.block}` : ""),
    },
    ...history.map((m) => ({ role: m.role, content: (m.role === "assistant" ? withoutIntro(m.content) : m.content).slice(0, 3000) })),
    {
      role: "user",
      content: `SOURCES:\n${sourcesBlock(passages)}\n\n${input.selection ? `The student selected this text in the document:\n"""${input.selection}"""\n\n` : ""}QUESTION:\n${input.question}`,
    },
  ];
}

/** Streams the answer (onDelta gets each piece as it arrives), then cleans it up. Without a model it quotes the passages. */
export async function streamAnswer(
  prepared: PreparedAnswer,
  hooks: { onWriting?: () => void; onDelta?: (text: string) => void } = {},
): Promise<AnswerResult> {
  const { input, passages, sources } = prepared;
  const { provider, space, user } = input;
  let raw = "";
  let model: string | null = null;
  let firstTokenAt: number | null = null;
  if (provider) {
    model = pickModel(provider, input.model);
    const messages = answerMessages(prepared);
    hooks.onWriting?.();
    for await (const delta of streamChat(provider, { institutionId: space.institutionId, userId: user.id, purpose: input.purpose ?? "chat" }, messages, { model, speed: "fast", deadlineMs: 45_000 })) {
      firstTokenAt ??= Date.now();
      raw += delta;
      hooks.onDelta?.(delta);
    }
  } else {
    raw = offlineAnswer(passages);
    firstTokenAt = Date.now();
    hooks.onDelta?.(raw);
  }
  const { answer, followups } = splitFollowups(raw);
  const { answer: checked, used } = validateCitations(answer, sources);
  const end = Date.now();
  return {
    raw,
    answer: checked,
    sources,
    used,
    followups,
    model,
    offline: !provider,
    timings: { msToSources: prepared.msToSources, msToFirstToken: firstTokenAt === null ? null : firstTokenAt - prepared.startedAt, totalMs: end - prepared.startedAt },
  };
}

/** One question through the whole pipeline: what the cited-answer test set calls. */
export async function answerQuestion(input: AnswerInput, hooks?: Parameters<typeof streamAnswer>[1]): Promise<AnswerResult> {
  return streamAnswer(await prepareAnswer(input), hooks);
}
