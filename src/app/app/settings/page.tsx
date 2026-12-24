"use client";
import { useState, type ReactNode } from "react";
import { mutate as globalMutate } from "swr";
import { Check, Copy, Cpu, KeyRound, Plus, ShieldCheck, Trash2, UserRound, Users } from "lucide-react";
import { api, useApi, useMe, type Me } from "@/lib/client/api";
import { Badge, Button, Card, cn, ErrorNote, Input, Label, Modal, Segmented, Spinner } from "@/components/ui";

interface ModelRow {
  id: string;
  label: string;
}

interface SavedProvider {
  id: string;
  name: string;
  baseUrl: string;
  models: ModelRow[];
  defaultModel: string;
  embeddingModel: string | null;
  keyHint: string;
}

interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "coordinator" | "course_admin" | "teacher" | "contributor" | "student";
  birthYear: number | null;
  needsGuardianConsent: boolean;
  guardianConsentAt: string | null;
  createdAt: string;
}

interface MembersData {
  members: Member[];
  usage: { promptTokens: number | string; completionTokens: number | string; calls: number } | null;
}

type PresetId = "deepseek" | "openrouter" | "custom";

const PRESETS: Record<Exclude<PresetId, "custom">, { name: string; baseUrl: string; models: ModelRow[]; defaultModel: string }> = {
  deepseek: {
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    models: [
      { id: "deepseek-chat", label: "DeepSeek V3" },
      { id: "deepseek-reasoner", label: "DeepSeek R1" },
    ],
    defaultModel: "deepseek-chat",
  },
  openrouter: {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      { id: "deepseek/deepseek-chat", label: "DeepSeek V3" },
      { id: "google/gemini-flash-1.5", label: "Gemini Flash" },
    ],
    defaultModel: "deepseek/deepseek-chat",
  },
};

function presetFor(baseUrl: string): PresetId {
  const u = baseUrl.replace(/\/$/, "");
  if (u === PRESETS.deepseek.baseUrl) return "deepseek";
  if (u === PRESETS.openrouter.baseUrl) return "openrouter";
  return "custom";
}

function CardHead({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sage text-moss">{icon}</span>
      <div>
        <h2 className="text-[17px] font-extrabold">{title}</h2>
        {children && <p className="mt-0.5 text-[13px] text-muted">{children}</p>}
      </div>
    </div>
  );
}

const ROLE_LABEL: Record<Member["role"], string> = {
  owner: "Owner", admin: "Admin", coordinator: "Coordinator", course_admin: "Course admin",
  teacher: "Teacher", contributor: "Contributor", student: "Student",
};

const ACCESS_LABEL: Record<string, string> = {
  owner: "Created the institution", invitation: "Invited", org_code: "Joined with a code",
  sponsored_code: "Sponsored place", admin_created: "Added by the institution",
};

function AccountCard({ me }: { me: Me }) {
  const [name, setName] = useState(me.user.name);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<UserRound className="size-5" />} title="Your account">
        Signed in as {me.user.email}. {me.user.plan === "free" ? "You're on the free personal plan." : null}
      </CardHead>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim().length < 2) return setError("Add your name.");
          setSaving(true);
          setError(null);
          try {
            await api("/api/auth/update-user", { body: { name: name.trim() } });
            await globalMutate("/api/me");
            setSaved(true);
          } catch (err) {
            setError((err as Error).message);
          }
          setSaving(false);
        }}
      >
        <label className="block min-w-48 flex-1">
          <Label>Name</Label>
          <Input value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} maxLength={80} autoComplete="name" />
        </label>
        <Button type="submit" variant="outline" loading={saving} disabled={name.trim() === me.user.name}>{saved ? "Saved" : "Save"}</Button>
      </form>
      <ErrorNote>{error}</ErrorNote>
      <h3 className="mb-2 mt-5 text-[13px] font-bold text-ink-3">Institutions</h3>
      {me.memberships.length === 0 ? (
        <p className="rounded-xl bg-cream/80 px-3.5 py-3 text-[14px] text-muted">You study on your own. Join a school, university or sponsored programme with a code from your home page.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
          {me.memberships.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-3">
              <div className="min-w-0 flex-1 basis-48">
                <div className="truncate text-[14px] font-semibold">{m.institutionName}</div>
                <div className="truncate text-[12px] text-muted">{m.roleLabel} · {ACCESS_LABEL[m.accessSource] ?? m.accessSource}</div>
              </div>
              {m.status === "active" ? <Badge tone="mint">Active</Badge> : <Badge tone="amber">{m.status === "institution_suspended" ? "Institution paused" : m.status === "suspended" ? "Suspended" : "Closed"}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PasswordCard() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<KeyRound className="size-5" />} title="Password">Changing it signs you out on your other devices.</CardHead>
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next.length < 8) return setMsg({ ok: false, text: "Use at least 8 characters for the new password." });
          setBusy(true);
          setMsg(null);
          try {
            await api("/api/auth/change-password", { body: { currentPassword: current, newPassword: next, revokeOtherSessions: true } });
            setCurrent("");
            setNext("");
            setMsg({ ok: true, text: "Password changed." });
          } catch (err) {
            const t = (err as Error).message;
            setMsg({ ok: false, text: /invalid password/i.test(t) ? "Your current password isn't right." : t });
          }
          setBusy(false);
        }}
      >
        <label className="block">
          <Label>Current password</Label>
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label className="block">
          <Label>New password</Label>
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <Button type="submit" variant="outline" loading={busy}>Change</Button>
      </form>
      {msg && <p className={cn("mt-3 rounded-xl px-3 py-2 text-sm", msg.ok ? "bg-mint/40 text-ink" : "bg-coral/10 text-coral")} role="status">{msg.text}</p>}
    </Card>
  );
}

function ProviderCard() {
  const { data, mutate } = useApi<{ provider: SavedProvider | null }>("/api/admin/provider");
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<Cpu className="size-5" />} title="AI model">
        Elimora works with any provider that offers an OpenAI-compatible API, so you choose the model and pay the provider directly.
      </CardHead>
      {!data ? (
        <Spinner />
      ) : (
        <ProviderForm
          saved={data.provider}
          onChange={async () => {
            await mutate();
            await globalMutate("/api/me");
          }}
        />
      )}
    </Card>
  );
}

function ProviderForm({ saved, onChange }: { saved: SavedProvider | null; onChange: () => Promise<void> }) {
  const [preset, setPreset] = useState<PresetId>(saved ? presetFor(saved.baseUrl) : "deepseek");
  const [name, setName] = useState(saved?.name ?? PRESETS.deepseek.name);
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? PRESETS.deepseek.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<ModelRow[]>(saved?.models?.length ? saved.models : PRESETS.deepseek.models);
  const [defaultModel, setDefaultModel] = useState(saved?.defaultModel ?? PRESETS.deepseek.defaultModel);
  const [embeddingModel, setEmbeddingModel] = useState(saved?.embeddingModel ?? "");
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  function pickPreset(p: PresetId) {
    setPreset(p);
    setResult(null);
    if (p === "custom") {
      const keep = saved && presetFor(saved.baseUrl) === "custom";
      setName(keep ? saved.name : "");
      setBaseUrl(keep ? saved.baseUrl : "");
      setModels(keep && saved.models.length ? saved.models : [{ id: "", label: "" }]);
      setDefaultModel(keep ? saved.defaultModel : "");
      return;
    }
    const v = PRESETS[p];
    setName(v.name);
    setBaseUrl(v.baseUrl);
    setModels(v.models);
    setDefaultModel(v.defaultModel);
  }

  const cleanModels = models.map((m) => ({ id: m.id.trim(), label: m.label.trim() || m.id.trim() })).filter((m) => m.id);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);
    if (!name.trim()) return setError("Give the provider a name.");
    if (!/^https?:\/\/\S+$/.test(baseUrl.trim())) return setError("Enter the provider's API address, starting with https://");
    if (!saved && apiKey.trim().length < 8) return setError("Paste the API key from your provider.");
    if (!cleanModels.length) return setError("Add at least one model.");
    const def = cleanModels.some((m) => m.id === defaultModel) ? defaultModel : cleanModels[0].id;
    setBusy("save");
    setError(null);
    try {
      await api("/api/admin/provider", {
        method: "PUT",
        body: {
          name: name.trim(),
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          models: cleanModels,
          defaultModel: def,
          embeddingModel: embeddingModel.trim() || null,
        },
      });
      setApiKey("");
      await onChange();
      setResult({ ok: true, message: "Saved. Use “Test connection” to check it works." });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    setError(null);
    setResult(null);
    try {
      setResult(await api<{ ok: boolean; message: string }>("/api/admin/provider/test", { method: "POST" }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm("Remove this AI provider? The tutor, lessons and exams stop working until you add one again.")) return;
    setBusy("remove");
    setError(null);
    try {
      await api("/api/admin/provider", { method: "DELETE" });
      await onChange();
      setResult({ ok: true, message: "Removed. Add a provider again whenever you're ready." });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4">
      {saved && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-mint/30 px-3.5 py-2.5 text-[13px]">
          <Check className="size-4 text-moss" />
          Connected to <b>{saved.name}</b> · key {saved.keyHint}
        </div>
      )}
      <div>
        <Label>Provider</Label>
        <Segmented<PresetId>
          value={preset}
          onChange={pickPreset}
          options={[
            { value: "deepseek", label: "DeepSeek" },
            { value: "openrouter", label: "OpenRouter" },
            { value: "custom", label: "Custom" },
          ]}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <Label>Name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Our provider" />
        </label>
        <label className="block">
          <Label>Base URL</Label>
          <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" inputMode="url" spellCheck={false} />
        </label>
      </div>
      <label className="block">
        <Label hint={saved ? "leave empty to keep the saved key" : undefined}>API key</Label>
        <Input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={saved ? `Saved (${saved.keyHint})` : "Paste the key from your provider"}
          autoComplete="off"
          spellCheck={false}
        />
        <p className="mt-1 text-[12px] text-muted">The key is stored encrypted and is never shown again.</p>
      </label>

      <div>
        <Label hint="model id and the name people see">Models</Label>
        <div className="space-y-2">
          {models.map((m, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="radio"
                name="default-model"
                aria-label={`Use ${m.label || m.id || "this model"} by default`}
                checked={defaultModel === m.id && m.id !== ""}
                onChange={() => setDefaultModel(m.id)}
                className="size-4 shrink-0 accent-[#4f784f]"
              />
              <Input
                value={m.id}
                onChange={(e) => {
                  const id = e.target.value;
                  setModels((rows) => rows.map((r, j) => (j === i ? { ...r, id } : r)));
                  if (defaultModel === m.id) setDefaultModel(id);
                }}
                placeholder="model-id"
                aria-label="Model id"
                spellCheck={false}
                className="h-10 min-w-0 flex-[3] font-mono text-[13px]"
              />
              <Input
                value={m.label}
                onChange={(e) => {
                  const label = e.target.value;
                  setModels((rows) => rows.map((r, j) => (j === i ? { ...r, label } : r)));
                }}
                placeholder="Label"
                aria-label="Model label"
                className="h-10 min-w-0 flex-[2]"
              />
              <button
                type="button"
                className="rounded-lg p-2 text-muted hover:bg-coral/10 hover:text-coral disabled:opacity-40"
                onClick={() => setModels((rows) => rows.filter((_, j) => j !== i))}
                disabled={models.length <= 1}
                aria-label="Remove model"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setModels((rows) => [...rows, { id: "", label: "" }])} disabled={models.length >= 12} icon={<Plus className="size-4" />}>
            Add model
          </Button>
          <span className="text-[12px] text-muted">The selected circle is the default model.</span>
        </div>
      </div>

      <label className="block">
        <Label hint="optional">Embedding model</Label>
        <Input value={embeddingModel} onChange={(e) => setEmbeddingModel(e.target.value)} placeholder="e.g. text-embedding-3-small" spellCheck={false} className="font-mono text-[13px]" />
        <p className="mt-1 text-[12px] text-muted">Makes search through class notes smarter. Leave it empty if your provider doesn&apos;t offer one (DeepSeek doesn&apos;t).</p>
      </label>

      <ErrorNote>{error}</ErrorNote>
      {result && (
        <p className={cn("rounded-xl px-3 py-2 text-sm", result.ok ? "bg-mint/40 text-ink" : "bg-coral/10 text-coral")} role="status">
          {result.message}
        </p>
      )}

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button type="submit" loading={busy === "save"} disabled={busy !== null && busy !== "save"}>
          Save
        </Button>
        {saved && (
          <>
            <Button type="button" variant="outline" onClick={test} loading={busy === "test"} disabled={busy !== null && busy !== "test"}>
              Test connection
            </Button>
            <Button type="button" variant="ghost" className="text-coral hover:bg-coral/10" onClick={remove} loading={busy === "remove"} disabled={busy !== null && busy !== "remove"}>
              Remove
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

function ConsentModal({ student, onClose, onDone }: { student: Member; onClose: () => void; onDone: () => void }) {
  const [guardianName, setGuardianName] = useState("");
  const [guardianContact, setGuardianContact] = useState("");
  const [method, setMethod] = useState("Signed paper form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (guardianName.trim().length < 2) return setError("Add the parent's or guardian's name.");
    if (guardianContact.trim().length < 4) return setError("Add a phone number or email for them.");
    if (method.trim().length < 3) return setError("Say how consent was given.");
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/consent", { body: { userId: student.userId, guardianName: guardianName.trim(), guardianContact: guardianContact.trim(), method: method.trim() } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title="Record a parent's consent">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-[14px] text-muted">
          For <b className="text-ink">{student.name}</b>. Record this only after a parent or guardian has agreed. The AI tutor opens for the student once it&apos;s saved.
        </p>
        <label className="block">
          <Label>Parent or guardian&apos;s name</Label>
          <Input value={guardianName} onChange={(e) => setGuardianName(e.target.value)} maxLength={120} autoFocus />
        </label>
        <label className="block">
          <Label>Phone or email</Label>
          <Input value={guardianContact} onChange={(e) => setGuardianContact(e.target.value)} maxLength={160} placeholder="+250…" />
        </label>
        <label className="block">
          <Label>How they agreed</Label>
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-[15px] outline-none focus:border-moss focus:ring-4 focus:ring-lime/40"
          >
            <option>Signed paper form</option>
            <option>Email from the parent</option>
            <option>In person at the school</option>
            <option>Phone call, noted by staff</option>
          </select>
        </label>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" loading={busy} className="w-full">
          Save consent
        </Button>
      </form>
    </Modal>
  );
}

function PeopleCard() {
  const { data, error, mutate } = useApi<MembersData>("/api/institution/members");
  const [filter, setFilter] = useState<"all" | "staff" | "students" | "consent">("all");
  const [query, setQuery] = useState("");
  const [consentFor, setConsentFor] = useState<Member | null>(null);

  const waiting = data?.members.filter((m) => m.needsGuardianConsent && !m.guardianConsentAt) ?? [];
  const shown = (data?.members ?? []).filter((m) => {
    if (filter === "staff" && m.role === "student") return false;
    if (filter === "students" && m.role !== "student") return false;
    if (filter === "consent" && !(m.needsGuardianConsent && !m.guardianConsentAt)) return false;
    const q = query.trim().toLowerCase();
    return !q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
  });
  const fmt = (n: number | string) => Number(n).toLocaleString();

  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<Users className="size-5" />} title="People">
        Everyone at your institution. Students under 16 need a parent&apos;s consent before the AI tutor opens.
      </CardHead>
      {error && <ErrorNote>{error.message}</ErrorNote>}
      {!data ? (
        !error && <Spinner />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-2">
            {[
              ["AI requests", fmt(data.usage?.calls ?? 0)],
              ["Tokens in", fmt(data.usage?.promptTokens ?? 0)],
              ["Tokens out", fmt(data.usage?.completionTokens ?? 0)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-cream/80 px-3 py-2.5">
                <div className="font-display text-[18px] font-extrabold leading-tight">{v}</div>
                <div className="text-[11px] text-muted">{k} · 30 days</div>
              </div>
            ))}
          </div>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="overflow-x-auto">
              <Segmented<"all" | "staff" | "students" | "consent">
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "All" },
                  { value: "staff", label: "Staff" },
                  { value: "students", label: "Students" },
                  { value: "consent", label: `Consent needed${waiting.length ? ` (${waiting.length})` : ""}` },
                ]}
              />
            </div>
            {data.members.length > 8 && (
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or email" className="h-9 sm:w-56" aria-label="Search people" />
            )}
          </div>
          {shown.length === 0 ? (
            <p className="rounded-xl bg-cream/70 px-4 py-5 text-center text-[14px] text-muted">{filter === "consent" ? "No one is waiting for consent." : "No one here yet."}</p>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {shown.map((m) => {
                const needs = m.needsGuardianConsent && !m.guardianConsentAt;
                return (
                  <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-3">
                    <div className="min-w-0 flex-1 basis-48">
                      <div className="truncate text-[14px] font-semibold">{m.name}</div>
                      <div className="truncate text-[12px] text-muted">{m.email}</div>
                    </div>
                    <Badge tone={m.role === "owner" || m.role === "admin" ? "ink" : m.role === "student" ? "sage" : "lime"}>{ROLE_LABEL[m.role]}</Badge>
                    {m.role === "student" && (
                      <span className="flex items-center gap-2">
                        {needs ? (
                          <>
                            <Badge tone="amber">Consent needed</Badge>
                            <Button size="sm" variant="outline" onClick={() => setConsentFor(m)}>
                              Record consent
                            </Button>
                          </>
                        ) : m.guardianConsentAt ? (
                          <Badge tone="mint">Consent recorded {new Date(m.guardianConsentAt).toLocaleDateString()}</Badge>
                        ) : (
                          <span className="text-[12px] text-muted">16 or older</span>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {consentFor && (
        <ConsentModal
          student={consentFor}
          onClose={() => setConsentFor(null)}
          onDone={() => {
            setConsentFor(null);
            void mutate();
          }}
        />
      )}
    </Card>
  );
}

function PrivacyCard() {
  const points = [
    "Your data is stored on your school's Elimora server.",
    "Student names are not sent to the AI model, only the question and the class notes it needs.",
    "Parents' consent is recorded for students under 16 before they use the AI tutor.",
  ];
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<ShieldCheck className="size-5" />} title="Data and privacy" />
      <ul className="space-y-2">
        {points.map((p) => (
          <li key={p} className="flex gap-2.5 text-[14px]">
            <Check className="mt-0.5 size-4 shrink-0 text-moss" />
            {p}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function SettingsPage() {
  const { data: me } = useMe();
  if (!me) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  const admin = me.user.role === "admin";
  const institution = me.institution.kind !== "personal";
  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-5">
      <header className="mb-2">
        <h1 className="text-[28px] font-extrabold">{admin ? "Settings" : "Account"}</h1>
        {admin && institution && <p className="text-[14px] text-muted">Manage {me.institution.name}: the AI model, staff and students.</p>}
      </header>
      <AccountCard me={me} />
      <PasswordCard />
      {admin && <ProviderCard />}
      {admin && institution && <PeopleCard />}
      <PrivacyCard />
    </div>
  );
}
