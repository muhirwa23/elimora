"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import {
  decodeCsvBytes, looksLikeWorkbook, parseRoster, PROBLEM_STATUSES, ROSTER_MAX_BYTES, ROSTER_MAX_ROWS, STATUS_LABELS,
  templateCsv, toCsv, type RosterRow, type RowStatus,
} from "@/lib/roster";
import { Badge, Button, cn, ErrorNote, Label, Modal, Segmented, Textarea } from "@/components/ui";

type SendResult = "sent" | "mail_failed" | "failed" | "not_sent";
interface RowCheck { line: number; status: RowStatus; minor: boolean; note?: string; courseName?: string | null; result?: SendResult; error?: string }
interface Seats { total: number; used: number; available: number; pendingInvitations: number; free?: number; needed: number; enough: boolean }
interface Preview { rows: RowCheck[]; counts: Record<RowStatus, number>; seats: Seats; toSend?: number }
interface SendReply extends Preview { summary: { sent: number; mailFailed: number; failed: number; skipped: number } }

type Filter = "all" | "ready" | "skipped" | "fix";
const SKIPPED: RowStatus[] = ["member", "invited"];
const BTN = "max-sm:h-11"; // 44px tap targets on phones

const tone = (s: RowStatus) => (s === "ready" ? "mint" : SKIPPED.includes(s) ? "sage" : "coral") as "mint" | "sage" | "coral";

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Add a whole class from a spreadsheet: pick a CSV or paste rows, check every row (ready, already a member, already
 * invited, a problem), then send the invitations. With courseId, every student goes into that course.
 */
export function RosterImport({ open, onClose, onDone, courseId, courseName }: {
  open: boolean; onClose: () => void; onDone: () => void; courseId?: string; courseName?: string;
}) {
  const [source, setSource] = useState<"file" | "paste">("file");
  const [pasted, setPasted] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [truncatedFrom, setTruncatedFrom] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sent, setSent] = useState<SendReply | null>(null);
  const [resend, setResend] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState<"check" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setRows(null); setPreview(null); setSent(null); setResend(false); setFilter("all"); setError(null); setTruncatedFrom(null);
    setFileName(null); setPasted("");
    if (fileRef.current) fileRef.current.value = "";
  };
  const close = () => { reset(); onClose(); };

  async function check(text: string) {
    setError(null);
    const parsed = parseRoster(text);
    if (parsed.problem) return setError(parsed.problem);
    setTruncatedFrom(parsed.truncated ? parsed.totalRows : null);
    setBusy("check");
    try {
      const r = await api<Preview>("/api/institution/roster-import", { body: { mode: "preview", rows: parsed.rows, courseId: courseId ?? null } });
      setRows(parsed.rows);
      setPreview(r);
      setFilter(r.counts.ready ? "all" : "fix");
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(null);
  }

  async function onFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.size > ROSTER_MAX_BYTES) return setError("This file is too big. A class list should be well under 2 MB; save only the student columns as CSV.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (looksLikeWorkbook(bytes) || /\.(xlsx|xls|ods|numbers)$/i.test(file.name)) {
      return setError("This is a spreadsheet file, not CSV. In Excel choose File > Save As > CSV UTF-8 (or CSV), then pick that file. In Google Sheets choose File > Download > CSV.");
    }
    setFileName(file.name);
    await check(decodeCsvBytes(bytes));
  }

  async function send() {
    if (!rows) return;
    setError(null);
    setBusy("send");
    try {
      const r = await api<SendReply>("/api/institution/roster-import", { body: { mode: "send", rows, resendInvited: resend, courseId: courseId ?? null } });
      setSent(r);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.code === "no_seats" ? err.message : (err as Error).message);
    }
    setBusy(null);
  }

  const byLine = useMemo(() => new Map((rows ?? []).map((r) => [r.line, r])), [rows]);
  const shown = sent ?? preview;
  const visible = useMemo(() => (shown?.rows ?? []).filter((r) => {
    if (sent) return filter === "all" || (filter === "fix" ? r.result !== "sent" : r.result === "sent");
    if (filter === "ready") return r.status === "ready";
    if (filter === "skipped") return SKIPPED.includes(r.status);
    if (filter === "fix") return PROBLEM_STATUSES.includes(r.status);
    return true;
  }), [shown, filter, sent]);

  const problems = preview ? PROBLEM_STATUSES.reduce((n, s) => n + preview.counts[s], 0) : 0;
  const toSend = preview ? preview.counts.ready + (resend ? preview.counts.invited : 0) : 0;
  const minors = preview ? preview.rows.filter((r) => r.minor && (r.status === "ready" || (resend && r.status === "invited"))).length : 0;

  /** The rows that weren't sent, with the reason, to fix in the spreadsheet and import again. */
  function downloadLeftovers() {
    const list = (shown?.rows ?? []).filter((r) => (sent ? r.result !== "sent" : r.status !== "ready"));
    const data = list.map((r) => {
      const src = byLine.get(r.line);
      const why = sent && r.result && r.result !== "sent" ? r.error ?? "Not sent" : r.result === "sent" ? "" : `${STATUS_LABELS[r.status]}${r.note ? `: ${r.note}` : ""}`;
      return [r.line, src?.name ?? "", src?.email ?? "", src?.birthYear ?? "", src?.course ?? "", why];
    });
    download("students-not-sent.csv", "\ufeff" + toCsv([["line", "name", "email", "birth_year", "course", "reason"], ...data]));
  }

  const title = courseName ? `Add students to ${courseName} from a spreadsheet` : "Add students from a spreadsheet";

  return (
    <Modal open={open} onClose={close} title={title} wide>
      {!preview ? (
        <div className="space-y-4">
          <p className="text-[14px] text-ink-2">
            One student per row. Columns: <b>name</b>, <b>email</b>, and if you like <b>birth year</b>{courseId ? "" : <> and <b>course</b> (its name or code)</>}.
            French headers work too (nom, courriel, année de naissance{courseId ? "" : ", cours"}). Up to {ROSTER_MAX_ROWS} students at a time.
          </p>
          <Button variant="outline" className={BTN} icon={<Download className="size-4" />} onClick={() => download("algojua-class-list.csv", templateCsv())}>
            Download the template
          </Button>
          <Segmented value={source} onChange={(v) => { setSource(v); setError(null); }} options={[{ value: "file", label: "Upload a CSV file" }, { value: "paste", label: "Paste rows" }]} />
          {source === "file" ? (
            <label
              className={cn("flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-cream/60 px-4 py-8 text-center hover:bg-cream", busy && "pointer-events-none opacity-60")}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files[0]); }}
            >
              <FileSpreadsheet className="size-7 text-moss" />
              <span className="text-[14px] font-semibold">{fileName ?? "Choose a CSV file, or drop it here"}</span>
              <span className="text-[12px] text-muted">From Excel: File &gt; Save As &gt; CSV UTF-8. From Google Sheets: File &gt; Download &gt; CSV.</span>
              <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain,.xlsx,.xls" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
            </label>
          ) : (
            <label className="block">
              <Label hint="copy the cells from your sheet and paste them here">Rows</Label>
              <Textarea rows={8} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"name\temail\tbirth year\nAmina Uwase\tamina@school.rw\t2008"} />
            </label>
          )}
          <ErrorNote>{error}</ErrorNote>
          {busy === "check" && <p className="text-[13px] text-muted" role="status">Checking the list…</p>}
          {source === "paste" && (
            <Button className={cn("w-full", BTN)} icon={<Upload className="size-4" />} loading={busy === "check"} disabled={!pasted.trim()} onClick={() => void check(pasted)}>
              Check the list
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {sent ? (
            <div className="rounded-xl border border-line bg-cream/60 px-4 py-3 text-[14px]" role="status">
              <p className="font-semibold">
                {sent.summary.sent} invitation{sent.summary.sent === 1 ? "" : "s"} sent.
                {sent.summary.mailFailed > 0 && ` ${sent.summary.mailFailed} saved but the email didn't go.`}
                {sent.summary.failed > 0 && ` ${sent.summary.failed} couldn't be sent.`}
                {sent.summary.skipped > 0 && ` ${sent.summary.skipped} skipped.`}
              </p>
              <p className="mt-1 text-[13px] text-muted">
                Each student gets an email with a link that works for 7 days. You can follow them on the <Link href="/institution/invitations" className="underline">Invitations</Link> page.
                {sent.rows.some((r) => r.minor && r.result === "sent") && " For students under 16, record a parent's or guardian's consent on the Students page once they join; the AI tutor stays off until then."}
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5 text-[13px]">
                <Badge tone="mint">{preview.counts.ready} ready</Badge>
                {preview.counts.member > 0 && <Badge>{preview.counts.member} already members</Badge>}
                {preview.counts.invited > 0 && <Badge>{preview.counts.invited} already invited</Badge>}
                {problems > 0 && <Badge tone="coral">{problems} to fix</Badge>}
                {minors > 0 && <Badge tone="amber">{minors} under 16</Badge>}
              </div>
              {truncatedFrom != null && (
                <ErrorNote>The file has {truncatedFrom} students. Only the first {ROSTER_MAX_ROWS} are here; put the rest in a second file.</ErrorNote>
              )}
              <SeatLine seats={preview.seats} />
              {problems > 0 && (
                <p className="text-[13px] text-ink-2">Rows to fix are left out. Fix them in your spreadsheet and import them again, or send the ready rows now.</p>
              )}
              {minors > 0 && (
                <p className="text-[13px] text-ink-2">Students under 16 can join, but the AI tutor stays off for them until you record a parent&apos;s or guardian&apos;s consent on the Students page.</p>
              )}
              {preview.counts.invited > 0 && (
                <label className="flex min-h-11 items-start gap-2 text-[14px]">
                  <input type="checkbox" className="mt-1 size-4" checked={resend} onChange={(e) => setResend(e.target.checked)} />
                  <span>Send a new invitation to the {preview.counts.invited} already invited. Their old link stops working.</span>
                </label>
              )}
            </>
          )}

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Show rows">
            {(sent
              ? ([["all", "All"], ["ready", "Sent"], ["fix", "Not sent"]] as const)
              : ([["all", "All"], ["ready", "Ready"], ["skipped", "Skipped"], ["fix", "To fix"]] as const)
            ).map(([v, label]) => (
              <button key={v} role="tab" aria-selected={filter === v} onClick={() => setFilter(v)}
                className={cn("min-h-9 rounded-full px-3 text-[13px] font-semibold max-sm:min-h-11", filter === v ? "bg-ink text-paper" : "text-ink-3 hover:bg-sage")}>
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-[40vh] overflow-auto rounded-xl border border-line">
            {visible.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-muted">No rows here.</p>
            ) : (
              <table className="w-full min-w-[620px] text-left text-[13px]">
                <thead className="sticky top-0 bg-cream text-[12px] text-muted">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Line</th>
                    <th className="px-3 py-2 font-semibold">Student</th>
                    <th className="px-3 py-2 font-semibold">Born</th>
                    {!courseId && <th className="px-3 py-2 font-semibold">Course</th>}
                    <th className="px-3 py-2 font-semibold">{sent ? "Result" : "Status"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visible.map((r) => {
                    const src = byLine.get(r.line);
                    return (
                      <tr key={r.line}>
                        <td className="px-3 py-2 tabular-nums text-muted">{r.line}</td>
                        <td className="max-w-56 px-3 py-2">
                          <span className="block truncate font-semibold">{src?.name || <span className="font-normal text-muted">No name</span>}</span>
                          <span className="block truncate text-[12px] text-muted">{src?.email || "—"}</span>
                        </td>
                        <td className="px-3 py-2 tabular-nums">{src?.birthYear || <span className="text-muted">—</span>}</td>
                        {!courseId && <td className="max-w-40 truncate px-3 py-2">{r.courseName ?? (src?.course || <span className="text-muted">—</span>)}</td>}
                        <td className="px-3 py-2">
                          <span className="flex flex-wrap items-center gap-1">
                            {sent && r.result ? (
                              <Badge tone={r.result === "sent" ? "mint" : r.result === "mail_failed" ? "amber" : "coral"}>
                                {r.result === "sent" ? "Sent" : r.result === "mail_failed" ? "Email didn't go" : "Not sent"}
                              </Badge>
                            ) : (
                              <Badge tone={tone(r.status)}>{sent ? `Skipped: ${STATUS_LABELS[r.status].toLowerCase()}` : STATUS_LABELS[r.status]}</Badge>
                            )}
                            {r.minor && <Badge tone="amber">Under 16</Badge>}
                          </span>
                          {(r.error || r.note) && <span className="mt-0.5 block text-[12px] text-muted">{r.error ?? r.note}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap items-center gap-2">
            {sent ? (
              <>
                <Button className={BTN} onClick={close}>Done</Button>
                <Button variant="outline" className={BTN} onClick={reset}>Import another list</Button>
                {sent.rows.some((r) => r.result !== "sent") && (
                  <Button variant="ghost" className={BTN} icon={<Download className="size-4" />} onClick={downloadLeftovers}>Download rows not sent</Button>
                )}
              </>
            ) : (
              <>
                <Button className={BTN} loading={busy === "send"} disabled={toSend === 0 || !preview.seats.enough} onClick={() => void send()}>
                  {toSend === 0 ? "Nothing to send" : `Send ${toSend} invitation${toSend === 1 ? "" : "s"}`}
                </Button>
                <Button variant="outline" className={BTN} disabled={busy === "send"} onClick={reset}>Choose another file</Button>
                {preview.counts.ready < preview.rows.length && (
                  <Button variant="ghost" className={BTN} icon={<Download className="size-4" />} onClick={downloadLeftovers}>Download rows left out</Button>
                )}
              </>
            )}
          </div>
          {busy === "send" && <p className="text-[13px] text-muted" role="status">Sending invitations. A long list can take a minute or two; keep this window open.</p>}
        </div>
      )}
    </Modal>
  );
}

function SeatLine({ seats }: { seats: Seats }) {
  // Places not taken by students or held by invitations still waiting.
  const free = seats.free ?? seats.available;
  const held = seats.pendingInvitations > 0
    ? ` ${seats.pendingInvitations} place${seats.pendingInvitations === 1 ? " is" : "s are"} held by invitations still waiting to be accepted.`
    : "";
  if (!seats.enough) {
    return (
      <ErrorNote>
        {seats.total === 0
          ? "Your licence has no student places right now, so these invitations can't be sent. "
          : `You have ${free} free student place${free === 1 ? "" : "s"} and ${seats.needed} new students in this list.${held} `}
        Add places on the <Link href="/institution/licence" className="underline">Licence</Link> page, or send a shorter list.
      </ErrorNote>
    );
  }
  return (
    <p className="text-[13px] text-muted">
      {free} free student place{free === 1 ? "" : "s"} on your licence. A place is used when a student accepts.
      {held}
    </p>
  );
}
