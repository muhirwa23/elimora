"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ArrowLeft, Archive, Eye, EyeOff, FilePlus2, Pencil, RefreshCw, RotateCcw, Trash2, Users, UserPlus } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { ago, fmtDate, pct } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { CourseForm } from "@/components/institution/courses";
import { AddMaterial } from "@/components/AddMaterial";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Modal, Segmented, Spinner } from "@/components/ui";

interface Person { userId: string; name: string; email: string }
interface Detail {
  course: { id: string; name: string; courseCode: string | null; department: string | null; programme: string | null; subject: string | null; level: string | null; description: string | null; status: "active" | "archived" };
  access: "manage" | "contribute";
  canAdminister: boolean;
  joinCode: string | null;
  staff: (Person & { role: "lecturer" | "contributor"; institutionRole: string | null })[];
  groups: { id: string; name: string; memberIds: string[] }[];
  students: (Person & { joinedAt: string; status: string | null; lastActive: string | null; materialsOpened: number; avgScore: number | null; mastery: number | null })[];
  materials: { id: string; title: string; kind: string; purpose: string; status: string; visibility: "draft" | "published"; publishedAt: string | null; createdAt: string; uploadedBy: string | null; audienceGroupIds: string[]; viewers: number }[];
  enrollable: Person[];
  assignable: (Person & { role: string })[];
}
type Tab = "materials" | "students" | "groups" | "staff";
const PURPOSE: Record<string, string> = { material: "Course material", past_paper: "Past paper", syllabus: "Syllabus" };

export default function CoursePage() {
  const { id } = useParams<{ id: string }>();
  const { data: overview } = useApi<{ role: string; department: string | null }>("/api/institution/overview");
  const { data, error, mutate } = useApi<Detail>(`/api/institution/courses/${id}`, {
    refreshInterval: (d) => (d?.materials.some((m) => m.status === "queued" || m.status === "processing") ? 3000 : 0),
  });
  const [tab, setTab] = useState<Tab>("materials");
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <ErrorNote>{error.status === 404 ? "This course isn't part of your institution." : error.message}</ErrorNote>;
  if (!data) return <Spinner />;
  const { course } = data;
  const manage = data.access === "manage";

  async function setStatus(status: "active" | "archived") {
    if (status === "archived" && !confirm(`Archive ${course.name}? Students lose access until you restore it. Nothing is deleted.`)) return;
    setErr(null);
    try { await api(`/api/institution/courses/${id}`, { method: "PATCH", body: { status } }); mutate(); } catch (e) { setErr((e as Error).message); }
  }

  const tabs: { value: Tab; label: string }[] = [{ value: "materials", label: `Materials (${data.materials.length})` }];
  if (manage) tabs.push({ value: "students", label: `Students (${data.students.length})` }, { value: "groups", label: `Groups (${data.groups.length})` });
  tabs.push({ value: "staff", label: "Staff" });

  return (
    <div className="animate-fade-in">
      <Link href="/institution/courses" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink"><ArrowLeft className="size-4" /> All courses</Link>
      <PageHeader
        title={course.name}
        description={[course.courseCode, course.department, course.programme, course.level].filter(Boolean).join(" · ") || "No code or department yet"}
        actions={
          <>
            <Link href={`/app/spaces/${id}`}><Button variant="outline">Open as teacher</Button></Link>
            {manage && <Button variant="outline" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit</Button>}
            {data.canAdminister && (course.status === "active"
              ? <Button variant="outline" icon={<Archive className="size-4" />} onClick={() => setStatus("archived")}>Archive</Button>
              : <Button icon={<RotateCcw className="size-4" />} onClick={() => setStatus("active")}>Restore</Button>)}
          </>
        }
      />
      {course.status === "archived" && <div className="mb-4 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-[14px]">This course is archived. Students can&apos;t open it until it is restored.</div>}
      {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
      {course.description && <p className="mb-4 max-w-3xl text-[14px] text-muted">{course.description}</p>}
      {data.joinCode && <JoinCode id={id} code={data.joinCode} onChange={() => mutate()} />}
      <div className="mb-4 overflow-x-auto"><Segmented value={tab} onChange={setTab} options={tabs} /></div>
      {tab === "materials" && <Materials data={data} onChange={() => mutate()} />}
      {tab === "students" && manage && <Students data={data} onChange={() => mutate()} />}
      {tab === "groups" && manage && <Groups data={data} onChange={() => mutate()} />}
      {tab === "staff" && <Staff data={data} onChange={() => mutate()} />}
      {editing && (
        <CourseForm open onClose={() => setEditing(false)} onSaved={() => mutate()} courseId={id}
          departmentLocked={overview?.role !== "owner" && overview?.role !== "admin"}
          initial={{ name: course.name, courseCode: course.courseCode ?? "", department: course.department ?? "", programme: course.programme ?? "", level: course.level ?? "", description: course.description ?? "" }} />
      )}
    </div>
  );
}

function JoinCode({ id, code, onChange }: { id: string; code: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-3 p-4">
      <div className="flex-1">
        <div className="text-[12px] font-semibold uppercase tracking-wide text-muted">Course join code</div>
        <div className="font-mono text-[20px] font-bold tracking-wider">{code}</div>
        <p className="text-[13px] text-muted">Students of your institution enter this on their home page to join the course. It uses a licence place only for someone new to the institution.</p>
      </div>
      <Button variant="outline" size="sm" loading={busy} icon={<RefreshCw className="size-3.5" />} onClick={async () => {
        if (!confirm("Make a new code? The current one stops working.")) return;
        setBusy(true);
        try { await api(`/api/spaces/${id}/code`, { method: "POST" }); onChange(); } finally { setBusy(false); }
      }}>New code</Button>
    </Card>
  );
}

function Materials({ data, onChange }: { data: Detail; onChange: () => void }) {
  const manage = data.access === "manage";
  const [adding, setAdding] = useState(false);
  const [publishNow, setPublishNow] = useState(false);
  const [audienceFor, setAudienceFor] = useState<Detail["materials"][number] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const groupName = (gid: string) => data.groups.find((g) => g.id === gid)?.name ?? "a group";
  const reach = (m: Detail["materials"][number]) => (m.audienceGroupIds.length
    ? data.students.filter((s) => data.groups.some((g) => m.audienceGroupIds.includes(g.id) && g.memberIds.includes(s.userId))).length
    : data.students.length);

  async function act(m: Detail["materials"][number], body: Record<string, unknown> | null) {
    setBusy(m.id); setErr(null);
    try {
      if (body) await api(`/api/documents/${m.id}`, { method: "PATCH", body });
      else {
        if (!confirm(`Delete "${m.title}"? Students lose it, and its study sets and chat sources go with it.`)) return;
        await api(`/api/documents/${m.id}`, { method: "DELETE" });
      }
      onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
        <p className="min-w-0 basis-full text-[13px] text-muted sm:flex-1 sm:basis-0">
          {manage ? "New material starts as a draft unless you publish it straight away. Students see only published material meant for them."
            : "Material you add stays a draft until a teacher of this course publishes it."}
        </p>
        {manage && (
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" className="size-4 accent-ink" checked={publishNow} onChange={(e) => setPublishNow(e.target.checked)} />
            Publish to the whole course on upload
          </label>
        )}
        <Button icon={<FilePlus2 className="size-4" />} onClick={() => setAdding(true)}>Add material</Button>
      </div>
      {err && <div className="p-3"><ErrorNote>{err}</ErrorNote></div>}
      {data.materials.length === 0 ? (
        <div className="p-6"><EmptyState icon={<FilePlus2 className="size-6" />} title="No material yet">Upload PDFs, slides, Word files, links or pasted text.</EmptyState></div>
      ) : (
        <>
        <ul className="divide-y divide-line sm:hidden">
          {data.materials.map((m) => (
            <li key={m.id} className="space-y-2 px-4 py-3">
              <div>
                <Link href={`/app/docs/${m.id}`} className="font-semibold hover:underline">{m.title}</Link>
                <div className="text-[12px] text-muted">{PURPOSE[m.purpose] ?? m.purpose} · {fmtDate(m.createdAt)}{m.status === "failed" ? " · couldn't be read" : m.status !== "ready" ? " · reading…" : ""}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                {m.visibility === "draft" ? <Badge tone="amber">Draft</Badge> : <><Badge tone="mint">Published</Badge>{m.audienceGroupIds.length ? m.audienceGroupIds.map(groupName).join(", ") : "Whole course"}</>}
                {manage && m.visibility === "published" && <span className="text-muted">· opened by {m.viewers} of {reach(m)}</span>}
              </div>
              {manage && (
                <div className="flex flex-wrap gap-1.5">
                  {m.visibility === "draft"
                    ? <Button size="sm" loading={busy === m.id} onClick={() => act(m, { visibility: "published" })}>Publish</Button>
                    : <Button size="sm" variant="outline" loading={busy === m.id} onClick={() => act(m, { visibility: "draft" })}>Unpublish</Button>}
                  {data.groups.length > 0 && <Button size="sm" variant="outline" onClick={() => setAudienceFor(m)}>Audience</Button>}
                  <Button size="sm" variant="ghost" className="text-coral" onClick={() => act(m, null)} aria-label={`Delete ${m.title}`}>Delete</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[720px] text-left text-[14px]">
            <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Material</th>
                <th className="px-4 py-2.5 font-semibold">Visible to</th>
                {manage && <th className="px-4 py-2.5 text-right font-semibold">Opened by</th>}
                <th className="px-4 py-2.5 text-right font-semibold"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.materials.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3">
                    <Link href={`/app/docs/${m.id}`} className="font-semibold hover:underline">{m.title}</Link>
                    <div className="mt-0.5 text-[12px] text-muted">
                      {PURPOSE[m.purpose] ?? m.purpose} · added {fmtDate(m.createdAt)}{m.uploadedBy ? ` by ${m.uploadedBy}` : ""}
                      {m.status === "failed" && <span className="text-coral"> · couldn&apos;t be read</span>}
                      {(m.status === "queued" || m.status === "processing") && <span> · reading…</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {m.visibility === "draft" ? <Badge tone="amber">Draft</Badge> : (
                      <span className="text-[13px]">
                        <Badge tone="mint">Published</Badge>{" "}
                        {m.audienceGroupIds.length ? m.audienceGroupIds.map(groupName).join(", ") : "Whole course"}
                      </span>
                    )}
                  </td>
                  {manage && <td className="px-4 py-3 text-right tabular-nums">{m.visibility === "published" ? `${m.viewers} of ${reach(m)}` : "—"}</td>}
                  <td className="px-4 py-3">
                    {manage && (
                      <div className="flex justify-end gap-1.5">
                        {m.visibility === "draft"
                          ? <Button size="sm" loading={busy === m.id} icon={<Eye className="size-3.5" />} onClick={() => act(m, { visibility: "published" })}>Publish</Button>
                          : <Button size="sm" variant="outline" loading={busy === m.id} icon={<EyeOff className="size-3.5" />} onClick={() => act(m, { visibility: "draft" })}>Unpublish</Button>}
                        {data.groups.length > 0 && <Button size="sm" variant="outline" icon={<Users className="size-3.5" />} onClick={() => setAudienceFor(m)}>Audience</Button>}
                        <button type="button" onClick={() => act(m, null)} className="rounded-lg p-1.5 text-muted hover:bg-coral/10 hover:text-coral" aria-label={`Delete ${m.title}`}><Trash2 className="size-4" /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      <AddMaterial open={adding} onClose={() => setAdding(false)} spaceId={data.course.id} draft={!manage || !publishNow}
        onAdded={() => { setAdding(false); onChange(); }} />
      {audienceFor && <Audience doc={audienceFor} groups={data.groups} onClose={() => setAudienceFor(null)} onSaved={onChange} />}
    </Card>
  );
}

function Audience({ doc, groups, onClose, onSaved }: { doc: Detail["materials"][number]; groups: Detail["groups"]; onClose: () => void; onSaved: () => void }) {
  const [picked, setPicked] = useState<string[]>(doc.audienceGroupIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Who sees "${doc.title}"`}>
      <p className="mb-3 text-[14px] text-muted">Leave every group unticked to show it to the whole course.</p>
      <div className="mb-4 space-y-1">
        {groups.map((g) => (
          <label key={g.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[14px] hover:bg-cream">
            <input type="checkbox" className="size-4 accent-ink" checked={picked.includes(g.id)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, g.id] : picked.filter((x) => x !== g.id))} />
            {g.name} <span className="text-muted">({g.memberIds.length})</span>
          </label>
        ))}
      </div>
      {err && <ErrorNote>{err}</ErrorNote>}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button loading={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try {
            await api(`/api/documents/${doc.id}`, { method: "PATCH", body: { audienceGroupIds: picked, visibility: "published" } });
            onSaved(); onClose();
          } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{doc.visibility === "draft" ? "Publish to these" : "Save"}</Button>
      </div>
    </Modal>
  );
}

function PeoplePicker({ title, people, onClose, onPick, cta, emptyHint }: { title: string; people: Person[]; onClose: () => void; onPick: (ids: string[]) => Promise<void>; cta: string; emptyHint?: string }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people.filter((p) => !t || p.name.toLowerCase().includes(t) || p.email.toLowerCase().includes(t));
  }, [people, q]);
  return (
    <Modal open onClose={onClose} title={title}>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or email" aria-label="Search people" className="mb-2" />
      {rows.length > 1 && (
        <button type="button" className="mb-1 text-[13px] font-semibold text-moss hover:underline"
          onClick={() => setPicked(picked.length === rows.length ? [] : rows.map((r) => r.userId))}>
          {picked.length === rows.length ? "Clear all" : `Select all ${rows.length}`}
        </button>
      )}
      <div className="max-h-72 overflow-y-auto rounded-xl border border-line p-1">
        {rows.length === 0 && <p className="p-4 text-center text-[14px] text-muted">{!q.trim() && emptyHint ? emptyHint : "Nobody to add."}</p>}
        {rows.map((p) => (
          <label key={p.userId} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[14px] hover:bg-cream">
            <input type="checkbox" className="size-4 accent-ink" checked={picked.includes(p.userId)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, p.userId] : picked.filter((x) => x !== p.userId))} />
            <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-muted">{p.email}</span></span>
          </label>
        ))}
      </div>
      {err && <div className="mt-2"><ErrorNote>{err}</ErrorNote></div>}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button disabled={!picked.length} loading={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { await onPick(picked); onClose(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{cta}{picked.length ? ` (${picked.length})` : ""}</Button>
      </div>
    </Modal>
  );
}

function Students({ data, onChange }: { data: Detail; onChange: () => void }) {
  const [enrolling, setEnrolling] = useState(false);
  const id = data.course.id;
  const headDepartment = useApi<{ department: string | null }>("/api/institution/overview").data?.department ?? null;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
        <p className="min-w-0 basis-full text-[13px] text-muted sm:flex-1 sm:basis-0">Students join with the course code, or you can enrol students already at your institution.</p>
        <Button icon={<UserPlus className="size-4" />} onClick={() => setEnrolling(true)}>Enrol students</Button>
      </div>
      {data.students.length === 0 ? (
        <div className="p-6"><EmptyState icon={<Users className="size-6" />} title="No students yet">Share the course code or enrol students.</EmptyState></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[14px]">
            <thead className="bg-cream/60 text-[12px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Student</th>
                <th className="px-4 py-2.5 font-semibold">Joined</th>
                <th className="px-4 py-2.5 font-semibold">Last active</th>
                <th className="px-4 py-2.5 text-right font-semibold">Materials opened</th>
                <th className="px-4 py-2.5 text-right font-semibold">Exam average</th>
                <th className="px-4 py-2.5 text-right font-semibold">Mastery</th>
                <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.students.map((s) => (
                <tr key={s.userId}>
                  <td className="px-4 py-3">
                    <Link href={`/institution/students/${s.userId}`} className="font-semibold hover:underline">{s.name}</Link>
                    <div className="text-[12px] text-muted">{s.email}{s.status && s.status !== "active" ? ` · ${s.status}` : ""}</div>
                  </td>
                  <td className="px-4 py-3 text-muted">{fmtDate(s.joinedAt)}</td>
                  <td className="px-4 py-3">{ago(s.lastActive)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.materialsOpened}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(s.avgScore)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(s.mastery)}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-coral/10 hover:text-coral" aria-label={`Remove ${s.name} from the course`}
                      onClick={async () => {
                        if (!confirm(`Remove ${s.name} from ${data.course.name}? They stay at your institution.`)) return;
                        await api(`/api/institution/courses/${id}/students/${s.userId}`, { method: "DELETE" });
                        onChange();
                      }}><Trash2 className="size-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {enrolling && <PeoplePicker title="Enrol students" people={data.enrollable} cta="Enrol" onClose={() => setEnrolling(false)}
        emptyHint={headDepartment ? `Only students already in ${headDepartment} courses are listed. Invite new students with the course code.` : undefined}
        onPick={async (ids) => { await api(`/api/institution/courses/${id}/students`, { method: "POST", body: { userIds: ids } }); onChange(); }} />}
    </Card>
  );
}

function Groups({ data, onChange }: { data: Detail; onChange: () => void }) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Detail["groups"][number] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const id = data.course.id;
  const students: Person[] = data.students;
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form className="flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault(); setErr(null);
          try { await api(`/api/institution/courses/${id}/groups`, { method: "POST", body: { name } }); setName(""); onChange(); } catch (er) { setErr((er as Error).message); }
        }}>
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="New group, e.g. Lab group A" aria-label="Group name" className="min-w-56 flex-1" />
          <Button type="submit">Add group</Button>
        </form>
        <p className="mt-2 text-[13px] text-muted">Groups let you publish material to some students only, such as a tutorial group or a stream.</p>
        {err && <div className="mt-2"><ErrorNote>{err}</ErrorNote></div>}
      </Card>
      {data.groups.length === 0 ? null : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.groups.map((g) => (
            <Card key={g.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{g.name}</div>
                  <div className="text-[13px] text-muted">{g.memberIds.length} student{g.memberIds.length === 1 ? "" : "s"}</div>
                </div>
                <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-coral/10 hover:text-coral" aria-label={`Delete ${g.name}`}
                  onClick={async () => {
                    if (!confirm(`Delete ${g.name}? Material shown only to this group goes back to draft.`)) return;
                    await api(`/api/institution/courses/${id}/groups/${g.id}`, { method: "DELETE" });
                    onChange();
                  }}><Trash2 className="size-4" /></button>
              </div>
              <p className="mt-2 line-clamp-2 text-[13px]">{students.filter((s) => g.memberIds.includes(s.userId)).map((s) => s.name).join(", ") || <span className="text-muted">No one yet</span>}</p>
              <Button size="sm" variant="outline" className="mt-3" onClick={() => setEditing(g)}>Choose students</Button>
            </Card>
          ))}
        </div>
      )}
      {editing && <GroupMembers group={editing} students={students} courseId={id} onClose={() => setEditing(null)} onSaved={onChange} />}
    </div>
  );
}

function GroupMembers({ group, students, courseId, onClose, onSaved }: { group: Detail["groups"][number]; students: Person[]; courseId: string; onClose: () => void; onSaved: () => void }) {
  const [picked, setPicked] = useState<string[]>(group.memberIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Students in ${group.name}`}>
      <div className="max-h-80 overflow-y-auto rounded-xl border border-line p-1">
        {students.length === 0 && <p className="p-4 text-center text-[14px] text-muted">Enrol students in the course first.</p>}
        {students.map((s) => (
          <label key={s.userId} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[14px] hover:bg-cream">
            <input type="checkbox" className="size-4 accent-ink" checked={picked.includes(s.userId)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, s.userId] : picked.filter((x) => x !== s.userId))} />
            {s.name}
          </label>
        ))}
      </div>
      {err && <div className="mt-2"><ErrorNote>{err}</ErrorNote></div>}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button loading={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { await api(`/api/institution/courses/${courseId}/groups/${group.id}`, { method: "PATCH", body: { memberIds: picked } }); onSaved(); onClose(); }
          catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>Save ({picked.length})</Button>
      </div>
    </Modal>
  );
}

function Staff({ data, onChange }: { data: Detail; onChange: () => void }) {
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<"lecturer" | "contributor">("lecturer");
  const [err, setErr] = useState<string | null>(null);
  const id = data.course.id;
  const chosen = data.assignable.find((p) => p.userId === userId);
  return (
    <Card className="overflow-hidden">
      {data.canAdminister && (
        <form className="flex flex-wrap items-center gap-2 border-b border-line p-3" onSubmit={async (e) => {
          e.preventDefault(); setErr(null);
          try { await api(`/api/institution/courses/${id}/staff`, { method: "POST", body: { userId, role } }); setUserId(""); onChange(); } catch (er) { setErr((er as Error).message); }
        }}>
          <select required value={userId} onChange={(e) => { setUserId(e.target.value); if (data.assignable.find((p) => p.userId === e.target.value)?.role === "contributor") setRole("contributor"); }}
            aria-label="Staff member" className="h-10 min-w-56 flex-1 rounded-xl border border-line bg-paper px-3 text-[14px]">
            <option value="">Add a staff member…</option>
            {data.assignable.map((p) => <option key={p.userId} value={p.userId}>{p.name} ({p.email})</option>)}
          </select>
          <select value={role} onChange={(e) => setRole(e.target.value as "lecturer")} aria-label="Course role" className="h-10 rounded-xl border border-line bg-paper px-3 text-[14px]">
            <option value="lecturer" disabled={chosen?.role === "contributor"}>Teacher</option>
            <option value="contributor">Material contributor</option>
          </select>
          <Button type="submit" disabled={!userId}>Add</Button>
          {err && <div className="w-full"><ErrorNote>{err}</ErrorNote></div>}
        </form>
      )}
      <ul className="divide-y divide-line">
        {data.staff.length === 0 && <li className="p-6 text-center text-[14px] text-muted">No teachers assigned yet.</li>}
        {data.staff.map((s) => (
          <li key={s.userId} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{s.name}</div>
              <div className="text-[12px] text-muted">{s.email}</div>
            </div>
            <Badge tone={s.role === "lecturer" ? "sage" : "lime"}>{s.role === "lecturer" ? "Teacher" : "Material contributor"}</Badge>
            {data.canAdminister && (
              <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-coral/10 hover:text-coral" aria-label={`Remove ${s.name} from the course`}
                onClick={async () => {
                  if (!confirm(`Remove ${s.name} from this course?`)) return;
                  await api(`/api/institution/courses/${id}/staff/${s.userId}`, { method: "DELETE" });
                  onChange();
                }}><Trash2 className="size-4" /></button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
