"use client";
// The lecturer's side of the integrity watch: the setting per exam, and what was noted for each attempt.
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { api } from "@/lib/client/api";
import { Badge, Button, cn, ErrorNote, Modal } from "@/components/ui";

export type IntegrityMode = "off" | "record" | "strict";

export interface IntegrityEvent { k: "left" | "paste" | "copy" | "blocked" | "fullscreen_exit"; t: number; ms?: number; n?: number; q?: number }
export interface IntegritySummary {
  mode: IntegrityMode;
  leftCount: number;
  leftMs: number;
  pasteCount: number;
  pasteChars: number;
  copyCount: number;
  blockedCount: number;
  fullscreenExits: number;
  events: IntegrityEvent[];
}

export const INTEGRITY_TEXT: Record<IntegrityMode, { short: string; long: string }> = {
  off: { short: "Integrity watch off", long: "Nothing is noted while students take the exam." },
  record: { short: "Notes leaving and pasting", long: "Each time a student leaves the exam page (another tab, another app) and for how long, and each copy or paste with its length. Never what they copied or pasted." },
  strict: { short: "Strict", long: "The same, and the exam asks for full screen where the device allows it (not on iPhones), turns off copying and pasting, and notes each time a student leaves full screen." },
};

const HONEST = "A browser can't see a second phone, another computer or help from another person, so this can't stop every way of cheating. Use it with a timed exam, and in a room when the marks matter.";

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60 ? `${s % 60} s` : ""}`.trim() : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function ExamIntegrityControl({ examId, mode, ownSetting, onChanged }: { examId: string; mode: IntegrityMode; ownSetting: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<IntegrityMode>(mode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(next: IntegrityMode | null) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/exams/${examId}`, { method: "PATCH", body: { integrity: next } });
      setOpen(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2" data-testid="integrity-control">
        <Badge tone={mode === "off" ? undefined : "mint"}>
          <ShieldCheck className="size-3" aria-hidden /> {INTEGRITY_TEXT[mode].short}
        </Badge>
        {!ownSetting && <span className="text-[12px] text-muted">default for class exams</span>}
        <Button variant="ghost" size="sm" className="min-h-11" onClick={() => { setPick(mode); setOpen(true); }}>
          Change
        </Button>
      </span>
      <Modal open={open} onClose={() => setOpen(false)} title="Integrity watch">
        <div className="grid gap-4">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-[14px] font-semibold">What should the exam note?</legend>
            {(["record", "strict", "off"] as IntegrityMode[]).map((m) => (
              <label key={m} className={cn("flex cursor-pointer gap-3 rounded-xl border p-3", pick === m ? "border-ink bg-sage/60" : "border-line")}>
                <input type="radio" name="integrity" value={m} checked={pick === m} onChange={() => setPick(m)} className="mt-1" />
                <span>
                  <span className="block text-[14px] font-semibold">{m === "record" ? "Note leaving, copying and pasting" : m === "strict" ? "Strict: full screen, no copy or paste" : "Off"}</span>
                  <span className="block text-[13px] text-muted">{INTEGRITY_TEXT[m].long}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-[13px] text-muted">Students are told before they start and see a note during the exam. {HONEST}</p>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {ownSetting && <Button variant="ghost" size="lg" onClick={() => void save(null)} disabled={busy}>Use the default (note leaving and pasting)</Button>}
            <Button size="lg" onClick={() => void save(pick)} loading={busy}>Save</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** Short badges for one attempt, or nothing when nothing was noted. */
export function IntegrityBadges({ s, onOpen }: { s: IntegritySummary | null; onOpen?: () => void }) {
  if (!s) return null;
  const items: string[] = [];
  if (s.leftCount) items.push(`Left the page ${s.leftCount}× (${duration(s.leftMs)})`);
  if (s.pasteCount) items.push(`Pasted ${s.pasteCount}× (${s.pasteChars} characters)`);
  if (s.copyCount) items.push(`Copied ${s.copyCount}×`);
  if (s.fullscreenExits) items.push(`Left full screen ${s.fullscreenExits}×`);
  if (s.blockedCount) items.push(`Tried to copy or paste ${s.blockedCount}×`);
  if (!items.length) return null;
  return (
    <button type="button" onClick={onOpen} className="flex flex-wrap gap-1 text-left" data-testid="integrity-badges" aria-label={`Integrity notes: ${items.join(", ")}. Show the timeline.`}>
      {items.map((t) => <Badge key={t} tone="amber">{t}</Badge>)}
    </button>
  );
}

const WHAT: Record<IntegrityEvent["k"], (e: IntegrityEvent) => string> = {
  left: (e) => `Left the exam page for ${duration(e.ms ?? 0)}`,
  paste: (e) => `Pasted ${e.n ?? 0} characters`,
  copy: (e) => `Copied ${e.n ?? 0} characters`,
  blocked: () => "Tried to copy or paste (blocked)",
  fullscreen_exit: () => "Left full screen",
};

export function IntegrityTimeline({ name, s, onClose }: { name: string; s: IntegritySummary; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={`Integrity notes: ${name}`}>
      <div className="grid gap-3">
        <p className="text-[13px] text-muted">Times are from the start of the attempt. These are signs to talk about with the student, not proof: a phone call or a notification also takes a student off the page.</p>
        <ol className="grid max-h-80 gap-1.5 overflow-y-auto text-[14px]">
          {s.events.map((e, i) => (
            <li key={i} className="flex gap-3">
              <span className="w-16 shrink-0 tabular-nums text-muted">{duration(e.t * 1000)}</span>
              <span>{WHAT[e.k](e)}{e.q ? ` · question ${e.q}` : ""}</span>
            </li>
          ))}
        </ol>
        {s.events.length >= 200 && <p className="text-[12px] text-muted">Showing the latest 200. The totals count them all.</p>}
      </div>
    </Modal>
  );
}

/** One line over the class list: how many attempts have notes. */
export function IntegritySummaryLine({ attempts }: { attempts: { integrity?: IntegritySummary | null }[] }) {
  const noted = attempts.filter((a) => a.integrity && a.integrity.leftCount + a.integrity.pasteCount + a.integrity.copyCount + a.integrity.fullscreenExits + a.integrity.blockedCount > 0);
  if (!attempts.length) return null;
  const left = noted.filter((a) => a.integrity!.leftCount > 0).length;
  const pasted = noted.filter((a) => a.integrity!.pasteCount > 0).length;
  return (
    <p className="text-[13px] text-muted" data-testid="integrity-summary">
      <ShieldCheck className="mr-1 inline size-3.5 text-moss" aria-hidden />
      {noted.length === 0 ? "No attempt left the exam page, copied or pasted." : `${noted.length} of ${attempts.length} attempts have integrity notes: ${left} left the page, ${pasted} pasted text. Tap a student's notes for the timeline.`}
    </p>
  );
}
