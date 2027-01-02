"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useDeferredValue, useMemo, useState } from "react";
import { Download, FileSpreadsheet, Search, UserPlus } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { ago, fmtDate, SOURCE_LABELS, useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { InviteModal } from "@/components/institution/InviteModal";
import { RosterImport } from "@/components/institution/roster/RosterImport";
import { ConsentModal, type Member as ConsentMember } from "@/components/settings-cards";
import { MemberActions, StatusBadge, type MemberRow } from "@/components/institution/members";
import { Badge, Button, Card, cn, EmptyState, ErrorNote, Input, Spinner } from "@/components/ui";

type Filter = "all" | "active" | "inactive" | "suspended" | "deactivated" | "consent";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive 14+ days" },
  { value: "consent", label: "Consent needed" }, { value: "suspended", label: "Suspended" }, { value: "deactivated", label: "Closed" },
];

const ROW_PAGE = 100;

function StudentsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: ov } = useOverview();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>((params.get("filter") as Filter) || "all");
  const [sort, setSort] = useState<"name" | "joined" | "activity">((params.get("sort") as "joined") || "name");
  const [invite, setInvite] = useState(params.get("invite") === "1");
  const [importing, setImporting] = useState(params.get("import") === "1");
  const [consentFor, setConsentFor] = useState<MemberRow | null>(null);
  const [now] = useState(() => Date.now());
  // Rows are drawn a page at a time; a school bigger than one answer is searched on the server.
  const [limit, setLimit] = useState(ROW_PAGE);
  const [serverSearch, setServerSearch] = useState(false);
  const term = useDeferredValue(q.trim());
  const serverQ = serverSearch && term.length >= 2 ? `&q=${encodeURIComponent(term)}` : "";
  const { data, error, mutate } = useApi<{ members: MemberRow[]; total?: number; truncated?: boolean }>(`/api/institution/members?group=students&sort=${sort}${serverQ}`);
  if (data?.truncated && !serverSearch) setServerSearch(true);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const cutoff = now - 14 * 864e5;
    return (data?.members ?? []).filter((m) => {
      if (term && !m.name.toLowerCase().includes(term) && !m.email.toLowerCase().includes(term) && !(m.codeLabel ?? "").toLowerCase().includes(term)) return false;
      if (filter === "active") return m.status === "active";
      if (filter === "suspended" || filter === "deactivated") return m.status === filter;
      if (filter === "inactive") return m.status === "active" && (!m.lastActive || new Date(m.lastActive).getTime() < cutoff);
      if (filter === "consent") return m.status === "active" && m.needsGuardianConsent && !m.guardianConsentAt;
      return true;
    });
  }, [data, q, filter, now]);

  if (!ov) return <Spinner />;
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Students"
        description="Everyone enrolled at your institution, how they joined and when they were last active in your courses."
        actions={
          <>
            {ov.permissions.export && <a href="/api/institution/export"><Button variant="outline" icon={<Download className="size-4" />}>Export CSV</Button></a>}
            {ov.permissions.manageStudents && <Button variant="outline" icon={<FileSpreadsheet className="size-4" />} onClick={() => setImporting(true)}>Add from a spreadsheet</Button>}
            {ov.permissions.manageStudents && <Button icon={<UserPlus className="size-4" />} onClick={() => setInvite(true)}>Invite students</Button>}
          </>
        }
      />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input value={q} onChange={(e) => { setQ(e.target.value); setLimit(ROW_PAGE); }} placeholder="Search by name, email or code" className="pl-9" aria-label="Search students" />
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-11 rounded-xl border border-line bg-paper px-3 text-[14px]" aria-label="Sort">
            <option value="name">Name A to Z</option>
            <option value="joined">Newest first</option>
            <option value="activity">Most recently active</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-1.5 border-b border-line px-3 py-2" role="tablist" aria-label="Filter">
          {FILTERS.map((f) => (
            <button key={f.value} role="tab" aria-selected={filter === f.value} onClick={() => { setFilter(f.value); setLimit(ROW_PAGE); }}
              className={cn("rounded-full px-3 py-1 text-[13px] font-semibold", filter === f.value ? "bg-ink text-paper" : "text-ink-3 hover:bg-sage")}>
              {f.label}
            </button>
          ))}
        </div>
        {error ? <div className="p-4"><ErrorNote>{error.message}</ErrorNote></div> : !data ? <div className="p-6"><Spinner /></div> : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState title={data.members.length ? "No students match" : "No students yet"}>
              {data.members.length ? "Try another search or filter." : "Share an enrollment code, invite students by email, or add a whole class from a spreadsheet."}
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[14px]">
              <thead className="bg-cream/70 text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2 font-semibold">Student</th>
                  <th className="px-3 py-2 font-semibold">Joined</th>
                  <th className="px-3 py-2 font-semibold">Last active</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-4 py-2 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.slice(0, limit).map((m) => {
                  const needs = m.needsGuardianConsent && !m.guardianConsentAt;
                  return (
                    <tr key={m.id} className="hover:bg-cream/40">
                      <td className="max-w-0 px-4 py-2.5">
                        <button type="button" onClick={() => router.push(`/institution/students/${m.userId}`)} className="block w-full truncate text-left font-semibold hover:underline">{m.name}</button>
                        <span className="block truncate text-[12px] text-muted">{m.email}</span>
                      </td>
                      <td className="px-3 py-2.5 text-[13px]">
                        <span className="block">{fmtDate(m.joinedAt)}</span>
                        <span className="block text-[12px] text-muted">{SOURCE_LABELS[m.accessSource] ?? m.accessSource}{m.codeLabel ? ` · ${m.codeLabel}` : ""}</span>
                      </td>
                      <td className="px-3 py-2.5 text-[13px]">{ago(m.lastActive)}</td>
                      <td className="px-3 py-2.5">
                        <span className="flex flex-wrap gap-1"><StatusBadge status={m.status} />{needs && <Badge tone="amber">Consent needed</Badge>}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="inline-flex items-center gap-1.5">
                          {needs && <Button size="sm" variant="outline" onClick={() => setConsentFor(m)}>Record consent</Button>}
                          {ov.permissions.manageStudents && <MemberActions m={m} onChange={() => void mutate()} />}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-[12px] text-muted" data-testid="students-count">
            <span>
              Showing {Math.min(limit, rows.length).toLocaleString()} of {rows.length.toLocaleString()}
              {data.truncated ? ` (your institution has ${(data.total ?? 0).toLocaleString()} students: search to find anyone not listed)` : ""}
            </span>
            {rows.length > limit && (
              <Button size="sm" variant="outline" onClick={() => setLimit((n) => n + ROW_PAGE)}>
                Show {Math.min(ROW_PAGE, rows.length - limit)} more
              </Button>
            )}
          </div>
        )}
      </Card>
      {ov.permissions.manageStudents && <RosterImport open={importing} onClose={() => setImporting(false)} onDone={() => void mutate()} />}
      <InviteModal open={invite} onClose={() => setInvite(false)} roles={["student"]} title="Invite students" onDone={() => void mutate()} />
      {consentFor && (
        <ConsentModal
          student={{ ...consentFor, role: "student" } as unknown as ConsentMember}
          onClose={() => setConsentFor(null)}
          onDone={() => { setConsentFor(null); void mutate(); }}
        />
      )}
      <p className="mt-3 text-[12px] text-muted">Suspending or closing an account stops its access straight away, and it no longer uses a licence place. Re-activating needs a free place.</p>
    </div>
  );
}

export default function Page() {
  return <Suspense><StudentsPage /></Suspense>;
}
