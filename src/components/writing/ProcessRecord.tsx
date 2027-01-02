"use client";
import { useState } from "react";
import { STAGE_LABEL } from "./types";
import type { Stage } from "@/lib/writing/text";

export interface RecordEvent { kind: string; detail: Record<string, unknown>; createdAt: string }
export interface Version { seq: number; words: number; at: string; body: string }

function minutes(s: number) {
  const m = Math.round(s / 60);
  return m < 1 ? "under a minute" : m === 1 ? "1 minute" : m < 90 ? `${m} minutes` : `${(m / 60).toFixed(1)} hours`;
}

/** A small line of word count over time, one dot per kept version. */
function Growth({ versions }: { versions: Version[] }) {
  if (versions.length < 2) return null;
  const w = 560, h = 120, pad = 8;
  const t0 = new Date(versions[0].at).getTime();
  const t1 = Math.max(t0 + 1, new Date(versions.at(-1)!.at).getTime());
  const maxW = Math.max(1, ...versions.map((v) => v.words));
  const pts = versions.map((v) => [pad + ((new Date(v.at).getTime() - t0) / (t1 - t0)) * (w - 2 * pad), h - pad - (v.words / maxW) * (h - 2 * pad)]);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-2 h-28 w-full" role="img" aria-label={`Words grew from ${versions[0].words} to ${versions.at(-1)!.words} over ${versions.length} saved versions`}>
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" className="text-moss" />
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" className="fill-moss" />)}
    </svg>
  );
}

/** How the work was written in Algojua. Facts only, with no score or judgement. */
export function ProcessRecord({ stageSeconds, sessions, events, versions }: { stageSeconds: Record<string, number>; sessions: number; events: RecordEvent[]; versions: Version[] }) {
  const [at, setAt] = useState(versions.length ? versions.length - 1 : 0);
  const pastes = events.filter((e) => e.kind === "paste");
  const outside = pastes.filter((e) => !e.detail.fromOwn);
  const rounds = events.filter((e) => e.kind === "feedback").length;
  const total = Object.values(stageSeconds ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const v = versions[at];
  return (
    <div className="space-y-4 text-[14px]">
      <p className="rounded-xl bg-cream p-3 text-[13px]">
        This shows how the work was written in Algojua. It is not evidence of cheating, and there is no AI-detection score.
        Students may plan on paper, write parts elsewhere or paste their own notes. Use it to start a conversation with the student.
      </p>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div><dt className="text-[12px] text-muted">Time writing</dt><dd className="font-semibold">{minutes(total)}</dd></div>
        <div><dt className="text-[12px] text-muted">Sittings</dt><dd className="font-semibold">{sessions}</dd></div>
        <div><dt className="text-[12px] text-muted">Feedback rounds</dt><dd className="font-semibold">{rounds}</dd></div>
        <div><dt className="text-[12px] text-muted">Large pastes</dt><dd className="font-semibold">{pastes.length}{outside.length !== pastes.length ? ` (${pastes.length - outside.length} of their own text)` : ""}</dd></div>
      </dl>
      {total > 0 && (
        <div>
          <div className="text-[12px] text-muted">Time in each stage</div>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {(["understand", "plan", "draft", "feedback"] as Stage[]).map((s) => <li key={s}>{STAGE_LABEL[s]}: {minutes(Number(stageSeconds?.[s] ?? 0))}</li>)}
          </ul>
        </div>
      )}
      {versions.length > 1 && (
        <div>
          <div className="text-[12px] text-muted">Words over time</div>
          <Growth versions={versions} />
        </div>
      )}
      {pastes.length > 0 && (
        <div>
          <div className="text-[12px] text-muted">Pastes of 40 words or more (only the size and first words are kept)</div>
          <ul className="mt-1 space-y-1">
            {pastes.map((p, i) => (
              <li key={i} className="rounded-lg border border-line px-2 py-1 text-[13px]">
                {new Date(p.createdAt).toLocaleString()} · {String(p.detail.words)} words · {p.detail.fromOwn ? "their own earlier text" : "from outside this work"}
                {p.detail.preview ? <span className="text-muted"> · “{String(p.detail.preview)}…”</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {versions.length > 0 && (
        <div>
          <label className="text-[12px] text-muted" htmlFor="version-slider">Saved versions: {at + 1} of {versions.length}{v ? ` · ${new Date(v.at).toLocaleString()} · ${v.words} words` : ""}</label>
          <input id="version-slider" type="range" min={0} max={Math.max(0, versions.length - 1)} value={at} onChange={(e) => setAt(Number(e.target.value))} className="mt-1 w-full accent-moss" />
          {v && <div className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-line p-3 text-[13px]">{v.body || <span className="text-muted">Empty</span>}</div>}
        </div>
      )}
    </div>
  );
}
