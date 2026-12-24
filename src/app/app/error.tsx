"use client";
import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 grid size-12 place-items-center rounded-full bg-amber/20 text-[#8a5322]">!</div>
      <h1 className="text-xl font-bold">Something on this page went wrong</h1>
      <p className="mt-2 text-sm text-muted">Your work is saved. Try again, and if it keeps happening, go back home and reopen the page.</p>
      <div className="mt-5 flex gap-2">
        <button onClick={reset} className="inline-flex h-10 items-center gap-2 rounded-xl bg-ink px-4 text-sm font-semibold text-paper">
          <RotateCcw className="size-4" /> Try again
        </button>
        <Link href="/app" className="inline-flex h-10 items-center rounded-xl border border-line px-4 text-sm font-semibold">
          Home
        </Link>
      </div>
    </div>
  );
}
