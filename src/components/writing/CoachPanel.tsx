"use client";
import { useEffect, useRef, useState } from "react";
import { MessageCircleQuestion, Send } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Button, cn, ErrorNote, Textarea } from "@/components/ui";
import type { Stage } from "@/lib/writing/text";
import type { CoachMessage } from "./types";

const PROMPTS: Partial<Record<Stage, string[]>> = {
  understand: ["What is this task really asking me?", "Which readings should I start with?"],
  plan: ["Is my plan in a sensible order?", "What evidence could support my second point?"],
  draft: ["Does this paragraph make its point clearly?", "How can I link this to my main argument?"],
};

const HINT: Partial<Record<Stage, string>> = {
  understand: "Ask about the task. The coach answers with questions and pointers, not answers to copy.",
  plan: "Talk your plan through. The coach helps you think; the plan stays yours.",
  draft: "Ask about a paragraph. The coach won't rewrite it, but it will tell you what to look at.",
};

let localCount = 0;
/** The student's message shown at once, before the server has saved it. */
function localMessage(stage: CoachMessage["stage"], content: string): CoachMessage {
  localCount += 1;
  return { id: `local-${localCount}`, role: "user", stage, content, extras: null, createdAt: new Date().toISOString() };
}

/** The coach conversation for one stage. Replies come from the server already checked; they never write for the student. */
export function CoachPanel({ taskId, stage, messages, onMessage, paragraphs, disabled }: {
  taskId: string;
  stage: Exclude<Stage, "submitted" | "feedback">;
  messages: CoachMessage[];
  onMessage: (m: CoachMessage[]) => void;
  paragraphs?: string[];
  disabled?: string | null;
}) {
  const [text, setText] = useState("");
  const [para, setPara] = useState<number>(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = messages.filter((m) => m.stage === stage);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [shown.length]);

  async function ask(message: string) {
    const m = message.trim();
    if (!m || busy) return;
    setBusy(true);
    setError(null);
    const mine = localMessage(stage, m);
    onMessage([mine]);
    setText("");
    try {
      const r = await api<{ message: CoachMessage }>(`/api/writing/${taskId}/coach`, {
        body: { stage, message: m, paragraph: para >= 0 && paragraphs ? paragraphs[para] : undefined },
      });
      onMessage([r.message]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The coach couldn't be reached. Your work is saved; try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="flex min-h-[18rem] flex-col rounded-[var(--radius-card)] border border-line bg-paper" aria-label="Writing coach">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <MessageCircleQuestion className="size-4 text-moss" />
        <h3 className="text-[14px] font-bold">Coach</h3>
      </div>
      <div ref={list} className="max-h-[26rem] flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {shown.length === 0 && <p className="text-[13px] text-muted">{HINT[stage]}</p>}
        {shown.map((m) => (
          <div key={m.id} className={cn("max-w-[92%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[14px]",
            m.role === "user" ? "ml-auto bg-ink text-paper" : m.extras?.safety ? "border border-amber bg-amber/10" : "bg-cream")}>
            {m.content}
            {m.extras?.sources?.length ? (
              <div className="mt-1.5 text-[12px] text-muted">From: {m.extras.sources.map((s) => `${s.title}${s.page ? ` p.${s.page}` : ""}`).join("; ")}</div>
            ) : null}
          </div>
        ))}
        {busy && <div className="w-24 animate-pulse rounded-2xl bg-cream px-3 py-2 text-[13px] text-muted">Thinking…</div>}
      </div>
      {disabled ? (
        <p className="border-t border-line px-4 py-3 text-[13px] text-muted">{disabled}</p>
      ) : (
        <div className="space-y-2 border-t border-line p-3">
          {shown.length === 0 && (
            <div className="flex flex-wrap gap-1.5">
              {(PROMPTS[stage] ?? []).map((p) => (
                <button key={p} type="button" onClick={() => void ask(p)} className="rounded-full border border-line px-3 py-1 text-[12px] hover:bg-cream">{p}</button>
              ))}
            </div>
          )}
          {stage === "draft" && paragraphs && paragraphs.length > 0 && (
            <select aria-label="Paragraph to ask about" className="h-9 w-full rounded-xl border border-line bg-paper px-2 text-[13px]" value={para} onChange={(e) => setPara(Number(e.target.value))}>
              <option value={-1}>About my whole draft</option>
              {paragraphs.map((p, i) => <option key={i} value={i}>Paragraph {i + 1}: {p.slice(0, 50)}{p.length > 50 ? "…" : ""}</option>)}
            </select>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
            <Textarea aria-label="Message to the coach" rows={2} value={text} maxLength={3000} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(text); } }} placeholder="Ask the coach…" />
            <Button type="submit" size="sm" loading={busy} disabled={!text.trim()} aria-label="Send" icon={<Send className="size-4" />} />
          </form>
        </div>
      )}
    </aside>
  );
}
