"use client";
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { ago, fmtDate, ROLE_LABELS, useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { InviteModal } from "@/components/institution/InviteModal";
import { MemberActions, StatusBadge, type MemberRow } from "@/components/institution/members";
import { Button, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";

const STAFF_ROLES = ["admin", "coordinator", "course_admin", "teacher", "contributor"];
const ROLE_HELP: Record<string, string> = {
  owner: "Everything, including ownership and deleting the institution.",
  admin: "People, courses, codes, licence view, settings and the activity log.",
  coordinator: "Students, codes, all courses and reports.",
  course_admin: "Creates and manages all courses, codes and materials.",
  teacher: "Teaches the courses they are assigned to.",
  contributor: "Adds material to assigned courses; can't publish.",
};

function RoleSelect({ m, canAdmin, onChange }: { m: MemberRow; canAdmin: boolean; onChange: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  if (m.role === "owner") return <span className="text-[14px] font-semibold">{ROLE_LABELS.owner}</span>;
  const options = STAFF_ROLES.filter((r) => r !== "admin" || canAdmin || m.role === "admin");
  return (
    <span className="block">
      <select
        value={m.role}
        aria-label={`Role for ${m.name}`}
        disabled={m.role === "admin" && !canAdmin}
        onChange={async (e) => {
          setErr(null);
          try {
            await api(`/api/institution/members/${m.id}`, { method: "PATCH", body: { role: e.target.value } });
            onChange();
          } catch (er) {
            setErr((er as Error).message);
          }
        }}
        className="h-9 rounded-lg border border-line bg-paper px-2 text-[13px] disabled:opacity-60"
      >
        {options.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
      </select>
      {err && <span className="mt-1 block text-[12px] text-coral" role="alert">{err}</span>}
    </span>
  );
}

export default function StaffPage() {
  const { data: ov } = useOverview();
  const { data, error, mutate } = useApi<{ members: MemberRow[] }>("/api/institution/members?group=staff&sort=name");
  const { data: me } = useApi<{ user: { id: string } }>("/api/me");
  const [invite, setInvite] = useState(false);
  if (!ov) return <Spinner />;
  const isOwner = ov.role === "owner";
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Staff"
        description="Staff accounts are created only by invitation. Each person's role decides what they can see and change."
        actions={ov.permissions.manageStaff && <Button icon={<UserPlus className="size-4" />} onClick={() => setInvite(true)}>Invite staff</Button>}
      />
      <Card className="overflow-hidden">
        {error ? <div className="p-4"><ErrorNote>{error.message}</ErrorNote></div> : !data ? <div className="p-6"><Spinner /></div> : data.members.length === 0 ? (
          <div className="p-6"><EmptyState title="No staff yet">Invite teachers and administrators by email.</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[14px]">
              <thead className="bg-cream/70 text-[12px] text-muted">
                <tr><th className="px-4 py-2 font-semibold">Name</th><th className="px-3 py-2 font-semibold">Role</th><th className="px-3 py-2 font-semibold">Since</th><th className="px-3 py-2 font-semibold">Status</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.members.map((m) => {
                  const self = m.userId === me?.user.id;
                  const locked = self || m.role === "owner" || (m.role === "admin" && !isOwner);
                  return (
                    <tr key={m.id}>
                      <td className="max-w-0 px-4 py-2.5"><span className="block truncate font-semibold">{m.name}{self && <span className="ml-1 text-[12px] font-normal text-muted">(you)</span>}</span><span className="block truncate text-[12px] text-muted">{m.email}</span></td>
                      <td className="px-3 py-2.5">{locked ? <span className="text-[14px]">{ROLE_LABELS[m.role]}</span> : <RoleSelect m={m} canAdmin={isOwner} onChange={() => void mutate()} />}<span className="block max-w-64 text-[12px] text-muted">{ROLE_HELP[m.role]}</span></td>
                      <td className="px-3 py-2.5 text-[13px]">{fmtDate(m.joinedAt)}<span className="block text-[12px] text-muted">Active {ago(m.lastActive).toLowerCase()}</span></td>
                      <td className="px-3 py-2.5"><StatusBadge status={m.status} /></td>
                      <td className="px-4 py-2.5 text-right">{!locked && ov.permissions.manageStaff && <MemberActions m={m} onChange={() => void mutate()} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <InviteModal open={invite} onClose={() => setInvite(false)} roles={isOwner ? STAFF_ROLES : STAFF_ROLES.filter((r) => r !== "admin")} title="Invite staff" onDone={() => void mutate()} />
    </div>
  );
}
