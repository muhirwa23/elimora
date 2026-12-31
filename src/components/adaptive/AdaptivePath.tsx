"use client";
// The lecturer's view of adaptive learning: how the tutor picks each student's next step in this class (and the
// controls to steer it), where each student is heading and why, and plain measures of whether it works.
import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, FlaskConical, PlayCircle } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Badge, Button, Card, cn, ErrorNote, Segmented } from "@/components/ui";

interface Settings {
  mode: "adaptive" | "follow";
  focus: string[];
  focusUntil: string | null;
  hidden: string[];
  target: number;
  order: string[];
}
interface Calib {
  n: number;
  brier: number | null;
}
interface AdaptiveData {
  settings: Settings;
  concepts: { key: string; label: string; docId: string; docTitle: string; hasLesson: boolean; hasLab: boolean; questions: number; hidden: boolean; students: number; known: number }[];
  documents: { id: string; title: string }[];
  students: { id: string; name: string; graded: number; enoughData: boolean; memory: boolean; next: { kind: string; title: string; forTeacher: string } | null; flagged: string[] }[];
  metrics: {
    predictions: { model: Calib; baselineStudent: { n: number; model: number | null; baseline: number | null } };
    recommendations: { shown: number; taken: number; completed: number; acceptance: number | null; completion: number | null };
    repeatMistakes: { mistakes: number; repeats: number; rate: number | null };
    note: string;
  };
}

const LEVELS: { value: string; label: string; target: number; hint: string }[] = [
  { value: "gentle", label: "Gentler", target: 0.85, hint: "Students get about 85% of practice right." },
  { value: "standard", label: "Standard", target: 0.75, hint: "Students get about 75% of practice right, which is where most learning happens." },
  { value: "challenging", label: "Challenging", target: 0.65, hint: "Students get about 65% of practice right." },
];

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
const in7days = () => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

export function AdaptivePath({ spaceId }: { spaceId: string }) {
  const { data, error, mutate } = useApi<AdaptiveData>(`/api/spaces/${spaceId}/adaptive`);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (error) return null;
  if (!data) return null;
  const s = data.settings;
  const save = async (patch: Partial<Settings>) => {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/spaces/${spaceId}/adaptive`, { method: "PATCH", body: patch });
      await mutate();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const level = LEVELS.reduce((best, l) => (Math.abs(l.target - s.target) < Math.abs(best.target - s.target) ? l : best), LEVELS[1]);
  const focusActive = s.focus.length > 0 && (!s.focusUntil || s.focusUntil >= new Date().toISOString().slice(0, 10));
  const docOrder = data.documents.map((d) => d.id);
  const move = (i: number, by: number) => {
    const next = [...docOrder];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    void save({ order: next });
  };
  const labelOf = (k: string) => data.concepts.find((c) => c.key === k)?.label ?? k;
  const m = data.metrics;
  const b = m.predictions.baselineStudent;

  return (
    <Card className="p-5" data-testid="adaptive-path">
      <h2 className="text-[16px] font-bold">How the tutor picks each student&apos;s next step</h2>
      <p className="mb-4 text-[13px] text-muted">
        Each student sees one suggested next step with a plain reason: a recent mistake first, then what&apos;s due for review, then the next part of your course. You
        can steer it here.
      </p>
      {problem && <ErrorNote>{problem}</ErrorNote>}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p id="adaptive-order" className="mb-1.5 text-[13px] font-semibold text-ink-3">How steps are chosen</p>
          <div role="group" aria-labelledby="adaptive-order">
          <Segmented
            value={s.mode}
            onChange={(v) => void save({ mode: v })}
            options={[
              { value: "adaptive", label: "Adapt to each student" },
              { value: "follow", label: "Follow my order" },
            ]}
          />
          </div>
          <p className="mt-1.5 text-[12.5px] text-muted">
            {s.mode === "adaptive"
              ? "Adds a short warm-up when a student isn't ready for the next part, and harder questions for those who find it easy."
              : "Everyone moves through the course in your order. Mistakes and reviews still come first."}
          </p>
        </div>
        <div>
          <p id="adaptive-level" className="mb-1.5 text-[13px] font-semibold text-ink-3">Practice difficulty</p>
          <div role="group" aria-labelledby="adaptive-level">
            <Segmented value={level.value} onChange={(v) => void save({ target: LEVELS.find((l) => l.value === v)!.target })} options={LEVELS.map((l) => ({ value: l.value, label: l.label }))} />
          </div>
          <p className="mt-1.5 text-[12.5px] text-muted">{level.hint}</p>
        </div>
      </div>

      <div className="mt-5">
        <p className="mb-1.5 text-[13px] font-semibold text-ink-3">This week&apos;s focus</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="This week's focus"
            className="h-11 rounded-xl border border-line bg-paper px-2 text-[13.5px] sm:h-9"
            value={focusActive ? s.focus[0] : ""}
            disabled={busy}
            onChange={(e) => void save(e.target.value ? { focus: [e.target.value], focusUntil: in7days() } : { focus: [], focusUntil: null })}
          >
            <option value="">No focus</option>
            {data.concepts.filter((c) => !c.hidden).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          {focusActive && (
            <span className="text-[12.5px] text-muted">
              Until {s.focusUntil ? new Date(`${s.focusUntil}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }) : "you change it"}. Takes up to half of each student&apos;s steps.
            </span>
          )}
        </div>
      </div>

      {data.documents.length > 1 && (
        <div className="mt-5">
          <p className="mb-1.5 text-[13px] font-semibold text-ink-3">Course order</p>
          <ol className="grid gap-1.5">
            {data.documents.map((d, i) => (
              <li key={d.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-[13.5px]">
                <span className="w-5 text-muted">{i + 1}.</span>
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                <Button variant="ghost" size="sm" className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0" aria-label={`Move ${d.title} up`} disabled={busy || i === 0} onClick={() => move(i, -1)} icon={<ArrowUp className="size-4" />} />
                <Button variant="ghost" size="sm" className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0" aria-label={`Move ${d.title} down`} disabled={busy || i === data.documents.length - 1} onClick={() => move(i, 1)} icon={<ArrowDown className="size-4" />} />
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="mt-5">
        <p className="mb-1.5 text-[13px] font-semibold text-ink-3">Topics in course order: skip any you won&apos;t teach</p>
        {data.concepts.length ? (
          <ul className="grid gap-1.5">
            {data.concepts.map((c) => (
              <li key={c.key} className={cn("flex items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-[13.5px]", c.hidden && "opacity-60")} data-testid="adaptive-topic">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{c.label}</span>
                  <span className="ml-2 inline-flex items-center gap-1.5 text-[12px] text-muted">
                    {c.hasLesson && <PlayCircle className="size-3.5" aria-label="Has a lesson part" />}
                    {c.hasLab && <FlaskConical className="size-3.5" aria-label="Has a lab" />}
                    {c.questions > 0 ? `${c.questions} ${c.questions === 1 ? "question" : "questions"}` : "No practice questions yet"}
                    {c.students > 0 && ` · ${c.known} of ${c.students} know it`}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 sm:min-h-0"
                  disabled={busy}
                  aria-label={`${c.hidden ? "Show" : "Skip"} ${c.label} for all students`}
                  onClick={() => void save({ hidden: c.hidden ? s.hidden.filter((k) => k !== c.key) : [...s.hidden, c.key] })}
                  icon={c.hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                >
                  {c.hidden ? "Show" : "Skip"}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl bg-cream px-3 py-3 text-sm text-muted">Topics appear here once your material has a lesson or a quiz.</p>
        )}
      </div>

      {data.students.length > 0 && (
        <div className="mt-5">
          <p className="mb-1.5 text-[13px] font-semibold text-ink-3">Where each student is heading</p>
          <ul className="grid gap-1.5" data-testid="adaptive-students">
            {data.students.map((st) => (
              <li key={st.id} className="rounded-xl border border-line px-3 py-2 text-[13.5px]">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-semibold">{st.name}</span>
                  {!st.memory ? (
                    <span className="text-[12px] text-muted">Memory is off for this student</span>
                  ) : !st.enoughData ? (
                    <span className="text-[12px] text-muted">Just started, so the tutor is still learning about them</span>
                  ) : (
                    st.flagged.map((k) => (
                      <Badge key={k} tone="amber">
                        Still stuck on {labelOf(k)} after two explanations today
                      </Badge>
                    ))
                  )}
                </div>
                {st.next && <p className="mt-0.5 text-[13px] text-ink-2">{st.next.forTeacher}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 rounded-xl bg-cream px-3 py-3 text-[13px] text-ink-2" data-testid="adaptive-metrics">
        <p className="font-semibold">Is it working?</p>
        {m.predictions.model.n >= 30 && b.model !== null && b.baseline !== null ? (
          <p className="mt-1" title={`Brier score ${b.model.toFixed(3)} against ${b.baseline.toFixed(3)} (lower is better)`}>
            The tutor&apos;s guesses about who will get a question right are {b.model < b.baseline ? "better than" : "no better than"} going by each student&apos;s
            past average ({b.n} answers).
          </p>
        ) : (
          <p className="mt-1">Not enough answers yet to judge the tutor&apos;s predictions ({m.predictions.model.n} so far; it needs 30).</p>
        )}
        {m.recommendations.shown > 0 && (
          <p className="mt-1">
            Students started {pct(m.recommendations.acceptance)} of suggested steps, and finished {pct(m.recommendations.completion)} of those they started.
          </p>
        )}
        {m.repeatMistakes.mistakes > 0 && (
          <p className="mt-1">
            The same mistake came back within two weeks {pct(m.repeatMistakes.rate)} of the time ({m.repeatMistakes.mistakes} {m.repeatMistakes.mistakes === 1 ? "mistake" : "mistakes"}).
          </p>
        )}
        <p className="mt-1 text-muted">{m.note}</p>
      </div>
    </Card>
  );
}
