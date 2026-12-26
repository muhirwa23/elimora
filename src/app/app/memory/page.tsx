"use client";
import Link from "next/link";
import { useState } from "react";
import { Brain, Clock, Pause, Play, Sparkles, Trash2 } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Segmented, Spinner } from "@/components/ui";

interface Concept {
  key: string;
  label: string;
  status: "strong" | "learning" | "needs_work" | "new";
  mastery: number;
  attempts: number;
  correct: number;
  wrong: number;
  due: boolean;
  nextReviewAt: string | null;
  lastSeenAt: string | null;
  mistake: string | null;
  helped: string | null;
  from: { kind: string; title: string | null; at: string } | null;
}
interface MemoryData {
  allowed: boolean;
  profile: { style: string | null; pace: string | null; paused: boolean };
  spaces: { id: string; name: string; concepts: Concept[] }[];
}

const STATUS: Record<Concept["status"], { label: string; tone: "lime" | "amber" | "coral" | "sage" }> = {
  strong: { label: "Know it well", tone: "lime" },
  learning: { label: "Getting there", tone: "amber" },
  needs_work: { label: "Needs another look", tone: "coral" },
  new: { label: "Not practised yet", tone: "sage" },
};

const KIND: Record<string, string> = {
  quiz: "a quiz",
  exam: "a practice exam",
  practice: "practice",
  flashcard: "flashcards",
  lesson_check: "a lesson question",
  lab: "a lab in a lesson",
};

const STYLES = [
  { value: "", label: "No preference" },
  { value: "steps", label: "Step by step" },
  { value: "examples", label: "Examples first" },
  { value: "short", label: "Short answers" },
  { value: "visual", label: "Tables and diagrams" },
];
const PACES = [
  { value: "slower", label: "Slower" },
  { value: "normal", label: "Normal" },
  { value: "faster", label: "Faster" },
];

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export default function MemoryPage() {
  const { data, error, mutate } = useApi<MemoryData>("/api/memory");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Spinner />
      </div>
    );
  }

  const run = async (tag: string, f: () => Promise<unknown>) => {
    setBusy(tag);
    setProblem(null);
    try {
      await f();
      await mutate();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };
  const setProfile = (patch: Record<string, unknown>) => run("profile", () => api("/api/memory", { method: "PATCH", body: patch }));
  const del = (tag: string, q: string, ask: string) => {
    if (!confirm(ask)) return;
    void run(tag, () => api(`/api/memory?${q}`, { method: "DELETE" }));
  };
  const total = data.spaces.reduce((n, s) => n + s.concepts.length, 0);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-[26px] font-extrabold sm:text-[30px]">What Algojua remembers</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          The tutor remembers which ideas you practised, how you did, and the exact mistake you made last time, so it can explain that point again and
          bring ideas back just before you forget them. It comes only from your own answers in each class. You can delete any of it.
        </p>
      </header>

      {problem && <ErrorNote>{problem}</ErrorNote>}

      <Card className="flex flex-col gap-4 p-5" data-testid="memory-settings">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold">{data.profile.paused ? "Memory is paused" : "Memory is on"}</h2>
            <p className="text-[13px] text-muted">
              {data.profile.paused
                ? "Nothing new is remembered and the tutor doesn't use what it remembers. What's below stays until you delete it."
                : data.allowed
                  ? "New answers are remembered and the tutor uses them."
                  : "Your school needs a parent or guardian's consent before anything is remembered."}
            </p>
          </div>
          <Button
            variant="outline"
            loading={busy === "profile"}
            icon={data.profile.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
            onClick={() => setProfile({ paused: !data.profile.paused })}
          >
            {data.profile.paused ? "Turn memory on" : "Pause memory"}
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
            How I like things explained
            <select
              className="h-10 rounded-xl border border-line bg-paper px-3 text-sm font-normal"
              value={data.profile.style ?? ""}
              onChange={(e) => setProfile({ style: e.target.value || null })}
              aria-label="How I like things explained"
            >
              {STYLES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-col gap-1.5 text-[13px] font-semibold">
            My pace
            <Segmented value={data.profile.pace ?? "normal"} onChange={(v) => setProfile({ pace: v === "normal" ? null : v })} options={PACES} />
          </div>
        </div>
        <p className="text-[12px] text-muted">
          Detailed answer records are deleted after 12 months (6 months for school students), and a remembered mistake after 6 months. If you leave a
          class, what was remembered there is deleted. Your quiz and exam marks stay with your class.
        </p>
      </Card>

      {!total ? (
        <EmptyState icon={<Brain className="size-5" />} title="Nothing remembered yet">
          Take a quiz, review flashcards or answer the questions in a lesson, and the ideas you practised show up here.
        </EmptyState>
      ) : (
        data.spaces.map((s) => (
          <section key={s.id} className="flex flex-col gap-3" data-testid="memory-space">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[18px] font-bold">{s.name}</h2>
              <div className="flex items-center gap-2">
                <Link href={`/app/spaces/${s.id}/practice`} className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-lime px-3 text-[13px] font-semibold text-ink hover:bg-lime-2">
                  <Sparkles className="size-3.5" /> Practise what&apos;s due
                </Link>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy === `space:${s.id}`}
                  onClick={() => del(`space:${s.id}`, `spaceId=${s.id}`, `Delete everything Algojua remembers about you in ${s.name}?`)}
                >
                  Delete all for this class
                </Button>
              </div>
            </div>
            <ul className="grid gap-2">
              {s.concepts.map((c) => (
                <li key={c.key} data-testid="memory-concept" data-key={c.key}>
                  <Card className="flex flex-col gap-1.5 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold">{c.label}</span>
                        <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                        {c.due && (
                          <Badge tone="ink">
                            <Clock className="mr-1 inline size-3" /> Due for review
                          </Badge>
                        )}
                      </div>
                      <button
                        className="rounded-lg p-1.5 text-muted hover:bg-sage hover:text-ink"
                        aria-label={`Forget ${c.label}`}
                        disabled={busy === `c:${c.key}`}
                        onClick={() => del(`c:${c.key}`, `spaceId=${s.id}&key=${encodeURIComponent(c.key)}`, `Forget "${c.label}"?`)}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <p className="text-[13px] text-muted">
                      {c.correct} right, {c.wrong} wrong
                      {c.nextReviewAt && !c.due ? ` · next review ${day(c.nextReviewAt)}` : ""}
                    </p>
                    {c.mistake && (
                      <p className={cn("text-[13.5px]", c.status === "needs_work" ? "text-ink" : "text-muted")}>
                        <span className="font-semibold">{c.status === "needs_work" ? "Last mistake: " : "Earlier mistake: "}</span>
                        {c.mistake}
                      </p>
                    )}
                    {c.helped && <p className="text-[13px] text-moss">What helped: {c.helped}.</p>}
                    {c.from && (
                      <p className="text-[12px] text-muted">
                        From {KIND[c.from.kind] ?? c.from.kind}
                        {c.from.title ? ` (${c.from.title})` : ""}, {day(c.from.at)}
                      </p>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {total > 0 && (
        <div>
          <Button variant="ghost" loading={busy === "all"} onClick={() => del("all", "all=1", "Delete everything Algojua remembers about you, in every class?")}>
            <Trash2 className="size-4" /> Delete everything remembered
          </Button>
        </div>
      )}
    </div>
  );
}
