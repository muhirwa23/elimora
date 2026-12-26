"use client";

import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Box,
  Check,
  Code2,
  Compass,
  FileText,
  Hand,
  LineChart,
  Play,
  Sparkles,
  Table2,
  Video,
  Volume2,
} from "lucide-react";

type TabId = "whiteboard" | "labs" | "adaptive" | "notes";
type LabId = "graph" | "sheet" | "python";

const TABS: { id: TabId; label: string; shortLabel: string; icon: typeof Play }[] = [
  { id: "whiteboard", label: "Whiteboard tutor", shortLabel: "Whiteboard", icon: Play },
  { id: "labs", label: "Interactive labs", shortLabel: "Labs", icon: Code2 },
  { id: "adaptive", label: "Adaptive next step", shortLabel: "Adaptive", icon: Compass },
  { id: "notes", label: "Cited chat & notes", shortLabel: "Cited chat", icon: BookOpen },
];

const PYTHON_SNIPPET = [
  "def sample_mean(values):",
  "    return sum(values) / len(values)",
  "",
  "scores = [72, 84, 90, 78]",
  "print(round(sample_mean(scores), 1))",
].join("\n");

export function ProductShowcase() {
  const [activeTab, setActiveTab] = useState<TabId>("whiteboard");
  const [activeLab, setActiveLab] = useState<LabId>("graph");

  return (
    <div id="workspace-preview" className="relative scroll-mt-24">
      {/* Soft diffused emerald/lime glow behind workspace frame */}
      <div
        className="lp-glow-a pointer-events-none absolute -left-10 -top-10 h-64 w-64 rounded-full bg-lime/30 blur-[90px]"
        aria-hidden
      />
      <div
        className="lp-glow-b pointer-events-none absolute -bottom-10 -right-10 h-64 w-64 rounded-full bg-mint/35 blur-[95px]"
        aria-hidden
      />

      {/* Minimal YouLearn-style app frame */}
      <div className="relative overflow-hidden rounded-[26px] border border-black/[0.08] bg-white shadow-[0_28px_80px_-34px_rgb(16_43_43/0.22)]">
        {/* Top workspace bar: materials strip + mode switcher */}
        <div className="flex flex-col gap-3 border-b border-black/[0.06] bg-[#fafaf8]/90 px-4 py-3 backdrop-blur-md sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.07] bg-white px-2.5 py-1 font-medium text-ink-2">
              <FileText className="size-3.5 text-moss" />
              PDFs &amp; Slides
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.07] bg-white px-2.5 py-1 font-medium text-ink-2">
              <Video className="size-3.5 text-moss" />
              YouTube
            </span>
            <span className="hidden text-[11px] font-medium text-muted/80 lg:inline">Illustration</span>
          </div>

          <div
            role="tablist"
            aria-label="Tutor workspace modes"
            className="grid w-full grid-cols-2 gap-1 rounded-full border border-black/[0.07] bg-white p-1 sm:inline-flex sm:w-auto"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={"tutor-panel-" + tab.id}
                  id={"tutor-tab-" + tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={
                    "inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition duration-200 " +
                    (selected
                      ? "bg-ink text-white shadow-xs"
                      : "text-ink-3 hover:bg-[#f4f5f2] hover:text-ink")
                  }
                >
                  <Icon className={"size-3.5 " + (selected ? "text-lime" : "text-moss")} />
                  <span className="hidden md:inline">{tab.label}</span>
                  <span className="md:hidden">{tab.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active tutor mode panel with smooth fade-slide transition */}
        <div
          id={"tutor-panel-" + activeTab}
          role="tabpanel"
          aria-labelledby={"tutor-tab-" + activeTab}
          className="min-h-[380px] bg-white p-4 sm:min-h-[420px] sm:p-7"
        >
          <div key={activeTab} className="lp-panel-in">
            {activeTab === "whiteboard" && <WhiteboardPanel />}
            {activeTab === "labs" && <LabsPanel activeLab={activeLab} onSelectLab={setActiveLab} />}
            {activeTab === "adaptive" && <AdaptivePanel />}
            {activeTab === "notes" && <NotesPanel />}
          </div>
        </div>
      </div>
    </div>
  );
}

function WhiteboardPanel() {
  return (
    <div className="grid gap-5 lg:grid-cols-[1.35fr_0.8fr]">
      <div className="relative min-h-[290px] overflow-hidden rounded-2xl border border-black/[0.08] bg-ink sm:min-h-[340px]">
        <img
          src="/images/landing/hero-study-motion.jpg"
          alt="Learner studying at a sunlit desk with their personal AI tutor"
          loading="eager"
          decoding="async"
          className="lp-ken-burns absolute inset-0 h-full w-full object-cover object-[35%_22%]"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/80 via-ink/20 to-transparent" />

        {/* Top glass tutor status pills */}
        <div className="absolute inset-x-3.5 top-3.5 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-ink/60 px-3 py-1.5 text-[11.5px] font-semibold text-white backdrop-blur-md">
            <span className="lp-pulse-dot size-2 rounded-full bg-lime" />
            Live tutor session
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-ink/60 px-3 py-1.5 text-[11.5px] font-medium text-white backdrop-blur-md">
            <Volume2 className="size-3.5 text-lime" />
            Voice tutor
            <span className="ml-1 inline-flex items-end gap-0.5" aria-hidden>
              <span className="lp-wave-bar h-2.5 w-0.5 rounded-full bg-lime" />
              <span className="lp-wave-bar h-3.5 w-0.5 rounded-full bg-lime" style={{ ["--d" as string]: "180ms" }} />
              <span className="lp-wave-bar h-2 w-0.5 rounded-full bg-lime" style={{ ["--d" as string]: "360ms" }} />
            </span>
          </span>
        </div>

        {/* Bottom frosted glass caption bar */}
        <div className="absolute inset-x-3.5 bottom-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-white/20 bg-ink/65 px-4 py-3 text-white backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-lime/20 text-lime">
              <Box className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-bold text-white">Walking through Chapter 4</div>
              <div className="truncate text-[11.5px] text-white/75">Interactive 3D &amp; labs ready whenever you pause</div>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-lime px-3 py-1 text-[11px] font-bold text-ink">
            3D + Labs
          </span>
        </div>
      </div>

      <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4 sm:p-5">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11.5px] font-semibold text-ink shadow-2xs">
            <Hand className="size-3.5 text-sun" />
            Raise hand · Ask mid-lesson
          </div>

          <div className="mt-4 space-y-3">
            <div className="ml-auto max-w-[92%] rounded-2xl rounded-br-sm bg-ink px-3.5 py-2.5 text-[12.5px] text-white">
              Can you explain why this pattern repeats—and show me an interactive example?
            </div>
            <div className="rounded-2xl rounded-bl-sm border border-black/[0.06] bg-white p-3.5 text-[12.5px] leading-relaxed text-ink-2">
              Each cycle feeds its output straight into the next step. Let&rsquo;s test it live in the lab so you can adjust the values yourself.
              <div className="mt-2 inline-flex items-center rounded-full bg-sage px-2.5 py-0.5 text-[11px] font-semibold text-moss">
                Notes · p. 4
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl border border-black/[0.06] bg-white px-3.5 py-2.5 text-[12px] text-muted">
          <span>Resume live session</span>
          <span className="font-semibold text-ink">Part 2 →</span>
        </div>
      </div>
    </div>
  );
}

function LabsPanel({ activeLab, onSelectLab }: { activeLab: LabId; onSelectLab: (lab: LabId) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-black/[0.07] bg-[#f7f7f5] p-1">
          {[
            { id: "graph" as const, label: "Graph lab", icon: LineChart },
            { id: "sheet" as const, label: "Spreadsheet lab", icon: Table2 },
            { id: "python" as const, label: "Python lab", icon: Code2 },
          ].map((l) => {
            const Icon = l.icon;
            const on = activeLab === l.id;
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => onSelectLab(l.id)}
                className={
                  "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition duration-150 " +
                  (on ? "bg-white text-ink shadow-xs" : "text-ink-3 hover:text-ink")
                }
              >
                <Icon className="size-3.5 text-moss" />
                {l.label}
              </button>
            );
          })}
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-sage/80 px-3 py-1 text-[11.5px] font-semibold text-moss">
          <Check className="size-3.5" />
          Graded instantly in your browser
        </span>
      </div>

      <div key={activeLab} className="lp-panel-in">
        {activeLab === "graph" && (
          <div className="grid gap-4 lg:grid-cols-[1.3fr_0.75fr]">
            <div className="rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4">
              <div className="mb-2.5 flex items-center justify-between text-[12px]">
                <span className="font-bold text-ink">Plot y = -2x + 4 and mark the x-intercept</span>
                <span className="font-mono text-[11px] text-moss">slope = -2</span>
              </div>
              <svg viewBox="0 0 360 190" className="h-[195px] w-full rounded-xl border border-black/[0.06] bg-white">
                {[40, 80, 120, 160, 200, 240, 280, 320].map((x) => (
                  <line key={x} x1={x} y1={12} x2={x} y2={178} stroke="#ecefe9" strokeWidth="1" />
                ))}
                {[30, 60, 90, 120, 150].map((y) => (
                  <line key={y} x1={18} y1={y} x2={342} y2={y} stroke="#ecefe9" strokeWidth="1" />
                ))}
                <line x1={18} y1={120} x2={342} y2={120} stroke="#102b2b" strokeWidth="1.5" strokeOpacity="0.4" />
                <line x1={120} y1={12} x2={120} y2={178} stroke="#102b2b" strokeWidth="1.5" strokeOpacity="0.4" />
                <line x1={80} y1={16} x2={240} y2={176} stroke="#4f784f" strokeWidth="3" strokeLinecap="round" />
                <circle cx={120} cy={56} r="5.5" fill="#102b2b" />
                <circle cx={184} cy={120} r="7" fill="#d5f07b" stroke="#102b2b" strokeWidth="2.5" />
                <text x={196} y={112} fontSize="11" fontWeight="700" fill="#102b2b">(2, 0)</text>
                <text x={130} y={54} fontSize="11" fontWeight="700" fill="#687a74">(0, 4)</text>
              </svg>
            </div>
            <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-moss">Tutor feedback</div>
                <div className="mt-2.5 rounded-xl border border-moss/20 bg-white p-3.5 text-[12.5px] text-ink">
                  <div className="font-bold text-moss">Passed · Correct intercept (2, 0)</div>
                  <p className="mt-1 text-ink-3">Setting y = 0 gives -2x + 4 = 0, so x = 2. Saved to your mastery log.</p>
                </div>
              </div>
              <div className="mt-4 text-[12px] text-muted">Passing a lab advances your next adaptive step automatically.</div>
            </div>
          </div>
        )}

        {activeLab === "sheet" && (
          <div className="grid gap-4 lg:grid-cols-[1.3fr_0.75fr]">
            <div className="overflow-hidden rounded-2xl border border-black/[0.07] bg-white">
              <div className="flex items-center gap-2 border-b border-black/[0.06] bg-[#f7f7f5] px-3.5 py-2 font-mono text-[12px]">
                <span className="rounded bg-sage px-1.5 py-0.5 font-bold text-moss">C5</span>
                <span className="text-ink">=SUM(C2:C4)</span>
              </div>
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="bg-[#fafaf8] text-[11px] text-muted">
                    <th className="border-b border-r border-black/[0.06] px-3 py-2">Item</th>
                    <th className="border-b border-r border-black/[0.06] px-3 py-2">Units</th>
                    <th className="border-b border-black/[0.06] px-3 py-2">Total</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[12px] text-ink">
                  <tr><td className="border-b border-r border-black/[0.06] px-3 py-2 font-sans">Notebooks</td><td className="border-b border-r border-black/[0.06] px-3 py-2">40</td><td className="border-b border-black/[0.06] px-3 py-2">48</td></tr>
                  <tr><td className="border-b border-r border-black/[0.06] px-3 py-2 font-sans">Lab kits</td><td className="border-b border-r border-black/[0.06] px-3 py-2">15</td><td className="border-b border-black/[0.06] px-3 py-2">75</td></tr>
                  <tr><td className="border-b border-r border-black/[0.06] px-3 py-2 font-sans">Calculators</td><td className="border-b border-r border-black/[0.06] px-3 py-2">12</td><td className="border-b border-black/[0.06] px-3 py-2">96</td></tr>
                  <tr className="bg-lime/25 font-bold"><td className="border-r border-black/[0.06] px-3 py-2 font-sans">Sum</td><td className="border-r border-black/[0.06] px-3 py-2">67</td><td className="px-3 py-2 text-ink">219 ✓</td></tr>
                </tbody>
              </table>
            </div>
            <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-moss">Formula check</div>
                <div className="mt-2.5 rounded-xl border border-moss/20 bg-white p-3.5 text-[12.5px] text-ink">
                  <div className="font-bold text-moss">Passed · Range C2:C4 verified</div>
                  <p className="mt-1 text-ink-3">Verifies both your formula syntax and the evaluated output cell.</p>
                </div>
              </div>
              <div className="mt-4 text-[12px] text-muted">Great for economics, finance, and statistics practice.</div>
            </div>
          </div>
        )}

        {activeLab === "python" && (
          <div className="grid gap-4 lg:grid-cols-[1.3fr_0.75fr]">
            <div className="overflow-hidden rounded-2xl border border-ink/10 bg-ink p-4 font-mono text-[12.5px] leading-relaxed text-cream">
              <div className="mb-3 flex items-center justify-between text-[11px] text-paper/60">
                <span>mean_variance.py · Pyodide</span>
                <span className="rounded-full bg-lime/20 px-2.5 py-0.5 font-sans font-semibold text-lime">Runs in browser</span>
              </div>
              <pre className="overflow-x-auto">
                <code>{PYTHON_SNIPPET}</code>
              </pre>
              <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-[11.5px] text-mint">
                stdout → 81.0 · All checks passed
              </div>
            </div>
            <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-moss">Sandboxed Python</div>
                <div className="mt-2.5 rounded-xl border border-moss/20 bg-white p-3.5 text-[12.5px] text-ink">
                  <div className="font-bold text-moss">Zero setup required</div>
                  <p className="mt-1 text-ink-3">Run real Python right inside your lesson with instant error explanations from your tutor.</p>
                </div>
              </div>
              <div className="mt-4 text-[12px] text-muted">Exact bugs are remembered so your tutor helps you fix them.</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AdaptivePanel() {
  return (
    <div className="grid gap-5 lg:grid-cols-[1.25fr_0.85fr]">
      <div className="flex flex-col justify-between rounded-2xl border border-ink/10 bg-ink p-5 text-paper sm:p-6">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-lime">
              <Sparkles className="size-3" />
              Next step picked for you
            </span>
            <span className="rounded-full border border-lime/35 bg-lime/15 px-2.5 py-0.5 text-[11px] font-semibold text-lime">
              Building confidence
            </span>
          </div>

          <h3 className="mt-4 text-[21px] font-extrabold leading-snug tracking-tight sm:text-[23px]">
            Practice negative slopes in the Graph Lab
          </h3>
          <p className="mt-2 text-[14px] leading-relaxed text-paper/75">
            Last time you swapped rise and run on a downward line. Let&rsquo;s lock that in before moving to systems of equations.
          </p>

          <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-3">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-sun">
              Remembered mistake · Linear Functions
            </div>
            <p className="mt-1 text-[13px] text-paper/85">
              &ldquo;Computed Δx / Δy instead of Δy / Δx on negative-slope segments.&rdquo;
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-lime px-4 py-2 text-[13px] font-bold text-ink">
            <span>Open lab in part 2</span>
            <ArrowRight className="size-3.5" />
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11.5px] text-paper/70">
            <span className="rounded-full border border-white/15 px-2.5 py-1">Or: Flashcard review</span>
            <span className="rounded-full border border-white/15 px-2.5 py-1">Or: Quick quiz</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <div className="rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Calibrated difficulty</div>
          <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11.5px] font-semibold">
            <div className="rounded-full bg-ink px-2 py-2 text-lime">Building confidence</div>
            <div className="rounded-full border border-black/[0.08] bg-white px-2 py-2 text-ink-3">At your level</div>
            <div className="rounded-full border border-black/[0.08] bg-white px-2 py-2 text-ink-3">Stretch</div>
          </div>
          <p className="mt-2.5 text-[12px] leading-relaxed text-muted">
            Adjusts smoothly as you improve—never bouncing between too easy and too hard.
          </p>
        </div>

        <div className="flex-1 rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">Topic mastery</span>
            <span className="text-[11px] font-semibold text-moss">Auto-updated</span>
          </div>
          <div className="mt-3 space-y-3">
            {[
              { name: "Coordinate plane & intercepts", status: "Mastered", w: "88%", tone: "bg-moss" },
              { name: "Linear slope & rate of change", status: "Next up", w: "46%", tone: "bg-sun" },
              { name: "Systems of equations", status: "Queued", w: "18%", tone: "bg-line" },
            ].map((c) => (
              <div key={c.name}>
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-semibold text-ink">{c.name}</span>
                  <span className="text-[11px] font-semibold text-muted">{c.status}</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white">
                  <div className={"h-full rounded-full " + c.tone} style={{ width: c.w }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function NotesPanel() {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="rounded-2xl border border-black/[0.07] bg-[#f7f7f5] p-4 sm:p-5">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-moss">Your PDF · Page 4</span>
          <span className="font-medium text-muted">Cellular Respiration</span>
        </div>
        <div className="mt-4 space-y-2.5 text-[13px] leading-relaxed text-ink-3">
          <p>
            During aerobic respiration, glucose is broken down in stages so energy can be captured safely as ATP.
          </p>
          <p className="rounded-xl bg-lime/65 px-3 py-2 font-medium text-ink">
            The electron transport chain on the inner mitochondrial membrane uses NADH and FADH₂ to drive ATP synthase, producing roughly 28 of the ~32 ATP per glucose molecule.
          </p>
          <p>
            Without oxygen as the final electron acceptor, cells fall back to anaerobic fermentation, yielding only 2 ATP from glycolysis.
          </p>
        </div>
      </div>

      <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-white p-4 sm:p-5">
        <div className="space-y-3">
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-3.5 py-2.5 text-[13px] text-white">
            What happens to ATP output if oxygen is missing?
          </div>
          <div className="rounded-2xl rounded-bl-sm border border-black/[0.06] bg-[#f7f7f5] p-4 text-[13px] leading-relaxed text-ink-2">
            <p>
              Without oxygen as the final electron acceptor, the electron transport chain stops and output drops from roughly{" "}
              <strong className="font-semibold text-ink">32 ATP</strong> down to{" "}
              <strong className="font-semibold text-ink">2 ATP</strong> per glucose through anaerobic fermentation.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-lime px-2.5 py-0.5 text-[11px] font-bold text-ink">
                p. 4 · Cited
              </span>
              <span className="text-[11.5px] text-muted">Click any citation to jump straight to the exact source</span>
            </div>
          </div>
        </div>
        <div className="mt-4 border-t border-black/[0.06] pt-3 text-[12px] text-muted">
          Works with PDFs, slides, documents, and YouTube videos with timestamps.
        </div>
      </div>
    </div>
  );
}
