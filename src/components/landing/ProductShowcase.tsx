"use client";

import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Compass,
  FileText,
  Hand,
  LineChart,
  Play,
  RotateCcw,
  Sparkles,
  Table2,
  Video,
  Volume2,
} from "lucide-react";

type TabId = "whiteboard" | "labs" | "adaptive" | "notes";
type LabId = "graph" | "sheet" | "python";
type LabStatus = "attempt" | "mistake" | "passed";
type CitationId = "p12" | "slide8" | "vid0415";

const TABS: { id: TabId; label: string; shortLabel: string; icon: typeof Play }[] = [
  { id: "whiteboard", label: "Live Whiteboard", shortLabel: "Whiteboard", icon: Play },
  { id: "labs", label: "Interactive Labs", shortLabel: "Interactive Labs", icon: Code2 },
  { id: "adaptive", label: "Adaptive Memory", shortLabel: "Adaptive Memory", icon: Compass },
  { id: "notes", label: "Cited Notes", shortLabel: "Cited Notes", icon: BookOpen },
];

const WHITEBOARD_STEPS = [
  {
    step: 1,
    title: "Plot the y-intercept",
    badge: "y-intercept · (0, 4)",
    explanation:
      "Start with y = -2x + 4. When x is 0, the -2x term vanishes and y equals 4—giving our anchor point at (0, 4).",
    takeaway: "The constant term always tells you where the line crosses the vertical axis.",
  },
  {
    step: 2,
    title: "Follow the slope of -2",
    badge: "Slope · down 2, right 1",
    explanation:
      "From (0, 4), move right by 1 unit and down by 2 units to reach (1, 2). A negative slope tilts the line downward.",
    takeaway: "Think of slope as rise over run: -2 means dropping 2 for every 1 step right.",
  },
  {
    step: 3,
    title: "Find the x-intercept",
    badge: "Solved · x = 2 at (2, 0)",
    explanation:
      "Set y = 0 to see where the line crosses the x-axis: 0 = -2x + 4 gives 2x = 4, so x = 2. Connect the points to complete the line.",
    takeaway: "Setting y = 0 isolates the horizontal intercept every single time.",
  },
] as const;

const CONCEPTS = [
  {
    id: "intercepts",
    name: "Linear Intercepts",
    mastery: 54,
    level: "Building confidence" as const,
    mistake: "Swapped x and y when solving for the x-intercept—plotted (0, 2) instead of (2, 0).",
    nextTitle: "Graph Lab · Intercepts",
    nextDetail: "Targeted 4-minute interactive plotting drill starting right at Part 2.",
    actionLabel: "Open Graph Lab · Part 2",
  },
  {
    id: "slope",
    name: "Slope-Intercept Form",
    mastery: 78,
    level: "At your level" as const,
    mistake: "Dropped the negative sign when rearranging 2x + y = 4 into y = mx + b.",
    nextTitle: "Whiteboard Check · Rearranging",
    nextDetail: "Two quick guided rearrangements with live voice feedback.",
    actionLabel: "Start 3-min Whiteboard Check",
  },
  {
    id: "systems",
    name: "Systems of Equations",
    mastery: 66,
    level: "At your level" as const,
    mistake: "Added the two equations instead of subtracting when coefficients had the same sign.",
    nextTitle: "Spreadsheet Lab · Break-Even",
    nextDetail: "Compare two linear models side by side and locate their exact intersection.",
    actionLabel: "Open Spreadsheet Lab",
  },
  {
    id: "vertex",
    name: "Quadratic Vertex",
    mastery: 91,
    level: "Stretch" as const,
    mistake: "No active mistakes—ready for a harder applied optimization challenge.",
    nextTitle: "Python Lab · Curve Fitting",
    nextDetail: "Compute vertex coordinates and verify symmetry with real sample data.",
    actionLabel: "Launch Stretch Python Lab",
  },
] as const;

const CITATIONS: Record<
  CitationId,
  {
    chip: string;
    source: string;
    location: string;
    excerpt: string;
    note: string;
  }
> = {
  p12: {
    chip: "[p. 12]",
    source: "Linear_Models_Notes.pdf",
    location: "Page 12 · Section 2.1",
    excerpt:
      "A linear function y = mx + b is strictly increasing whenever m > 0, constant when m = 0, and strictly decreasing whenever m < 0.",
    note: "Direct definition from your uploaded PDF",
  },
  slide8: {
    chip: "[Slide 8]",
    source: "Functions_Deck.pptx",
    location: "Slide 8 · Visual Check",
    excerpt:
      "Read every graph from left to right: if the plotted points fall as x grows, the rate of change m must carry a negative sign.",
    note: "Matches your visual slide deck",
  },
  vid0415: {
    chip: "[04:15]",
    source: "Graphing_Walkthrough (YouTube)",
    location: "Timestamp 04:15",
    excerpt:
      "Notice in y = -2x + 4 that even though +4 is positive, it only shifts the line up—the -2 in front of x is what pulls the line downward.",
    note: "Timestamped from your video link",
  },
};

const LEVEL_STYLES: Record<string, string> = {
  "Building confidence": "bg-amber/15 text-[#7a4b16] border-amber/30",
  "At your level": "bg-sage text-ink-2 border-moss/25",
  Stretch: "bg-lime/45 text-ink border-moss/30",
};

export function ProductShowcase() {
  const [activeTab, setActiveTab] = useState<TabId>("whiteboard");

  // Tab 1: Live Whiteboard state
  const [wbStep, setWbStep] = useState<number>(2);
  const [handRaised, setHandRaised] = useState<boolean>(false);

  // Tab 2: Interactive Labs state
  const [activeLab, setActiveLab] = useState<LabId>("graph");
  const [labStatus, setLabStatus] = useState<Record<LabId, LabStatus>>({
    graph: "attempt",
    sheet: "attempt",
    python: "attempt",
  });

  // Tab 3: Adaptive Memory state
  const [selectedConceptId, setSelectedConceptId] = useState<string>(CONCEPTS[0].id);

  // Tab 4: Cited Notes state
  const [activeCitation, setActiveCitation] = useState<CitationId>("p12");

  const currentStep = WHITEBOARD_STEPS[wbStep - 1];
  const currentConcept =
    CONCEPTS.find((c) => c.id === selectedConceptId) ?? CONCEPTS[0];
  const currentLabStatus = labStatus[activeLab];

  const advanceLabStatus = () => {
    setLabStatus((prev) => {
      const cur = prev[activeLab];
      const next: LabStatus =
        cur === "attempt" ? "mistake" : cur === "mistake" ? "passed" : "attempt";
      return { ...prev, [activeLab]: next };
    });
  };

  const resetLab = () => {
    setLabStatus((prev) => ({ ...prev, [activeLab]: "attempt" }));
  };

  return (
    <div id="workspace-preview" className="relative scroll-mt-24">
      {/* Subtle warm ambient backdrop behind app window */}
      <div
        className="lp-glow-a pointer-events-none absolute -left-8 -top-8 h-56 w-56 rounded-full bg-lime/25 blur-[95px]"
        aria-hidden
      />
      <div
        className="lp-glow-b pointer-events-none absolute -bottom-10 -right-8 h-60 w-60 rounded-full bg-mint/30 blur-[100px]"
        aria-hidden
      />

      {/* Elevated macOS / modern AI app workspace frame */}
      <div className="relative overflow-hidden rounded-[24px] border border-black/[0.08] bg-white shadow-[0_32px_90px_-38px_rgb(16_43_43/0.24),0_2px_10px_-2px_rgb(16_43_43/0.06)] sm:rounded-[28px]">
        {/* Window chrome status bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-black/[0.06] bg-[#faf9f6] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden>
              <span className="size-2.5 rounded-full bg-black/[0.12]" />
              <span className="size-2.5 rounded-full bg-black/[0.12]" />
              <span className="size-2.5 rounded-full bg-black/[0.12]" />
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-black/[0.07] bg-white px-3 py-1 text-[12px] font-semibold text-ink shadow-2xs">
              <span className="lp-pulse-dot size-2 rounded-full bg-moss" />
              <span>Algojua Tutor · Active Session</span>
            </div>
          </div>

          <div className="hidden items-center gap-1.5 text-[12px] text-ink/70 sm:flex">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.06] bg-white px-2.5 py-1 font-medium">
              <FileText className="size-3.5 text-moss" />
              PDFs &amp; Slides
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.06] bg-white px-2.5 py-1 font-medium">
              <Video className="size-3.5 text-moss" />
              YouTube
            </span>
          </div>
        </div>

        {/* Mobile-first 2x2 / Desktop 4-col segmented mode switcher */}
        <div className="border-b border-black/[0.06] bg-[#f6f5f0]/80 p-2.5 sm:px-6 sm:py-3">
          <div
            role="tablist"
            aria-label="Tutor workspace modes"
            className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-2"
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
                    "inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold transition duration-200 sm:rounded-full sm:text-[13.5px] " +
                    (selected
                      ? "bg-ink text-white shadow-[0_6px_18px_-8px_rgb(16_43_43/0.45)]"
                      : "border border-black/[0.05] bg-white/85 text-ink-2 hover:bg-white hover:text-ink")
                  }
                >
                  <Icon
                    className={"size-4 shrink-0 " + (selected ? "text-lime" : "text-moss")}
                  />
                  <span className="truncate">{tab.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Workspace Stage */}
        <div className="p-4 sm:p-6 lg:p-8">
          {/* ===================== TAB 1: LIVE WHITEBOARD ===================== */}
          {activeTab === "whiteboard" && (
            <div
              key="whiteboard"
              id="tutor-panel-whiteboard"
              role="tabpanel"
              aria-labelledby="tutor-tab-whiteboard"
              className="lp-panel-in grid gap-5 lg:grid-cols-[1.35fr_0.95fr] lg:gap-6"
            >
              {/* Left: Interactive Coordinate Whiteboard */}
              <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#fcfbf8] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-moss">
                      Live Board · Linear Functions
                    </div>
                    <h3 className="mt-0.5 text-[16px] font-bold text-ink sm:text-[17px]">
                      {currentStep.title}
                    </h3>
                  </div>

                  {/* Step pills */}
                  <div className="flex items-center gap-1 rounded-full border border-black/[0.07] bg-white p-1">
                    {WHITEBOARD_STEPS.map((s) => (
                      <button
                        key={s.step}
                        type="button"
                        onClick={() => {
                          setWbStep(s.step);
                          setHandRaised(false);
                        }}
                        className={
                          "rounded-full px-2.5 py-1 text-[12px] font-semibold transition " +
                          (wbStep === s.step
                            ? "bg-ink text-white"
                            : "text-ink-3 hover:bg-[#f4f2ee]")
                        }
                      >
                        Step {s.step}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Crisp custom SVG coordinate diagram */}
                <div className="relative mt-4 overflow-hidden rounded-xl border border-black/[0.06] bg-white p-2 sm:p-3">
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[12px]">
                    <span className="font-mono font-semibold text-ink">y = -2x + 4</span>
                    <span className="rounded-full bg-sage px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-2">
                      {currentStep.badge}
                    </span>
                  </div>

                  <svg
                    viewBox="0 0 420 220"
                    className="h-auto w-full"
                    role="img"
                    aria-label="Interactive whiteboard coordinate graph for y = -2x + 4"
                  >
                    {/* Subtle coordinate grid */}
                    {[60, 120, 180, 240, 300, 360].map((x) => (
                      <line
                        key={"gx-" + x}
                        x1={x}
                        y1={16}
                        x2={x}
                        y2={204}
                        stroke="#eef0eb"
                        strokeWidth="1"
                      />
                    ))}
                    {[36, 72, 108, 144, 180].map((y) => (
                      <line
                        key={"gy-" + y}
                        x1={24}
                        y1={y}
                        x2={396}
                        y2={y}
                        stroke="#eef0eb"
                        strokeWidth="1"
                      />
                    ))}

                    {/* Axes: origin at (120, 180); scale: 60px per x-unit, 36px per y-unit */}
                    <line x1={24} y1={180} x2={396} y2={180} stroke="#102b2b" strokeWidth="1.5" />
                    <line x1={120} y1={16} x2={120} y2={204} stroke="#102b2b" strokeWidth="1.5" />
                    <text x={386} y={172} fontSize="11" fontWeight="700" fill="#687a74">x</text>
                    <text x={128} y={26} fontSize="11" fontWeight="700" fill="#687a74">y</text>

                    {/* Axis ticks */}
                    <text x={176} y={196} fontSize="10.5" fill="#687a74">1</text>
                    <text x={236} y={196} fontSize="10.5" fill="#687a74">2</text>
                    <text x={296} y={196} fontSize="10.5" fill="#687a74">3</text>
                    <text x={105} y={112} fontSize="10.5" fill="#687a74">2</text>
                    <text x={105} y={40} fontSize="10.5" fill="#687a74">4</text>

                    {/* Step 2 & 3: Slope guide triangle from (0,4) -> (0,2) -> (1,2) */}
                    {wbStep >= 2 && (
                      <g>
                        <line
                          x1={120}
                          y1={36}
                          x2={120}
                          y2={108}
                          stroke="#4f784f"
                          strokeWidth="2"
                          strokeDasharray="4 3"
                        />
                        <line
                          x1={120}
                          y1={108}
                          x2={180}
                          y2={108}
                          stroke="#4f784f"
                          strokeWidth="2"
                          strokeDasharray="4 3"
                        />
                        <rect x={80} y={64} width={32} height={18} rx={6} fill="#e5eddf" />
                        <text x={89} y={77} fontSize="10.5" fontWeight="700" fill="#102b2b">
                          -2
                        </text>
                        <rect x={136} y={113} width={32} height={18} rx={6} fill="#e5eddf" />
                        <text x={144} y={126} fontSize="10.5" fontWeight="700" fill="#102b2b">
                          +1
                        </text>
                      </g>
                    )}

                    {/* Step 2: Partial line segment */}
                    {wbStep === 2 && (
                      <line
                        x1={120}
                        y1={36}
                        x2={180}
                        y2={108}
                        stroke="#102b2b"
                        strokeWidth="3"
                        strokeLinecap="round"
                      />
                    )}

                    {/* Step 3: Full line */}
                    {wbStep === 3 && (
                      <line
                        x1={90}
                        y1={0}
                        x2={270}
                        y2={216}
                        stroke="#102b2b"
                        strokeWidth="3"
                        strokeLinecap="round"
                      />
                    )}

                    {/* Point (0, 4) — always visible, highlighted on Step 1 */}
                    <g>
                      {wbStep === 1 && (
                        <circle cx={120} cy={36} r="13" fill="#d5f07b" fillOpacity="0.65" />
                      )}
                      <circle
                        cx={120}
                        cy={36}
                        r="6"
                        fill={wbStep === 1 ? "#d5f07b" : "#102b2b"}
                        stroke="#102b2b"
                        strokeWidth="2.2"
                      />
                      <text x={133} y={39} fontSize="11.5" fontWeight="700" fill="#102b2b">
                        (0, 4)
                      </text>
                    </g>

                    {/* Point (1, 2) — visible on Step 2 & 3 */}
                    {wbStep >= 2 && (
                      <g>
                        {wbStep === 2 && (
                          <circle cx={180} cy={108} r="13" fill="#d5f07b" fillOpacity="0.65" />
                        )}
                        <circle
                          cx={180}
                          cy={108}
                          r="6"
                          fill={wbStep === 2 ? "#d5f07b" : "#4f784f"}
                          stroke="#102b2b"
                          strokeWidth="2.2"
                        />
                        <text x={192} y={111} fontSize="11.5" fontWeight="700" fill="#102b2b">
                          (1, 2)
                        </text>
                      </g>
                    )}

                    {/* Point (2, 0) — highlighted on Step 3 */}
                    {wbStep === 3 && (
                      <g>
                        <circle cx={240} cy={180} r="14" fill="#d5f07b" fillOpacity="0.7" />
                        <circle
                          cx={240}
                          cy={180}
                          r="6.5"
                          fill="#d5f07b"
                          stroke="#102b2b"
                          strokeWidth="2.5"
                        />
                        <rect x={252} y={156} width={74} height={22} rx={8} fill="#102b2b" />
                        <text x={262} y={171} fontSize="11" fontWeight="700" fill="#ffffff">
                          (2, 0) ✓
                        </text>
                      </g>
                    )}
                  </svg>
                </div>

                {/* Bottom playback & Raise Hand bar */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWbStep((s) => Math.max(1, s - 1))}
                      disabled={wbStep === 1}
                      aria-label="Previous step"
                      className="inline-flex size-9 items-center justify-center rounded-full border border-black/[0.08] bg-white text-ink transition hover:bg-[#f4f2ee] disabled:opacity-40"
                    >
                      <ChevronLeft className="size-4" />
                    </button>
                    <span className="px-2 text-[13px] font-semibold text-ink-2">
                      Step {wbStep} of 3
                    </span>
                    <button
                      type="button"
                      onClick={() => setWbStep((s) => Math.min(3, s + 1))}
                      disabled={wbStep === 3}
                      aria-label="Next step"
                      className="inline-flex size-9 items-center justify-center rounded-full border border-black/[0.08] bg-white text-ink transition hover:bg-[#f4f2ee] disabled:opacity-40"
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setHandRaised((v) => !v)}
                    className={
                      "inline-flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold transition " +
                      (handRaised
                        ? "bg-ink text-white shadow-xs"
                        : "border border-moss/30 bg-sage/80 text-ink hover:bg-sage")
                    }
                  >
                    <Hand className={"size-4 " + (handRaised ? "text-lime" : "text-moss")} />
                    <span>{handRaised ? "Resume lesson" : "Raise hand"}</span>
                  </button>
                </div>
              </div>

              {/* Right: Synced Voice Tutor & Raise Hand Q&A Rail */}
              <div className="flex flex-col justify-between gap-4 rounded-2xl border border-black/[0.07] bg-[#f7f6f1] p-4 sm:p-5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.06em] text-moss">
                      <Volume2 className="size-4" />
                      <span>{handRaised ? "Paused · Answering you" : "Voice Tutor · Live"}</span>
                    </div>
                    <div className="flex h-4 items-center gap-0.5" aria-hidden>
                      {[0, 180, 360, 140].map((d, i) => (
                        <span
                          key={i}
                          style={{ "--d": d + "ms" } as React.CSSProperties}
                          className="lp-wave-bar h-3.5 w-1 rounded-full bg-moss/70"
                        />
                      ))}
                    </div>
                  </div>

                  {!handRaised ? (
                    <div key={"exp-" + wbStep} className="lp-panel-in mt-4 space-y-3.5">
                      <div className="rounded-xl border border-black/[0.06] bg-white p-4">
                        <div className="text-[12px] font-semibold text-muted">
                          Step {currentStep.step} explanation
                        </div>
                        <p className="mt-1.5 text-[14px] leading-[1.6] text-ink">
                          {currentStep.explanation}
                        </p>
                      </div>

                      <div className="rounded-xl border border-moss/20 bg-sage/55 p-3.5">
                        <div className="text-[11.5px] font-bold uppercase tracking-wider text-moss">
                          Key takeaway
                        </div>
                        <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
                          {currentStep.takeaway}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div key="qa" className="lp-panel-in mt-4 space-y-3">
                      <div className="rounded-xl border border-black/[0.06] bg-white p-3.5">
                        <div className="text-[11.5px] font-bold uppercase tracking-wider text-muted">
                          You asked
                        </div>
                        <p className="mt-1 text-[14px] font-semibold text-ink">
                          “Why does x = 2 make y equal zero here?”
                        </p>
                      </div>
                      <div className="rounded-xl border border-moss/25 bg-white p-4 shadow-2xs">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wider text-moss">
                          <Sparkles className="size-3.5" />
                          Algojua Tutor
                        </div>
                        <p className="mt-1.5 text-[13.5px] leading-[1.6] text-ink-2">
                          Multiply 2 by the slope -2 to get -4. Adding the y-intercept +4 cancels it
                          to exactly 0—which is why the line lands right on the x-axis at (2, 0).
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-black/[0.06] pt-3.5 text-[13px] text-ink/70">
                  <span>Tap Step 1–3 or Raise hand</span>
                  <span className="font-semibold text-ink">Interactive</span>
                </div>
              </div>
            </div>
          )}

          {/* ===================== TAB 2: INTERACTIVE LABS ===================== */}
          {activeTab === "labs" && (
            <div
              key="labs"
              id="tutor-panel-labs"
              role="tabpanel"
              aria-labelledby="tutor-tab-labs"
              className="lp-panel-in space-y-5"
            >
              {/* Lab mode selector */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="grid w-full grid-cols-3 gap-1 rounded-full border border-black/[0.07] bg-[#f6f5f0] p-1 sm:inline-flex sm:w-auto sm:items-center sm:gap-1.5">
                  {(
                    [
                      { id: "graph", label: "Graph", icon: LineChart },
                      { id: "sheet", label: "Spreadsheet", icon: Table2 },
                      { id: "python", label: "Python", icon: Code2 },
                    ] as const
                  ).map((lab) => {
                    const Icon = lab.icon;
                    const active = activeLab === lab.id;
                    return (
                      <button
                        key={lab.id}
                        type="button"
                        onClick={() => setActiveLab(lab.id)}
                        className={
                          "inline-flex items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-[12.5px] font-semibold transition sm:px-3.5 sm:text-[13px] " +
                          (active
                            ? "bg-ink text-white shadow-2xs"
                            : "text-ink-2 hover:bg-white")
                        }
                      >
                        <Icon className={"size-3.5 " + (active ? "text-lime" : "text-moss")} />
                        {lab.label}
                      </button>
                    );
                  })}
                </div>

                <span className="text-[13px] font-medium text-muted">
                  Auto-graded · Exact mistakes saved to memory
                </span>
              </div>

              <div className="grid gap-5 lg:grid-cols-[1.35fr_0.95fr] lg:gap-6">
                {/* Left: Interactive Lab Surface */}
                <div className="rounded-2xl border border-black/[0.07] bg-[#fcfbf8] p-4 sm:p-5">
                  {activeLab === "graph" && (
                    <div>
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-semibold text-ink">
                          Task: Plot the x-intercept of y = -2x + 4
                        </span>
                        <span className="font-mono text-[12px] font-semibold text-moss">
                          {currentLabStatus === "passed" ? "(2, 0)" : "(0, 2)"}
                        </span>
                      </div>
                      <div className="mt-3 rounded-xl border border-black/[0.06] bg-white p-2.5">
                        <svg viewBox="0 0 380 190" className="h-auto w-full" role="img" aria-label="Graph lab canvas">
                          {[70, 130, 190, 250, 310].map((x) => (
                            <line key={x} x1={x} y1={14} x2={x} y2={174} stroke="#eef0eb" strokeWidth="1" />
                          ))}
                          {[34, 74, 114, 154].map((y) => (
                            <line key={y} x1={30} y1={y} x2={350} y2={y} stroke="#eef0eb" strokeWidth="1" />
                          ))}
                          <line x1={30} y1={154} x2={350} y2={154} stroke="#102b2b" strokeWidth="1.5" />
                          <line x1={130} y1={14} x2={130} y2={174} stroke="#102b2b" strokeWidth="1.5" />
                          {/* Line y = -2x + 4: (0,4) at (130, 34), (2,0) at (250, 154) */}
                          <line x1={115} y1={19} x2={265} y2={169} stroke="#102b2b" strokeWidth="2.6" />
                          <circle cx={130} cy={34} r="5" fill="#102b2b" />
                          <text x={140} y={38} fontSize="11" fill="#687a74">(0, 4)</text>

                          {currentLabStatus !== "passed" ? (
                            <g>
                              <circle
                                cx={130}
                                cy={94}
                                r="12"
                                fill={currentLabStatus === "mistake" ? "#e06a4e" : "#e7a76d"}
                                fillOpacity="0.22"
                              />
                              <circle
                                cx={130}
                                cy={94}
                                r="6"
                                fill={currentLabStatus === "mistake" ? "#e06a4e" : "#e7a76d"}
                                stroke="#102b2b"
                                strokeWidth="2"
                              />
                              <text x={142} y={98} fontSize="11.5" fontWeight="700" fill="#102b2b">
                                Your pick (0, 2)
                              </text>
                              {currentLabStatus === "mistake" && (
                                <g>
                                  <circle cx={250} cy={154} r="7" fill="none" stroke="#4f784f" strokeWidth="2" strokeDasharray="3 2" />
                                  <text x={262} y={148} fontSize="11" fontWeight="700" fill="#4f784f">
                                    Target (2, 0)
                                  </text>
                                </g>
                              )}
                            </g>
                          ) : (
                            <g>
                              <circle cx={250} cy={154} r="13" fill="#d5f07b" fillOpacity="0.7" />
                              <circle cx={250} cy={154} r="6.5" fill="#d5f07b" stroke="#102b2b" strokeWidth="2.3" />
                              <text x={264} y={149} fontSize="11.5" fontWeight="700" fill="#102b2b">
                                (2, 0) ✓
                              </text>
                            </g>
                          )}
                        </svg>
                      </div>
                    </div>
                  )}

                  {activeLab === "sheet" && (
                    <div>
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-semibold text-ink">
                          Task: Sum all three expense rows in cell C5
                        </span>
                      </div>
                      <div className="mt-3 overflow-hidden rounded-xl border border-black/[0.07] bg-white">
                        <div className="flex items-center gap-2 border-b border-black/[0.06] bg-[#f7f6f1] px-3.5 py-2 font-mono text-[13px]">
                          <span className="rounded bg-sage px-1.5 py-0.5 font-bold text-moss">C5</span>
                          <span
                            className={
                              currentLabStatus === "mistake"
                                ? "font-semibold text-coral"
                                : "font-semibold text-ink"
                            }
                          >
                            {currentLabStatus === "passed" ? "=SUM(C2:C4)" : "=SUM(C2:C3)"}
                          </span>
                        </div>
                        <table className="w-full border-collapse text-left text-[13px]">
                          <thead>
                            <tr className="bg-[#faf9f6] text-[11.5px] text-muted">
                              <th className="border-b border-r border-black/[0.06] px-3 py-2">Row</th>
                              <th className="border-b border-r border-black/[0.06] px-3 py-2">Item</th>
                              <th className="border-b border-black/[0.06] px-3 py-2 text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="text-ink">
                            <tr>
                              <td className="border-b border-r border-black/[0.06] px-3 py-2 text-muted">2</td>
                              <td className="border-b border-r border-black/[0.06] px-3 py-2">Cloud storage</td>
                              <td className="border-b border-black/[0.06] px-3 py-2 text-right font-mono">$120</td>
                            </tr>
                            <tr>
                              <td className="border-b border-r border-black/[0.06] px-3 py-2 text-muted">3</td>
                              <td className="border-b border-r border-black/[0.06] px-3 py-2">Compute</td>
                              <td className="border-b border-black/[0.06] px-3 py-2 text-right font-mono">$240</td>
                            </tr>
                            <tr className={currentLabStatus === "mistake" ? "bg-coral/10" : ""}>
                              <td className="border-b border-r border-black/[0.06] px-3 py-2 text-muted">4</td>
                              <td className="border-b border-r border-black/[0.06] px-3 py-2">Datasets</td>
                              <td className="border-b border-black/[0.06] px-3 py-2 text-right font-mono">$90</td>
                            </tr>
                            <tr className="bg-sage/45 font-bold">
                              <td className="border-r border-black/[0.06] px-3 py-2 text-muted">5</td>
                              <td className="border-r border-black/[0.06] px-3 py-2">Total</td>
                              <td className="px-3 py-2 text-right font-mono">
                                {currentLabStatus === "passed" ? "$450" : "$360"}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {activeLab === "python" && (
                    <div>
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-semibold text-ink">
                          Task: Return the arithmetic mean of scores
                        </span>
                        <span className="font-mono text-[12px] text-moss">Python 3.11</span>
                      </div>
                      <div className="mt-3 overflow-hidden rounded-xl bg-ink p-4 font-mono text-[13px] leading-[1.65] text-cream">
                        <div>
                          <span className="text-lime">def</span> mean(values):
                        </div>
                        <div
                          className={
                            "rounded px-1.5 " +
                            (currentLabStatus === "mistake"
                              ? "bg-coral/25 text-white"
                              : currentLabStatus === "passed"
                                ? "bg-lime/20 text-lime"
                                : "")
                          }
                        >
                          {"    return sum(values) / "}
                          {currentLabStatus === "passed" ? "len(values)" : "(len(values) - 1)"}
                        </div>
                        <div className="mt-2 text-cream/75">scores = [72, 84, 90, 78]</div>
                        <div className="text-cream/75">print(round(mean(scores), 1))</div>
                        <div className="mt-3 border-t border-white/10 pt-2.5 text-[12.5px] text-mint">
                          {currentLabStatus === "attempt" && "> Ready to run"}
                          {currentLabStatus === "mistake" && "> Output: 108.0  (expected 81.0)"}
                          {currentLabStatus === "passed" && "> Output: 81.0  ✓ All 3 tests passed"}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: Live Grading & Memory Capture Card */}
                <div className="flex flex-col justify-between gap-4 rounded-2xl border border-black/[0.07] bg-[#f7f6f1] p-4 sm:p-5">
                  <div>
                    <div className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-moss">
                      Instant Grader
                    </div>

                    {currentLabStatus === "attempt" && (
                      <div key="att" className="lp-panel-in mt-3 rounded-xl border border-black/[0.06] bg-white p-4">
                        <div className="text-[14px] font-bold text-ink">
                          Ready to check your work
                        </div>
                        <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink/75">
                          Run the grader to see how Algojua spots exact mistakes and saves them straight into your adaptive memory.
                        </p>
                      </div>
                    )}

                    {currentLabStatus === "mistake" && (
                      <div key="mis" className="lp-panel-in mt-3 space-y-3">
                        <div className="rounded-xl border border-coral/30 bg-white p-4">
                          <div className="text-[13px] font-bold text-coral">
                            Exact mistake caught
                          </div>
                          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink">
                            {activeLab === "graph" &&
                              "You placed (0, 2) on the y-axis. For an x-intercept, set y = 0 to solve -2x + 4 = 0."}
                            {activeLab === "sheet" &&
                              "Your range C2:C3 skipped row 4 ($90). Extend the SUM range through C4."}
                            {activeLab === "python" &&
                              "Dividing by len(values) - 1 inflated the mean to 108.0. Divide by len(values) instead."}
                          </p>
                        </div>
                        <div className="rounded-xl border border-black/[0.06] bg-sage/60 px-3.5 py-2.5 text-[12.5px] font-medium text-ink-2">
                          Saved to your memory so your next session targets this exact slip.
                        </div>
                      </div>
                    )}

                    {currentLabStatus === "passed" && (
                      <div key="pas" className="lp-panel-in mt-3 space-y-3">
                        <div className="rounded-xl border border-moss/30 bg-white p-4">
                          <div className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-moss">
                            <CheckCircle2 className="size-4" />
                            Passed · Mastery updated
                          </div>
                          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink">
                            {activeLab === "graph" &&
                              "Correct intercept at (2, 0). Your tutor marked Linear Intercepts resolved and unlocked the next step."}
                            {activeLab === "sheet" &&
                              "=SUM(C2:C4) evaluates to $450. Range error cleared from your active review queue."}
                            {activeLab === "python" &&
                              "All 3 hidden assertions passed (81.0). Ready to step up to standard deviation next."}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={advanceLabStatus}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-ink px-4 py-2.5 text-[13.5px] font-semibold text-white shadow-xs transition hover:bg-ink-2 active:scale-[0.98]"
                    >
                      <span>
                        {currentLabStatus === "attempt" && "Run & Grade"}
                        {currentLabStatus === "mistake" && "Apply fix & re-grade"}
                        {currentLabStatus === "passed" && "Try again"}
                      </span>
                      <ArrowRight className="size-4 text-lime" />
                    </button>
                    {currentLabStatus !== "attempt" && (
                      <button
                        type="button"
                        onClick={resetLab}
                        aria-label="Reset lab"
                        className="inline-flex size-10 items-center justify-center rounded-full border border-black/[0.08] bg-white text-ink-2 transition hover:bg-[#f4f2ee]"
                      >
                        <RotateCcw className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================== TAB 3: ADAPTIVE MEMORY ===================== */}
          {activeTab === "adaptive" && (
            <div
              key="adaptive"
              id="tutor-panel-adaptive"
              role="tabpanel"
              aria-labelledby="tutor-tab-adaptive"
              className="lp-panel-in grid gap-5 lg:grid-cols-[1.15fr_0.95fr] lg:gap-6"
            >
              {/* Left: Clickable Mastery Concepts */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-moss">
                    Your Mastery Map
                  </span>
                  <span className="text-[12.5px] text-muted">Tap a concept</span>
                </div>

                <div className="space-y-2.5">
                  {CONCEPTS.map((concept) => {
                    const selected = concept.id === currentConcept.id;
                    return (
                      <button
                        key={concept.id}
                        type="button"
                        onClick={() => setSelectedConceptId(concept.id)}
                        className={
                          "w-full rounded-2xl border p-4 text-left transition duration-200 " +
                          (selected
                            ? "border-ink/25 bg-[#f7f6f1] shadow-2xs ring-1 ring-ink/10"
                            : "border-black/[0.07] bg-white hover:border-black/[0.14] hover:bg-[#fcfbf8]")
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[14.5px] font-bold text-ink">
                            {concept.name}
                          </span>
                          <span
                            className={
                              "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold " +
                              LEVEL_STYLES[concept.level]
                            }
                          >
                            {concept.level}
                          </span>
                        </div>

                        <div className="mt-3 flex items-center gap-3">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/[0.07]">
                            <div
                              className="h-full rounded-full bg-ink transition-all duration-500"
                              style={{ width: concept.mastery + "%" }}
                            />
                          </div>
                          <span className="w-10 text-right font-mono text-[13px] font-bold text-ink-2">
                            {concept.mastery}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Saved Mistake + Autonomous Next Step */}
              <div
                key={currentConcept.id}
                className="lp-panel-in flex flex-col justify-between gap-4 rounded-2xl border border-black/[0.07] bg-[#f7f6f1] p-4 sm:p-5"
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-moss">
                      Exact Memory · {currentConcept.name}
                    </span>
                    <span
                      className={
                        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold " +
                        LEVEL_STYLES[currentConcept.level]
                      }
                    >
                      {currentConcept.level}
                    </span>
                  </div>

                  <div className="rounded-xl border border-black/[0.06] bg-white p-4">
                    <div className="text-[12px] font-semibold text-muted">
                      Remembered from your last session
                    </div>
                    <p className="mt-1.5 text-[14px] leading-relaxed text-ink">
                      “{currentConcept.mistake}”
                    </p>
                  </div>

                  <div className="rounded-xl border border-moss/25 bg-white p-4 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wider text-moss">
                      <Sparkles className="size-3.5" />
                      Recommended Next Step
                    </div>
                    <div className="mt-1.5 text-[15.5px] font-bold text-ink">
                      {currentConcept.nextTitle}
                    </div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-ink/75">
                      {currentConcept.nextDetail}
                    </p>
                  </div>
                </div>

                <div className="inline-flex w-full items-center justify-between rounded-full bg-ink px-4 py-3 text-[13.5px] font-semibold text-white">
                  <span>{currentConcept.actionLabel}</span>
                  <ArrowRight className="size-4 text-lime" />
                </div>
              </div>
            </div>
          )}

          {/* ===================== TAB 4: CITED NOTES ===================== */}
          {activeTab === "notes" && (
            <div
              key="notes"
              id="tutor-panel-notes"
              role="tabpanel"
              aria-labelledby="tutor-tab-notes"
              className="lp-panel-in grid gap-5 lg:grid-cols-[1.05fr_1fr] lg:gap-6"
            >
              {/* Left: Tutor Answer with Interactive Citation Chips */}
              <div className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#fcfbf8] p-4 sm:p-5">
                <div>
                  <div className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-moss">
                    Grounded Tutor Answer
                  </div>
                  <div className="mt-2.5 rounded-xl border border-black/[0.06] bg-white px-3.5 py-3 text-[14px] font-semibold text-ink">
                    “How can I tell if a linear function is decreasing just from its equation?”
                  </div>

                  <div className="mt-4 space-y-3 text-[14px] leading-[1.65] text-ink-2">
                    <p>
                      Look directly at the slope <span className="font-mono font-semibold text-ink">m</span>{" "}
                      in <span className="font-mono font-semibold text-ink">y = mx + b</span>. Whenever{" "}
                      <span className="font-mono font-semibold text-ink">m &lt; 0</span>, the function is
                      strictly decreasing{" "}
                      <button
                        type="button"
                        onClick={() => setActiveCitation("p12")}
                        className={
                          "inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[12px] font-bold transition " +
                          (activeCitation === "p12"
                            ? "bg-ink text-lime"
                            : "bg-sage text-moss hover:bg-lime/50")
                        }
                      >
                        [p. 12]
                      </button>
                      .
                    </p>
                    <p>
                      Reading the graph left to right confirms this visually—points step downward as{" "}
                      <span className="font-mono font-semibold text-ink">x</span> increases{" "}
                      <button
                        type="button"
                        onClick={() => setActiveCitation("slide8")}
                        className={
                          "inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[12px] font-bold transition " +
                          (activeCitation === "slide8"
                            ? "bg-ink text-lime"
                            : "bg-sage text-moss hover:bg-lime/50")
                        }
                      >
                        [Slide 8]
                      </button>
                      .
                    </p>
                    <p>
                      Even if the intercept <span className="font-mono font-semibold text-ink">+4</span>{" "}
                      is positive, it only shifts the line upward—the negative slope controls the direction{" "}
                      <button
                        type="button"
                        onClick={() => setActiveCitation("vid0415")}
                        className={
                          "inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[12px] font-bold transition " +
                          (activeCitation === "vid0415"
                            ? "bg-ink text-lime"
                            : "bg-sage text-moss hover:bg-lime/50")
                        }
                      >
                        [04:15]
                      </button>
                      .
                    </p>
                  </div>
                </div>

                {/* Quick citation chip bar */}
                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-3.5">
                  <span className="text-[12.5px] font-medium text-muted">Jump to source:</span>
                  {(["p12", "slide8", "vid0415"] as const).map((cid) => (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => setActiveCitation(cid)}
                      className={
                        "rounded-full px-3 py-1 font-mono text-[12px] font-bold transition " +
                        (activeCitation === cid
                          ? "bg-ink text-lime shadow-2xs"
                          : "border border-black/[0.08] bg-white text-ink-2 hover:bg-sage/60")
                      }
                    >
                      {CITATIONS[cid].chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right: Source Material Pane with Live Highlight */}
              <div className="rounded-2xl border border-black/[0.07] bg-[#f7f6f1] p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-moss">
                    Your Indexed Sources
                  </span>
                  <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-moss">
                    <Check className="size-3.5" />
                    Verified match
                  </span>
                </div>

                <div className="mt-3.5 space-y-3">
                  {(["p12", "slide8", "vid0415"] as const).map((cid) => {
                    const item = CITATIONS[cid];
                    const highlighted = activeCitation === cid;
                    return (
                      <button
                        key={cid}
                        type="button"
                        onClick={() => setActiveCitation(cid)}
                        className={
                          "w-full rounded-xl border p-3.5 text-left transition duration-200 " +
                          (highlighted
                            ? "border-moss/40 bg-lime/25 ring-1 ring-moss/25 shadow-2xs"
                            : "border-black/[0.06] bg-white/85 hover:bg-white")
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[13px] font-bold text-ink">{item.source}</span>
                          <span className="rounded-full bg-white/90 px-2 py-0.5 font-mono text-[11px] font-bold text-moss">
                            {item.chip}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11.5px] font-medium text-muted">
                          {item.location}
                        </div>
                        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
                          “{item.excerpt}”
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
