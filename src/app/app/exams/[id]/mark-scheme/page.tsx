"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { useApi } from "@/lib/client/api";
import { Button, EmptyState, Spinner } from "@/components/ui";
import { MarkSchemeTable, type MarkSchemeData } from "@/components/exams/MarkScheme";

/** A printable mark scheme: lecturers at any time, students after handing in (mock exams: after the time is up). */
export default function MarkSchemePage() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useApi<MarkSchemeData>(`/api/exams/${id}/mark-scheme`);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      {/* Printing shows only the mark scheme, without the app's menus. */}
      <style>{`@media print {
        body * { visibility: hidden !important; }
        #mark-scheme, #mark-scheme * { visibility: visible !important; }
        #mark-scheme { position: absolute; left: 0; top: 0; width: 100%; padding: 0 12mm; }
        .mark-row { break-inside: avoid; border-color: #999 !important; }
      }`}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={`/app/exams/${id}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg py-1 text-[13px] font-semibold text-muted hover:text-ink">
          <ArrowLeft className="size-4" /> Back to the exam
        </Link>
        {data && (
          <Button variant="outline" className="min-h-11" icon={<Printer className="size-4" />} onClick={() => window.print()}>
            Print
          </Button>
        )}
      </div>
      {error ? (
        <EmptyState title="The mark scheme isn't open">{error.message}</EmptyState>
      ) : !data ? (
        <div className="grid min-h-[40vh] place-items-center">
          <Spinner />
        </div>
      ) : (
        <section id="mark-scheme" aria-labelledby="ms-heading" className="grid gap-4">
          <header>
            <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">Mark scheme</p>
            <h1 id="ms-heading" className="text-[26px] font-extrabold leading-tight">
              {data.title}
            </h1>
            <p className="mt-1 text-[13px] text-muted">
              {data.rows.length} {data.rows.length === 1 ? "question" : "questions"} · {data.total} marks
            </p>
          </header>
          <MarkSchemeTable data={data} />
        </section>
      )}
    </div>
  );
}
