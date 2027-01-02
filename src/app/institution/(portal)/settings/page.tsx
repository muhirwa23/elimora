"use client";
import { useState } from "react";
import { mutate as globalMutate } from "swr";
import { Building2 } from "lucide-react";
import { api, useApi } from "@/lib/client/api";
import { useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { CardHead, ProviderCard } from "@/components/settings-cards";
import { SafetyContactsCard } from "@/components/institution/Safety";
import { Button, Card, ErrorNote, Input, Label, Spinner } from "@/components/ui";

const KIND: Record<string, string> = { university: "University", school: "Secondary school", organisation: "Training organisation", programme: "Learning programme" };

function ProfileCard() {
  const { data, mutate } = useApi<{ institution: { name: string; kind: string; slug: string; createdAt: string } }>("/api/institution/settings");
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data) return <Card className="p-5"><Spinner /></Card>;
  const value = name ?? data.institution.name;
  return (
    <Card className="p-5 sm:p-6">
      <CardHead icon={<Building2 className="size-5" />} title="Institution">{KIND[data.institution.kind] ?? data.institution.kind}</CardHead>
      <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
        e.preventDefault();
        if (value.trim().length < 2) return setError("Add the institution's name.");
        setBusy(true); setError(null); setMsg(null);
        try {
          await api("/api/institution/settings", { method: "PATCH", body: { name: value.trim() } });
          await Promise.all([mutate(), globalMutate("/api/institution/overview")]);
          setMsg("Saved.");
        } catch (err) { setError((err as Error).message); }
        setBusy(false);
      }}>
        <label className="block min-w-56 flex-1"><Label>Name shown to staff and learners</Label><Input value={value} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
        <Button type="submit" variant="outline" loading={busy} disabled={value.trim() === data.institution.name}>Save</Button>
      </form>
      <ErrorNote>{error}</ErrorNote>
      {msg && <p className="mt-2 text-[13px] text-moss" role="status">{msg}</p>}
    </Card>
  );
}

export default function SettingsPage() {
  const { data: ov } = useOverview();
  if (!ov) return <Spinner />;
  if (!ov.permissions.settings) return <ErrorNote>Only owners and institution admins can change settings.</ErrorNote>;
  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-5">
      <PageHeader title="Settings" description="Your institution's details and the AI model its courses use." />
      <ProfileCard />
      <SafetyContactsCard />
      <ProviderCard />
    </div>
  );
}
