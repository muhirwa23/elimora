"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { Button, ErrorNote, Input, Label, Modal, Segmented, Textarea } from "@/components/ui";
import { TASK_KIND_LABEL, TASK_KINDS, type CoachLevel, type TaskKind } from "@/lib/writing/text";
import type { Criterion, WritingTask } from "./types";

const LEVELS = ["Strong", "Secure", "Developing", "Not yet"];

const COACH_HELP: Record<CoachLevel, string> = {
  full: "The coach asks questions while students understand the task, plan and draft, and gives up to 3 rounds of feedback. It never writes for them.",
  feedback: "No coach while planning and drafting. Students get up to 2 rounds of feedback on their draft.",
  off: "No coach and no AI feedback. The editor still saves their work and keeps the writing record.",
};

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Sets or edits a writing task. The coach level can't change once someone has submitted (the server refuses). */
export function TaskModal({ open, onClose, spaceId, docs, task, onSaved }: {
  open: boolean;
  onClose: () => void;
  spaceId: string;
  docs: { id: string; title: string }[];
  task?: WritingTask | null;
  onSaved: (id: string) => void;
}) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [instructions, setInstructions] = useState(task?.instructions ?? "");
  const [kind, setKind] = useState<TaskKind>(task?.kind ?? "essay");
  const [minWords, setMinWords] = useState(task?.minWords ? String(task.minWords) : "");
  const [maxWords, setMaxWords] = useState(task?.maxWords ? String(task.maxWords) : "");
  const [due, setDue] = useState(toLocalInput(task?.dueAt ?? null));
  const [coach, setCoach] = useState<CoachLevel>(task?.coachLevel ?? "full");
  const [rubric, setRubric] = useState<Criterion[]>(task?.rubric ?? []);
  const [sources, setSources] = useState<string[]>(task?.sourceDocumentIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const num = (s: string) => (s.trim() ? Math.max(0, Math.round(Number(s))) : null);

  async function save(publish: boolean) {
    setError(null);
    const min = num(minWords);
    const max = num(maxWords);
    if (min !== null && max !== null && min > max) return setError("The least words must be no more than the most words.");
    if (title.trim().length < 2) return setError("Give the task a title.");
    if (instructions.trim().length < 10) return setError("Write the instructions students will follow (at least 10 characters).");
    const body = {
      title: title.trim(),
      instructions: instructions.trim(),
      kind,
      minWords: min,
      maxWords: max || null,
      dueAt: due ? new Date(due).toISOString() : null,
      coachLevel: coach,
      rubric: rubric.filter((c) => c.name.trim()).map((c, i) => ({ ...c, id: c.id || `c${i + 1}`, name: c.name.trim() })),
      sourceDocumentIds: sources,
      published: publish || Boolean(task?.published),
    };
    setBusy(true);
    try {
      if (task) {
        await api(`/api/writing/${task.id}`, { method: "PATCH", body });
        onSaved(task.id);
      } else {
        const r = await api<{ id: string }>(`/api/spaces/${spaceId}/writing`, { body });
        onSaved(r.id);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the task. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={task ? "Edit writing task" : "New writing task"} wide>
      <div className="grid gap-4">
        <div>
          <Label>Title</Label>
          <Input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="How does temperature change enzyme activity?" />
        </div>
        <div>
          <Label hint="Students see this in full.">Instructions</Label>
          <Textarea aria-label="Instructions" value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={5} maxLength={8000} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label>Kind</Label>
            <select aria-label="Kind" className="h-10 w-full rounded-xl border border-line bg-paper px-3 text-[14px]" value={kind} onChange={(e) => setKind(e.target.value as TaskKind)}>
              {TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABEL[k]}</option>)}
            </select>
          </div>
          <div>
            <Label>Least words</Label>
            <Input aria-label="Least words" inputMode="numeric" value={minWords} onChange={(e) => setMinWords(e.target.value.replace(/\D/g, ""))} placeholder="None" />
          </div>
          <div>
            <Label>Most words</Label>
            <Input aria-label="Most words" inputMode="numeric" value={maxWords} onChange={(e) => setMaxWords(e.target.value.replace(/\D/g, ""))} placeholder="None" />
          </div>
        </div>
        <div>
          <Label hint="Work handed in after this is marked late. It is still accepted.">Due</Label>
          <Input aria-label="Due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
        <div>
          <Label>Writing coach</Label>
          <Segmented value={coach} onChange={setCoach} options={[{ value: "full", label: "Full coach" }, { value: "feedback", label: "Feedback only" }, { value: "off", label: "Off" }]} />
          <p className="mt-1.5 text-[13px] text-muted">{COACH_HELP[coach]}</p>
        </div>
        <div>
          <Label hint="The coach and your marking use these. Leave empty for no rubric.">Rubric</Label>
          <ul className="grid gap-2">
            {rubric.map((c, i) => (
              <li key={i} className="flex gap-2">
                <Input aria-label={`Criterion ${i + 1}`} value={c.name} maxLength={80} placeholder="For example: uses evidence from the reading"
                  onChange={(e) => setRubric((r) => r.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <Button variant="ghost" size="sm" aria-label="Remove criterion" onClick={() => setRubric((r) => r.filter((_, j) => j !== i))} icon={<Trash2 className="size-4" />} />
              </li>
            ))}
          </ul>
          {rubric.length < 10 && (
            <Button className="mt-2" size="sm" variant="outline" icon={<Plus className="size-4" />}
              onClick={() => setRubric((r) => [...r, { id: `c${Date.now().toString(36)}`, name: "", levels: LEVELS.map((label) => ({ label, description: "" })) }])}>
              Add criterion
            </Button>
          )}
        </div>
        {docs.length > 0 && (
          <div>
            <Label hint="The coach points students to these. None ticked means all the course's files.">Readings for this task</Label>
            <div className="grid max-h-44 gap-1 overflow-y-auto rounded-xl border border-line p-2">
              {docs.map((d) => (
                <label key={d.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-[14px] hover:bg-cream">
                  <input type="checkbox" checked={sources.includes(d.id)}
                    onChange={(e) => setSources((s) => (e.target.checked ? [...s, d.id] : s.filter((x) => x !== d.id)))} />
                  <span className="truncate">{d.title}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {!task?.published && <Button variant="outline" loading={busy} onClick={() => void save(false)}>Save as draft</Button>}
          <Button loading={busy} onClick={() => void save(true)}>{task?.published ? "Save changes" : "Save and give to students"}</Button>
        </div>
      </div>
    </Modal>
  );
}
