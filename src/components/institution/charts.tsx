import type { ReactNode } from "react";
import { cn } from "@/components/ui";

/** A big number with a label and an optional note; tone highlights something that needs attention. */
export function Stat({ label, value, note, tone, href }: { label: string; value: ReactNode; note?: ReactNode; tone?: "warn" | "good"; href?: string }) {
  const body = (
    <>
      <div className="text-[13px] font-semibold text-muted">{label}</div>
      <div className="mt-1 font-display text-[24px] sm:text-[30px] font-extrabold leading-none tracking-tight">{value}</div>
      {note && <div className={cn("mt-2 text-[12px]", tone === "warn" ? "text-[#9a5a1d]" : tone === "good" ? "text-moss" : "text-muted")}>{note}</div>}
    </>
  );
  const cls = "block rounded-[var(--radius-card)] border border-line bg-paper p-4 shadow-[var(--shadow-soft)]";
  return href ? <a href={href} className={cn(cls, "transition hover:border-ink/30")}>{body}</a> : <div className={cls}>{body}</div>;
}

/** Weekly bars for one or two series. Includes a visually hidden table for screen readers. */
export function WeeklyBars({ title, rows, series }: {
  title: string;
  rows: { week: string; [k: string]: number | string }[];
  series: { key: string; label: string; className: string }[];
}) {
  const max = Math.max(1, ...rows.flatMap((r) => series.map((s) => Number(r[s.key]) || 0)));
  const label = (w: string) => new Date(w).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[15px] font-bold">{title}</span>
        <span className="flex gap-3 text-[12px] text-muted">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-sm", s.className)} />{s.label}</span>
          ))}
        </span>
      </figcaption>
      <div className="flex h-40 items-end gap-2" aria-hidden>
        {rows.map((r) => (
          <div key={r.week} className="flex h-full flex-1 flex-col justify-end">
            <div className="flex flex-1 items-end justify-center gap-1">
              {series.map((s) => {
                const v = Number(r[s.key]) || 0;
                return (
                  <div key={s.key} className="group relative flex w-full max-w-5 flex-col items-center justify-end" style={{ height: "100%" }}>
                    <span className="mb-1 text-[10px] font-semibold text-ink-3 opacity-0 group-hover:opacity-100">{v}</span>
                    <div className={cn("w-full rounded-t-md", s.className)} style={{ height: `${Math.max(v ? 4 : 1, (v / max) * 100)}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="mt-1.5 text-center text-[10px] text-muted">{label(r.week)}</div>
          </div>
        ))}
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead><tr><th>Week starting</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.week}><td>{label(r.week)}</td>{series.map((s) => <td key={s.key}>{r[s.key]}</td>)}</tr>)}</tbody>
      </table>
    </figure>
  );
}

export function Meter({ value, max, className }: { value: number; max: number; className?: string }) {
  const p = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={cn("h-2.5 overflow-hidden rounded-full bg-sage", className)} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div className={cn("h-full rounded-full", p >= 90 ? "bg-coral" : p >= 75 ? "bg-amber" : "bg-moss")} style={{ width: `${p}%` }} />
    </div>
  );
}
