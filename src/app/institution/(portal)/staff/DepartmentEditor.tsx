"use client";
import { useId, useState } from "react";
import { api, useApi } from "@/lib/client/api";
import { Button, ErrorNote, Input, Label, Modal } from "@/components/ui";

/** Departments named on the institution's courses, for the picker. */
export function useDepartments(enabled: boolean) {
  return useApi<{ departments: string[] }>(enabled ? "/api/institution/departments" : null);
}

/**
 * Shows which department a head of department leads, and lets owners and admins change it. Picking one limits
 * the person to that department's courses, students and reports; clearing it gives them the whole institution.
 */
export function DepartmentEditor({ memberId, name, department, canEdit, onChange }: {
  memberId: string; name: string; department: string | null; canEdit: boolean; onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]">
      <span className={department ? "font-semibold text-ink-2" : "text-muted"} data-testid="head-department">
        {department ? `Department: ${department}` : "Whole institution"}
      </span>
      {canEdit && (
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-lg px-2 font-semibold text-moss hover:bg-cream sm:min-h-0 sm:py-1">
          {department ? "Change" : "Set department"}
        </button>
      )}
      {open && <DepartmentModal memberId={memberId} name={name} department={department} onClose={() => setOpen(false)} onDone={onChange} />}
    </span>
  );
}

function DepartmentModal({ memberId, name, department, onClose, onDone }: {
  memberId: string; name: string; department: string | null; onClose: () => void; onDone: () => void;
}) {
  const listId = useId();
  const { data, error: loadError } = useDepartments(true);
  const [value, setValue] = useState(department ?? "");
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async (next: string | null) => {
    setBusy(next === null ? "clear" : "save");
    setError(null);
    try {
      await api(`/api/institution/members/${memberId}`, { method: "PATCH", body: { department: next } });
      onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };
  const departments = data?.departments ?? [];
  return (
    <Modal open onClose={onClose} title={`Department for ${name}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) return setError("Type or pick a department, or choose Whole institution.");
          void save(value.trim());
        }}
      >
        <p className="text-[14px] text-ink-2">
          A head of department sees and manages only the courses in their department, and the students in them.
        </p>
        <label className="block">
          <Label hint={departments.length ? "pick one or type a new one" : "type its name"}>Department</Label>
          <Input list={listId} value={value} maxLength={80} onChange={(e) => setValue(e.target.value)} placeholder="Sciences" autoComplete="off" />
          <datalist id={listId}>{departments.map((d) => <option key={d} value={d} />)}</datalist>
        </label>
        {departments.length > 0 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Departments on your courses">
            {departments.map((d) => (
              <button key={d} type="button" onClick={() => setValue(d)}
                className={`min-h-11 rounded-full border px-3 text-[13px] sm:min-h-9 ${value.trim().toLowerCase() === d.toLowerCase() ? "border-moss bg-sage/50 font-semibold" : "border-line bg-paper hover:bg-cream"}`}>
                {d}
              </button>
            ))}
          </div>
        )}
        {loadError && <p className="text-[12px] text-muted">Couldn&apos;t load your departments. You can still type one.</p>}
        {value.trim() && !departments.some((d) => d.toLowerCase() === value.trim().toLowerCase()) && (
          <p className="text-[12px] text-muted">No course has this department yet. Set it on a course so this person can see it.</p>
        )}
        <ErrorNote>{error}</ErrorNote>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" loading={busy === "save"} disabled={busy !== null} className="min-h-11 flex-1">Save department</Button>
          {department && (
            <Button type="button" variant="outline" loading={busy === "clear"} disabled={busy !== null} className="min-h-11 flex-1" onClick={() => void save(null)}>
              Whole institution
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
