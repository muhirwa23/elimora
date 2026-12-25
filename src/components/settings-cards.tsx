"use client";
import { useState, type ReactNode } from "react";
import { mutate as globalMutate } from "swr";
import { Check, Cpu, Plus, Trash2 } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { Button, Card, cn, ErrorNote, Input, Label, Modal, Segmented, Spinner } from "@/components/ui";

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

export interface Member {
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

type PresetId = "gemini" | "deepseek" | "openrouter" | "custom";

const PRESETS: Record<Exclude<PresetId, "custom">, { name: string; baseUrl: string; models: ModelRow[]; defaultModel: string }> = {
  gemini: {
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: [
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
    ],
    defaultModel: "gemini-3.8-flash",
  },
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
  if (u === PRESETS.gemini.baseUrl) return "gemini";
  if (u === PRESETS.deepseek.baseUrl) return "deepseek";
  if (u === PRESETS.openrouter.baseUrl) return "openrouter";
  return "custom";
}

export function CardHead({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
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

export function ProviderCard() {
  const { data, mutate } = useApi<{ provider: SavedProvider | null; serverDefault?: { name: string; model: string } | null }>("/api/admin/provider");
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<Cpu className="size-5" />} title="AI model">
        Algojua works with any provider that offers an OpenAI-compatible API, so you choose the model and pay the provider directly.
      </CardHead>
      {data && !data.provider && data.serverDefault && (
        <p className="mb-4 flex items-center gap-2 rounded-xl bg-mint/30 px-3.5 py-2.5 text-[13px]">
          <Check className="size-4 shrink-0 text-moss" />
          Using the server&apos;s {data.serverDefault.name} model ({data.serverDefault.model}). Add your own key below only if your school wants a different one.
        </p>
      )}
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
            { value: "gemini", label: "Google Gemini" },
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

export function ConsentModal({ student, onClose, onDone }: { student: Member; onClose: () => void; onDone: () => void }) {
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

