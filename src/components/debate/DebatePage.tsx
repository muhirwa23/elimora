"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, FileText } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Badge, Button, ErrorNote, Textarea } from "@/components/ui";
import { CRITERIA, LEVEL_LABEL, MIN_CLAIM_WORDS, REASONING_ERRORS, roundsDone, wordCount, WORD_LIMIT } from "@/lib/debate/text";
import { KIND_LABEL, SIDE_LABEL, type DebateSession, type SessionResponse } from "./types";

const LEVEL_TONE = { starting: "amber", developing: "sage", strong: "mint" } as const;

/** One debate: the thread of turns, the box for the student's next turn, then the feedback. */
export function DebatePage({ initial }: { initial: SessionResponse }) {
  const router = useRouter();
  const [session, setSession] = useState<DebateSession>(initial.session);
  const [text, setText] = useState("");
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [safety, setSafety] = useState<string | null>(null);
  const done = roundsDone(session.turns);
  const hasClosing = session.turns.some((t) => t.by === "student" && t.kind === "closing");
  const open = session.status === "open";
  const writingClosing = open && (closing || done >= session.rounds || hasClosing);
  const kind = writingClosing ? "closing" : done === 0 ? "opening" : "rebuttal";
  const limit = WORD_LIMIT[kind];
  const words = wordCount(text);

  const send = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setSafety(null);
    try {
      const path = writingClosing ? `/api/debate/${session.id}/finish` : `/api/debate/${session.id}/turn`;
      const r = await api<{ session: DebateSession; cut?: boolean; safetyReply?: string }>(path, { body: { text } });
      if (r.safetyReply) {
        setSafety(r.safetyReply);
        return;
      }
      setSession(r.session);
      setText("");
      if (r.cut) setNotice(`Your turn was longer than ${limit} words, so it was cut at ${limit}.`);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "That didn't go through. Your words are still in the box.");
      // The closing may have been saved before the feedback failed: show the debate as the server has it.
      if (writingClosing) {
        const fresh = await api<SessionResponse>(`/api/debate/${session.id}`).catch(() => null);
        if (fresh && fresh.session.turns.length !== session.turns.length) {
          setSession(fresh.session);
          setText("");
        }
      }
    } finally {
      setBusy(false);
    }
  };
  const again = async (side: DebateSession["side"]) => {
    if (!session.motionId) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ session: { id: string } }>(`/api/spaces/${session.spaceId}/debate`, { body: { motionId: session.motionId, side, rounds: session.rounds } });
      router.push(`/app/debate/${r.session.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start another debate.");
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-2xl gap-4 px-4 py-6" data-testid="debate-page">
      <Link href={`/app/spaces/${initial.course.id}#debate`} className="inline-flex min-h-11 items-center gap-1 text-[13px] text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> {initial.course.name}
      </Link>
      <header className="grid gap-1 rounded-[var(--radius-card)] border border-line bg-paper p-4">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Debate practice · {SIDE_LABEL[session.side]}</p>
        <h1 className="text-[19px] font-bold leading-snug">{session.motion}</h1>
        {open && <p className="text-[13px] text-muted" data-testid="round-counter">{writingClosing ? "Closing" : `Round ${Math.min(done + 1, session.rounds)} of ${session.rounds}`}</p>}
      </header>

      <ol className="grid gap-3" aria-label="The debate so far">
        {session.turns.map((t, i) => (
          <li key={i} data-by={t.by} data-counted={t.by === "student" ? String(!!t.counted || t.kind === "closing") : undefined}
            className={t.by === "student" ? "ml-6 rounded-2xl bg-sage/60 px-4 py-3" : "mr-6 rounded-2xl border border-line bg-paper px-4 py-3"}>
            <p className="mb-1 text-[12px] font-semibold text-muted">
              {KIND_LABEL[t.kind]}
              {t.by === "student" && t.kind !== "closing" && !t.counted ? " · didn't count as a round" : ""}
              {t.cut ? " · cut at the word limit" : ""}
            </p>
            <p className="whitespace-pre-wrap text-[14.5px] leading-relaxed">{t.text}</p>
            {t.citations && t.citations.length > 0 && (
              <p className="mt-2 flex flex-wrap gap-1.5">
                {t.citations.map((c) => (
                  <Link key={`${c.documentId}:${c.page}`} href={`/app/docs/${c.documentId}${c.page ? `?page=${c.page}` : ""}`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-md bg-cream px-2 text-[12px] hover:bg-sage">
                    <FileText className="size-3.5" /> {c.title}{c.page ? `, p. ${c.page}` : ""}
                  </Link>
                ))}
              </p>
            )}
          </li>
        ))}
      </ol>

      {error && <ErrorNote>{error}</ErrorNote>}
      {notice && <p className="rounded-lg bg-amber/15 px-3 py-2 text-[13px]" role="status">{notice}</p>}
      {safety && <p className="whitespace-pre-wrap rounded-lg border border-amber bg-amber/10 px-3 py-2 text-[13.5px]" role="status">{safety}</p>}

      {open && (
        <div className="grid gap-2 rounded-[var(--radius-card)] border border-line bg-paper p-4">
          {hasClosing ? (
            <p className="text-[13px] font-semibold">Your closing is saved</p>
          ) : (
            <label htmlFor="turn" className="text-[13px] font-semibold">
              {kind === "opening" ? "Your opening: make your case" : kind === "rebuttal" ? "Answer your opponent's points" : "Your closing: sum up your side"}
            </label>
          )}
          {!hasClosing && (
            <>
              <Textarea id="turn" rows={6} value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
                placeholder={kind === "opening" ? "State your main claim, then your reasons and evidence." : kind === "rebuttal" ? "Pick their strongest point and answer it, with evidence." : "Remind the listener why your side wins."} />
              <p className={`text-[12px] ${words > limit ? "text-coral" : "text-muted"}`} data-testid="word-counter">
                {words} of {limit} words{words > limit ? ": the end will be cut off" : words > 0 && words < MIN_CLAIM_WORDS && kind !== "closing" ? ": make a full claim" : ""}
              </p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" loading={busy} disabled={busy || (!hasClosing && !text.trim())} onClick={() => void send()}>
              {busy ? (writingClosing ? "Writing your feedback…" : "Your opponent is thinking…") : hasClosing ? "Get my feedback" : writingClosing ? "Finish and get feedback" : "Send"}
            </Button>
            {!writingClosing && done >= 1 && (
              <Button className="min-h-11" variant="outline" disabled={busy} onClick={() => setClosing(true)}>Finish early</Button>
            )}
          </div>
        </div>
      )}

      {session.feedback && (
        <section className="grid gap-3" aria-label="Feedback" data-testid="debate-feedback">
          <h2 className="text-[17px] font-bold">Feedback</h2>
          <p className="text-[13px] text-muted">Practice only: this isn&apos;t a mark.</p>
          {session.feedback.criteria.map((c) => {
            const meta = CRITERIA.find((x) => x.id === c.id)!;
            return (
              <article key={c.id} className="grid gap-1.5 rounded-[var(--radius-card)] border border-line bg-paper p-4" data-criterion={c.id} data-level={c.level}>
                <div className="flex items-center gap-2">
                  <h3 className="flex-1 text-[15px] font-semibold">{meta.name}</h3>
                  <Badge tone={LEVEL_TONE[c.level]}>{LEVEL_LABEL[c.level]}</Badge>
                </div>
                {c.quote && <blockquote className="border-l-2 border-moss pl-3 text-[13.5px] italic">“{c.quote}”</blockquote>}
                <p className="text-[14px]">{c.advice}</p>
                {c.id === "evidence" && !session.feedback!.evidenceFromCourse && <p className="text-[12px] text-muted">Your evidence didn&apos;t come from the course files this time.</p>}
                {c.id === "reasoning" && session.feedback!.errors.length > 0 && (
                  <p className="text-[13px]">Watch for: {session.feedback!.errors.map((e) => REASONING_ERRORS[e] ?? e).join("; ")}.</p>
                )}
              </article>
            );
          })}
          <p className="rounded-[var(--radius-card)] bg-lime/40 px-4 py-3 text-[14px]"><span className="font-semibold">Practise next:</span> {session.feedback.next}</p>
          {session.motionId && (
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" variant="outline" disabled={busy} onClick={() => void again(session.side === "for" ? "against" : "for")}>Argue the other side</Button>
              <Button className="min-h-11" variant="outline" disabled={busy} onClick={() => void again(session.side)}>Try again</Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
