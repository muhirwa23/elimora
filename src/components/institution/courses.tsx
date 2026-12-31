"use client";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorNote, Input, Label, Modal, Textarea } from "@/components/ui";

export interface Teacher { userId: string; name: string; role: string }
export interface CourseFields { name: string; courseCode: string; department: string; programme: string; level: string; description: string }
const EMPTY: CourseFields = { name: "", courseCode: "", department: "", programme: "", level: "", description: "" };

/** Create a course (with teachers) or edit one's details. */
export function CourseForm({ open, onClose, onSaved, teachers = [], courseId, initial, departmentLocked = false }: {
  open: boolean; onClose: () => void; onSaved: (id: string) => void; teachers?: Teacher[]; courseId?: string; initial?: Partial<CourseFields>;
  /** Only an owner or admin moves a course to another department; others see it but can't change it. */
  departmentLocked?: boolean;
}) {
  const [f, setF] = useState<CourseFields>({ ...EMPTY, ...initial });
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof CourseFields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (courseId) {
        await api(`/api/institution/courses/${courseId}`, { method: "PATCH", body: f });
        onSaved(courseId);
      } else {
        const r = await api<{ id: string }>("/api/institution/courses", { method: "POST", body: { ...f, teacherIds: picked } });
        setF(EMPTY); setPicked([]);
        onSaved(r.id);
      }
      onClose();
    } catch (er) {
      setErr((er as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title={courseId ? "Edit course" : "New course"} wide>
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <label className="block sm:col-span-2"><Label>Course name</Label><Input required minLength={2} maxLength={120} value={f.name} onChange={set("name")} placeholder="Human Anatomy" /></label>
        <label className="block"><Label hint="Optional">Course code</Label><Input maxLength={30} value={f.courseCode} onChange={set("courseCode")} placeholder="ANA101" /></label>
        <label className="block"><Label hint="Optional">Level or year</Label><Input maxLength={40} value={f.level} onChange={set("level")} placeholder="Year 1, S5…" /></label>
        <label className="block"><Label hint={departmentLocked ? "Only an institution admin can change it" : "Optional"}>Department</Label><Input maxLength={80} value={f.department} onChange={set("department")} placeholder="Health Sciences" disabled={departmentLocked} /></label>
        <label className="block"><Label hint="Optional">Programme</Label><Input maxLength={80} value={f.programme} onChange={set("programme")} placeholder="BSc Nursing" /></label>
        <label className="block sm:col-span-2"><Label hint="Optional">Description</Label><Textarea rows={3} maxLength={600} value={f.description} onChange={set("description")} /></label>
        {!courseId && teachers.length > 0 && (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-[13px] font-semibold">Teachers</legend>
            <div className="max-h-40 overflow-y-auto rounded-xl border border-line p-2">
              {teachers.map((t) => (
                <label key={t.userId} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[14px] hover:bg-cream">
                  <input type="checkbox" className="size-4 accent-ink" checked={picked.includes(t.userId)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, t.userId] : picked.filter((x) => x !== t.userId))} />
                  {t.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {err && <div className="sm:col-span-2"><ErrorNote>{err}</ErrorNote></div>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{courseId ? "Save changes" : "Create course"}</Button>
        </div>
      </form>
    </Modal>
  );
}
