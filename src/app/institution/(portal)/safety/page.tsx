"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useOverview } from "@/lib/client/institution";
import { PageHeader } from "@/components/institution/Shell";
import { SafetyFlags } from "@/components/institution/Safety";
import { ErrorNote, Spinner } from "@/components/ui";

function SafetyPage() {
  const params = useSearchParams();
  const { data: ov } = useOverview();
  if (!ov) return <Spinner />;
  if (!ov.permissions.safety) return <ErrorNote>Only the institution&apos;s safety contacts, owners and admins can see safety flags.</ErrorNote>;
  return (
    <div className="mx-auto max-w-4xl animate-fade-in">
      <PageHeader
        title="Safety"
        description="Messages to the tutor that were worrying. Students saw a kind reply with free help numbers, not an AI answer. Open a flag to see what was written, then record what you did."
      />
      <SafetyFlags initialFlag={params.get("flag")} />
    </div>
  );
}

export default function Page() {
  return <Suspense><SafetyPage /></Suspense>;
}
