"use client";
import { useMemo, useState } from "react";
import { colName, evaluateSheet, formatNumber } from "@/lib/study/expr";
import type { SheetLab as SheetLabSpec } from "@/lib/study/lab";
import { cn } from "@/components/ui";

/** A small spreadsheet: numbers, text and formulas (=SUM(B2:B5)), worked out by Algojua's own engine. */
export function SheetLab({ lab, onChange, locked }: { lab: SheetLabSpec; onChange?: (cells: Record<string, string>, values: Record<string, number | string | null>) => void; locked?: boolean }) {
  const [cells, setCells] = useState<Record<string, string>>(() => ({ ...lab.cells }));
  const [sel, setSel] = useState<string>(lab.task?.cell ?? "A1");
  const [editing, setEditing] = useState<string | null>(null);
  const result = useMemo(() => evaluateSheet(cells), [cells]);
  const given = useMemo(() => new Set(Object.keys(lab.cells)), [lab.cells]);

  const set = (name: string, raw: string) => {
    const next = { ...cells, [name]: raw };
    if (!raw) delete next[name];
    setCells(next);
    onChange?.(next, evaluateSheet(next).values);
  };
  const shown = (name: string) => {
    if (result.errors[name]) return "#ERR";
    const v = result.values[name];
    return v === null || v === undefined ? "" : typeof v === "number" ? formatNumber(v) : v;
  };

  return (
    <div className="flex flex-col gap-2" data-lab="sheet">
      <div className="flex items-center gap-2 rounded-lg border border-line bg-paper px-2 py-1.5 text-[13.5px]">
        <span className="w-10 shrink-0 font-mono font-bold text-moss">{sel}</span>
        <input
          value={cells[sel] ?? ""}
          onChange={(e) => set(sel, e.target.value)}
          readOnly={locked}
          aria-label={`Contents of ${sel}`}
          placeholder="Type a number, text, or a formula like =SUM(B2:B5)"
          spellCheck={false}
          className="h-7 min-w-0 flex-1 bg-transparent font-mono outline-none"
        />
      </div>
      {result.errors[sel] && <p className="text-[12.5px] text-coral">{sel}: {result.errors[sel]}</p>}
      <div className="scroll-thin overflow-x-auto rounded-xl border border-line">
        <table className="w-full border-collapse bg-paper text-[13.5px]">
          <thead>
            <tr>
              <th className="w-8 border-b border-r border-line bg-cream" />
              {Array.from({ length: lab.cols }, (_, c) => (
                <th key={c} className="min-w-[88px] border-b border-r border-line bg-cream px-2 py-1 text-[12px] font-semibold text-muted last:border-r-0">
                  {colName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: lab.rows }, (_, r) => (
              <tr key={r}>
                <td className="border-b border-r border-line bg-cream px-1 text-center text-[12px] text-muted">{r + 1}</td>
                {Array.from({ length: lab.cols }, (_, c) => {
                  const name = `${colName(c)}${r + 1}`;
                  const isTask = lab.task?.cell === name;
                  const isEditing = editing === name;
                  return (
                    <td key={c} className={cn("border-b border-r border-line p-0 last:border-r-0", isTask && "bg-lime/30", sel === name && "outline outline-2 -outline-offset-2 outline-moss")}>
                      <input
                        data-cell={name}
                        value={isEditing ? (cells[name] ?? "") : shown(name)}
                        readOnly={locked}
                        onFocus={() => {
                          setSel(name);
                          setEditing(name);
                        }}
                        onBlur={() => setEditing(null)}
                        onChange={(e) => set(name, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            (document.querySelector(`[data-cell="${colName(c)}${r + 2}"]`) as HTMLInputElement | null)?.focus();
                          }
                        }}
                        aria-label={`Cell ${name}`}
                        spellCheck={false}
                        className={cn(
                          "h-9 w-full bg-transparent px-2 outline-none",
                          typeof result.values[name] === "number" && !isEditing && "text-right tabular-nums",
                          given.has(name) && !cells[name]?.startsWith("=") && "font-medium",
                          result.errors[name] && !isEditing && "text-coral",
                        )}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted">Formulas start with =. You can use + − * / ^ %, SUM, AVERAGE, MIN, MAX, COUNT, MEDIAN and ROUND.</p>
    </div>
  );
}
