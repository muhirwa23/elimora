"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client/api";
import { ROLE_LABELS } from "@/lib/client/institution";
import { Button, ErrorNote, Input, Label, Modal, Textarea } from "@/components/ui";

interface Result { email: string; ok: boolean; error?: string }

/** Invite one or many people (one email per line, or separated by commas). Each address gets its own result. */
export function InviteModal({ open, onClose, roles, onDone, title }: { open: boolean; onClose: () => void; roles: string[]; onDone: () => void; title: string }) {
  const [text, setText] = useState("");
  const [role, setRole] = useState(roles[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  // A head of department can be given the department they lead (empty: the whole institution).
  const [department, setDepartment] = useState("");
  const { data: depts } = useApi<{ departments: string[] }>(open && roles.includes("coordinator") ? "/api/institution/departments" : null);
  const emails = [...new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const invalid = emails.filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {results ? (
        <div className="space-y-3">
          <p className="text-[14px]">{results.filter((r) => r.ok).length} of {results.length} invitations sent.</p>
          <ul className="max-h-64 divide-y divide-line overflow-auto rounded-xl border border-line text-[13px]">
            {results.map((r) => (
              <li key={r.email} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="truncate">{r.email}</span>
                <span className={r.ok ? "text-moss" : "text-coral"}>{r.ok ? "Sent" : r.error}</span>
              </li>
            ))}
          </ul>
          <Button className="w-full" onClick={() => { setResults(null); setText(""); onClose(); }}>Done</Button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!emails.length) return setError("Add at least one email address.");
            if (invalid.length) return setError(`Check these addresses: ${invalid.slice(0, 3).join(", ")}`);
            if (emails.length > 200) return setError("Invite up to 200 people at a time.");
            setBusy(true);
            setError(null);
            try {
              const r = await api<{ results: Result[] }>("/api/institution/members", { body: { emails, role, ...(role === "coordinator" ? { department: department.trim() || null } : {}) } });
              setResults(r.results);
              onDone();
            } catch (err) {
              setError((err as Error).message);
            }
            setBusy(false);
          }}
        >
          {roles.length > 1 && (
            <label className="block">
              <Label>Role</Label>
              <select value={role} onChange={(e) => setRole(e.target.value)} className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-[15px]">
                {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            </label>
          )}
          {role === "coordinator" && (
            <label className="block">
              <Label hint="leave empty for the whole institution">Department they lead</Label>
              <Input list="invite-departments" maxLength={80} value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="School of Business" />
              <datalist id="invite-departments">
                {(depts?.departments ?? []).map((d) => <option key={d} value={d} />)}
              </datalist>
            </label>
          )}
          <label className="block">
            <Label hint="one per line, or separated by commas">Email addresses</Label>
            <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"amina@school.rw\nbrian@school.rw"} />
          </label>
          <p className="text-[12px] text-muted">{emails.length} address{emails.length === 1 ? "" : "es"}. Each person gets an email with a link that works for 7 days.</p>
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" loading={busy} className="w-full">Send {emails.length > 1 ? `${emails.length} invitations` : "invitation"}</Button>
        </form>
      )}
    </Modal>
  );
}
