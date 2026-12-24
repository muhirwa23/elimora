"use client";
import { api, useApi } from "@/lib/client/api";
import { fmtDate, ROLE_LABELS } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { Badge, Button, Card, EmptyState, ErrorNote, Spinner } from "@/components/ui";

interface Invitation { id: string; email: string; role: string; state: string; expiresAt: string; createdAt: string; invitedBy: string | null; courseName: string | null }
const TONE: Record<string, "mint" | "amber" | "coral" | "sage"> = { pending: "sage", accepted: "mint", expired: "amber", canceled: "coral" };
const LABEL: Record<string, string> = { pending: "Waiting", accepted: "Accepted", expired: "Expired", canceled: "Cancelled" };

export default function InvitationsPage() {
  const { data, error, mutate } = useApi<{ invitations: Invitation[] }>("/api/institution/invitations");
  return (
    <div className="animate-fade-in">
      <PageHeader title="Invitations" description="Invitations work for 7 days and only for the address they were sent to. Inviting the same address again replaces the old link." />
      <Card className="overflow-hidden">
        {error ? <div className="p-4"><ErrorNote>{error.message}</ErrorNote></div> : !data ? <div className="p-6"><Spinner /></div> : data.invitations.length === 0 ? (
          <div className="p-6"><EmptyState title="No invitations yet">Invite staff from the Staff page and students from the Students page.</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[14px]">
              <thead className="bg-cream/70 text-[12px] text-muted"><tr><th className="px-4 py-2 font-semibold">Email</th><th className="px-3 py-2 font-semibold">Role</th><th className="px-3 py-2 font-semibold">Sent</th><th className="px-3 py-2 font-semibold">Status</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.invitations.map((v) => (
                  <tr key={v.id}>
                    <td className="max-w-0 px-4 py-2.5"><span className="block truncate font-semibold">{v.email}</span>{v.courseName && <span className="block truncate text-[12px] text-muted">Course: {v.courseName}</span>}</td>
                    <td className="px-3 py-2.5">{ROLE_LABELS[v.role] ?? v.role}</td>
                    <td className="px-3 py-2.5 text-[13px]">{fmtDate(v.createdAt)}<span className="block text-[12px] text-muted">by {v.invitedBy ?? "someone"}</span></td>
                    <td className="px-3 py-2.5"><Badge tone={TONE[v.state] ?? "sage"}>{LABEL[v.state] ?? v.state}</Badge>{v.state === "pending" && <span className="block text-[12px] text-muted">until {fmtDate(v.expiresAt)}</span>}</td>
                    <td className="px-4 py-2.5 text-right">
                      {v.state === "pending" && <Button size="sm" variant="ghost" onClick={async () => { await api(`/api/institution/invitations/${v.id}`, { method: "DELETE" }).catch((e) => alert((e as Error).message)); void mutate(); }}>Cancel</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
