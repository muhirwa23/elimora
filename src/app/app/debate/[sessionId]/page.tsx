"use client";
import { useParams } from "next/navigation";
import { useApi } from "@/lib/client/api";
import { EmptyState, Spinner } from "@/components/ui";
import { DebatePage } from "@/components/debate/DebatePage";
import type { SessionResponse } from "@/components/debate/types";

export default function DebateSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const { data, error } = useApi<SessionResponse>(`/api/debate/${sessionId}`);
  if (error) return <div className="mx-auto max-w-xl px-4 py-16"><EmptyState title="Couldn't open this debate">{error.message ?? "It may have been removed."}</EmptyState></div>;
  if (!data) return <div className="grid min-h-[50vh] place-items-center"><Spinner /></div>;
  return <DebatePage key={data.session.id} initial={data} />;
}
