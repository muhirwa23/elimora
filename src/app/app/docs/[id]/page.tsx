"use client";
import { Suspense } from "react";
import { useParams } from "next/navigation";
import { Spinner } from "@/components/ui";
import { Workspace } from "@/components/workspace/Workspace";

export default function DocumentPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <Suspense
      fallback={
        <div className="grid h-[calc(100dvh-3.5rem)] place-items-center lg:h-dvh">
          <Spinner />
        </div>
      }
    >
      <Workspace key={id} id={id} />
    </Suspense>
  );
}
