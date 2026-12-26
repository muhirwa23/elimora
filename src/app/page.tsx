import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  Code2,
  Layers,
  LineChart,
  Plus,
  Sparkles,
  Table2,
  Volume2,
} from "lucide-react";
import { Logo } from "@/components/ui";
import { ProductShowcase } from "@/components/landing/ProductShowcase";
import { ScrollReveal } from "@/components/landing/ScrollReveal";
import "./landing.css";

export const metadata: Metadata = {
  title: { absolute: "Algojua · An AI tutor made for you" },
  description:
    "Turn your PDFs, YouTube videos, slides, and notes into live whiteboard lessons, interactive graph, spreadsheet, and Python labs, cited answers, and adaptive practice.",
  openGraph: {
    title: "Algojua · An AI tutor made for you",
    description:
      "Your personal AI tutor with live whiteboard lessons, 3D models, interactive labs, exact mistake memory, and cited study tools.",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "Algojua" }],
  },
};

const pillBtn =
  "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition duration-200 active:scale-[0.98] whitespace-nowrap focus-visible:outline-offset-4";
const delay = (ms: number) => ({ "--d": ms + "ms" }) as CSSProperties;

const STEPS = [
  {
    num: "01",
    title: "Bring your own materials",
    body: "Upload PDFs, slides, Word documents, or paste a YouTube link. Algojua indexes every page and timestamp right away.",
  },
  {
    num: "02",
    title: "Learn with your AI tutor",
    body: "Watch step-by-step narrated whiteboard lessons, explore 3D models, ask questions anytime, and practice inside real interactive labs.",
  },
  {
    num: "03",
    title: "Master what comes next",
    body: "Your tutor remembers your exact mistakes, adjusts difficulty smoothly, and recommends the right lesson, lab, or review set next.",
  },
];

const FAQS = [
  {
    q: "What is Algojua?",
    a: "Algojua is a personal AI tutor that turns your own learning materials into live whiteboard lessons, interactive labs, cited Q&A, flashcards, quizzes, and timed practice tests.",
  },
  {
    q: "What kinds of materials can I study with?",
    a: "You can upload PDFs, slides, Word documents, and personal notes, or add YouTube videos. Every answer stays grounded in your material with clickable page or timestamp citations.",
  },
  {
    q: "How do the interactive labs work?",
    a: "Lessons include hands-on Graph, Spreadsheet, and in-browser Python (Pyodide) labs. You plot equations, write live formulas, or run real Python code and get graded feedback immediately.",
  },
  {
    q: "How does the adaptive tutor pick what I study next?",
    a: "Algojua tracks mastery per concept along with the exact misconceptions you had. It calibrates difficulty between Building confidence, At your level, and Stretch, and picks your next lesson or lab automatically.",
  },
  {
    q: "Can I interrupt a lesson to ask a question?",
    a: "Yes. Tap Raise hand during any whiteboard lesson to pause narration, ask your question in plain language, and get a cited answer before jumping right back in.",
  },
  {
    q: "Does Algojua create flashcards, quizzes, and practice exams?",
    a: "Yes. From any uploaded material, your tutor generates spaced-repetition flashcards, topic quizzes, and timed practice tests that feed results back into your adaptive memory.",
  },
];

export default function Landing() {
  return (
    <div className="lp min-h-screen overflow-x-clip bg-white text-ink selection:bg-lime/70">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>

      {/* Ambi-style seamless floating top navbar over warm stone hero canvas */}
      <header className="sticky top-0 z-40 border-b border-black/[0.04] bg-[#f4f2ee]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link prefetch={false} href="/" aria-label="Algojua home" className="rounded-lg">
            <Logo />
          </Link>

          <nav className="hidden items-center gap-8 text-[14px] font-medium text-ink/75 md:flex" aria-label="Primary">
            <a href="#workspace-preview" className="transition hover:text-ink">Workspace</a>
            <a href="#features" className="transition hover:text-ink">Features</a>
            <a href="#labs" className="transition hover:text-ink">Labs</a>
            <a href="#how" className="transition hover:text-ink">How it works</a>
            <a href="#faq" className="transition hover:text-ink">FAQ</a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              prefetch={false}
              href="/login"
              className={pillBtn + " h-10 border border-ink/20 bg-transparent px-4 text-[13.5px] font-medium text-ink hover:bg-ink/5 sm:px-5"}
            >
              Sign in
            </Link>
            <Link
              prefetch={false}
              href="/signup"
              className={pillBtn + " h-10 bg-ink px-4 text-[13.5px] font-medium text-white hover:bg-ink-2 sm:px-5"}
            >
              Start for free
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        {/* Ambi-inspired full-viewport spatial editorial hero */}
        <section className="relative flex min-h-[calc(100svh-72px)] min-h-[620px] items-center justify-center overflow-hidden bg-[#f4f2ee] px-5 py-20 sm:min-h-[680px] sm:px-8">
          {/* Subtle radial warmth */}
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_50%_45%,rgba(255,255,255,0.65),transparent_75%)]"
            aria-hidden
          />

          {/* Spatial floating 3D artifacts around the centered editorial headline */}
          <div className="pointer-events-none absolute inset-0 mx-auto max-w-[1440px]" aria-hidden>
            {/* 1. Left mid-upper: crisp angled 3D study photo in Ken Burns motion */}
            <div className="lp-ambi-drift absolute -left-6 top-[4%] w-[104px] sm:left-[5%] sm:top-[17%] sm:w-[155px] lg:left-[7%] lg:w-[178px]" style={delay(0)}>
              <div className="lp-tilt-left overflow-hidden rounded-[22px] border border-white/70 bg-white shadow-[0_24px_50px_-24px_rgb(16_43_43/0.28)]">
                <div className="aspect-[3/4] w-full overflow-hidden">
                  <img
                    src="/images/landing/hero-study-motion.jpg"
                    alt=""
                    loading="eager"
                    decoding="async"
                    className="lp-ken-burns h-full w-full object-cover object-[35%_22%]"
                  />
                </div>
              </div>
            </div>

            {/* 2. Upper-left depth-of-field softly blurred background card (desktop) */}
            <div className="lp-ambi-drift-rev absolute left-[24%] top-[10%] hidden w-[96px] opacity-65 blur-[6px] md:block lg:left-[28%] lg:w-[112px]" style={delay(400)}>
              <div className="lp-tilt-left overflow-hidden rounded-[18px] bg-white">
                <div className="aspect-[3/4] w-full overflow-hidden">
                  <img
                    src="/images/landing/whiteboard-3d.jpg"
                    alt=""
                    loading="eager"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            </div>

            {/* 3. Top-right: angled 3D tile + overlapping crisp white floating tutor card */}
            <div className="lp-ambi-drift-rev absolute -right-5 top-[7%] sm:right-[10%] sm:top-[6%] lg:right-[15%] lg:top-[5%]" style={delay(250)}>
              <div className="relative">
                <div className="lp-tilt-right w-[112px] overflow-hidden rounded-[20px] border border-white/70 bg-white shadow-[0_20px_45px_-22px_rgb(16_43_43/0.25)] sm:w-[132px] lg:w-[144px]">
                  <div className="aspect-[4/5] w-full overflow-hidden">
                    <img
                      src="/images/landing/cited-notes.jpg"
                      alt=""
                      loading="eager"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  </div>
                </div>
                <div className="absolute -bottom-10 right-2 hidden w-[138px] rounded-2xl border border-black/[0.06] bg-white/95 p-3 shadow-[0_14px_34px_-18px_rgb(16_43_43/0.22)] backdrop-blur-md sm:block">
                  <div className="text-[11px] font-bold text-ink">Adaptive step</div>
                  <div className="mt-0.5 text-[10.5px] leading-snug text-muted">Graph Lab · At your level</div>
                  <div className="mt-2 flex items-center gap-1">
                    <span className="size-4 rounded-full bg-sage" />
                    <span className="size-4 rounded-full bg-lime" />
                    <span className="size-4 rounded-full bg-mint" />
                    <span className="size-4 rounded-full bg-ink/15" />
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Bottom-left: crisp white floating study card */}
            <div className="lp-ambi-drift absolute bottom-[9%] left-[12%] hidden w-[134px] rounded-2xl border border-black/[0.06] bg-white/95 p-3 shadow-[0_18px_40px_-22px_rgb(16_43_43/0.22)] md:block lg:left-[17%]" style={delay(600)}>
              <div className="text-[9.5px] font-semibold text-muted">Cited notes</div>
              <div className="mt-0.5 text-[11.5px] font-bold leading-tight text-ink">Chapter 4 Summary &amp; Lab</div>
              <div className="mt-2 overflow-hidden rounded-lg">
                <img
                  src="/images/landing/labs-studio.jpg"
                  alt=""
                  loading="eager"
                  decoding="async"
                  className="aspect-[16/10] w-full object-cover"
                />
              </div>
            </div>

            {/* 5. Bottom-right: larger angled 3D visual tile + subtle orbital dot field */}
            <div className="lp-ambi-drift absolute -bottom-4 -right-6 w-[140px] sm:bottom-[6%] sm:right-[7%] sm:w-[175px] lg:right-[10%] lg:w-[205px]" style={delay(350)}>
              <svg viewBox="0 0 180 180" className="lp-spin-slow absolute -right-10 -top-14 hidden size-40 text-ink/20 sm:block" fill="none">
                <circle cx="90" cy="90" r="76" stroke="currentColor" strokeWidth="1" strokeDasharray="3 10" />
                <circle cx="90" cy="90" r="56" stroke="currentColor" strokeWidth="1" strokeDasharray="2 9" />
                <circle cx="90" cy="90" r="36" stroke="currentColor" strokeWidth="1" strokeDasharray="2 8" />
              </svg>
              <div className="lp-tilt-right relative overflow-hidden rounded-[24px] border border-white/70 bg-white shadow-[0_26px_55px_-24px_rgb(16_43_43/0.28)]">
                <div className="aspect-[3/4] w-full overflow-hidden">
                  <img
                    src="/images/landing/adaptive-memory.jpg"
                    alt=""
                    loading="eager"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            </div>

            {/* 6. Mobile bottom-left soft depth-of-field edge card */}
            <div className="lp-ambi-drift-rev absolute -bottom-6 -left-8 w-[112px] opacity-65 blur-[5px] sm:hidden" style={delay(500)}>
              <div className="lp-tilt-left overflow-hidden rounded-[18px] bg-white">
                <div className="aspect-[3/4] w-full overflow-hidden">
                  <img
                    src="/images/landing/whiteboard-3d.jpg"
                    alt=""
                    loading="eager"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Centered monumental editorial copy + single calm pill CTA */}
          <div className="relative z-10 mx-auto max-w-3xl text-center">
            <h1
              className="lp-rise font-display text-[36px] font-medium leading-[1.08] tracking-[-0.035em] text-ink sm:text-[58px] lg:text-[68px]"
              style={delay(60)}
            >
              Meet Algojua
              <br />
              your AI Tutor
            </h1>

            <p
              className="lp-rise mx-auto mt-6 max-w-lg text-[15.5px] leading-[1.6] text-ink/75 sm:text-[17px]"
              style={delay(150)}
            >
              Algojua works from your own notes, PDFs, slides, and videos. It teaches live on a whiteboard, grades interactive labs, and remembers your exact mistakes—so your next session never starts from zero.
            </p>

            <div className="lp-rise mt-8 flex items-center justify-center" style={delay(230)}>
              <Link
                prefetch={false}
                href="/signup"
                className={pillBtn + " h-11 bg-ink px-7 text-[14.5px] font-medium text-white shadow-[0_12px_30px_-14px_rgb(16_43_43/0.45)] hover:bg-ink-2 sm:h-12 sm:px-8"}
              >
                Start learning free
              </Link>
            </div>
          </div>
        </section>

        {/* Interactive Tutor Workspace Preview */}
        <section className="border-t border-black/[0.05] bg-gradient-to-b from-[#f4f2ee] via-[#f8f7f4] to-white py-16 sm:py-24 lg:py-28">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto mb-9 max-w-2xl text-center sm:mb-12" data-reveal>
              <div className="inline-flex items-center gap-2 rounded-full border border-black/[0.08] bg-white/85 px-3.5 py-1 text-[12px] font-semibold text-moss shadow-2xs">
                <span className="lp-pulse-dot size-1.5 rounded-full bg-moss" />
                Interactive preview
              </div>
              <h2 className="mt-4 text-[30px] font-extrabold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[42px]">
                Explore your tutor workspace
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink/70 sm:text-[16.5px]">
                Step through a live whiteboard lesson, grade an interactive lab, inspect adaptive memory, and verify cited notes.
              </p>
            </div>
            <div data-reveal style={delay(80)}>
              <ProductShowcase />
            </div>
          </div>
        </section>
        {/* Feature Showcase — Studio 3D editorial graphics + smooth motion */}
        <section id="features" className="scroll-mt-20 py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center" data-reveal>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.07] bg-[#f7f7f5] px-3 py-1 text-[12px] font-semibold text-moss">
                <Sparkles className="size-3.5" />
                Tutor features
              </div>
              <h2 className="mt-4 text-[34px] font-extrabold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[48px]">
                Save hours, learn smarter.
              </h2>
              <p className="mt-4 text-[16px] leading-relaxed text-muted sm:text-[17.5px]">
                From live step-by-step teaching to hands-on labs and exact mistake memory, your tutor handles every step of learning.
              </p>
            </div>

            <div className="mt-14 space-y-6">
              {/* Feature 1: Live Whiteboard & Voice Tutor */}
              <div
                data-reveal
                className="lp-art-card group grid items-center gap-8 rounded-[30px] border border-black/[0.06] bg-[#f7f7f5] p-6 sm:p-10 lg:grid-cols-[0.95fr_1.1fr]"
              >
                <div>
                  <div className="inline-flex size-11 items-center justify-center rounded-2xl bg-white text-ink shadow-2xs">
                    <Volume2 className="size-5 text-moss" />
                  </div>
                  <h3 className="mt-5 text-[25px] font-extrabold tracking-tight text-ink sm:text-[30px]">
                    Live whiteboard &amp; voice tutor
                  </h3>
                  <p className="mt-3 text-[15.5px] leading-relaxed text-muted">
                    Watch concepts unfold step by step on a live board with spoken explanations, rotatable 3D models, and Raise Hand Q&amp;A whenever you want to pause and ask why.
                  </p>
                  <ul className="mt-6 space-y-2.5 text-[14.5px] text-ink-2">
                    <li className="flex items-center gap-2.5"><Check className="size-4 shrink-0 text-moss" /> Narrated step-by-step whiteboard lessons</li>
                    <li className="flex items-center gap-2.5"><Check className="size-4 shrink-0 text-moss" /> Interactive 3D models for spatial intuition</li>
                    <li className="flex items-center gap-2.5"><Check className="size-4 shrink-0 text-moss" /> Pause anytime with Raise Hand Q&amp;A</li>
                  </ul>
                </div>

                <div className="relative overflow-hidden rounded-[22px] border border-black/[0.07] bg-white shadow-[0_18px_48px_-28px_rgb(16_43_43/0.2)]">
                  <div className="aspect-[4/3] w-full overflow-hidden">
                    <img
                      src="/images/landing/whiteboard-3d.jpg"
                      alt="Illustration of an interactive emerald glass whiteboard beside a floating 3D geometric model"
                      loading="eager"
                      decoding="async"
                      className="lp-art-img h-full w-full object-cover"
                    />
                  </div>
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-ink/25 via-ink/5 to-transparent" />
                  <div className="lp-float absolute bottom-3.5 left-3.5 right-3.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/60 bg-white/90 px-3 py-1 text-[11.5px] font-semibold text-ink shadow-xs backdrop-blur-md">
                      <span className="size-1.5 rounded-full bg-moss" />
                      Live board · Voice + 3D
                    </span>
                    <span className="rounded-full border border-white/50 bg-ink/80 px-2.5 py-1 text-[10.5px] font-medium text-white/90 backdrop-blur-md">
                      Illustration
                    </span>
                  </div>
                </div>
              </div>

              {/* Feature 2: Built-in Interactive Labs */}
              <div
                id="labs"
                data-reveal
                className="lp-art-card group scroll-mt-24 grid items-center gap-8 rounded-[30px] border border-black/[0.06] bg-[#f7f7f5] p-6 sm:p-10 lg:grid-cols-[1.1fr_0.95fr]"
              >
                <div className="relative order-2 overflow-hidden rounded-[22px] border border-black/[0.07] bg-white shadow-[0_18px_48px_-28px_rgb(16_43_43/0.2)] lg:order-1">
                  <div className="aspect-[4/3] w-full overflow-hidden">
                    <img
                      src="/images/landing/labs-studio.jpg"
                      alt="Illustration of interactive graph, spreadsheet, and Python code lab modules"
                      loading="eager"
                      decoding="async"
                      className="lp-art-img h-full w-full object-cover"
                    />
                  </div>
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-ink/25 via-ink/5 to-transparent" />
                  <div className="lp-float-slow absolute bottom-3.5 left-3.5 right-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink shadow-xs backdrop-blur-md">
                        <LineChart className="size-3 text-moss" /> Graph
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink shadow-xs backdrop-blur-md">
                        <Table2 className="size-3 text-moss" /> Spreadsheet
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink shadow-xs backdrop-blur-md">
                        <Code2 className="size-3 text-moss" /> Python
                      </span>
                    </div>
                    <span className="rounded-full border border-white/50 bg-ink/80 px-2.5 py-1 text-[10.5px] font-medium text-white/90 backdrop-blur-md">
                      Illustration
                    </span>
                  </div>
                </div>

                <div className="order-1 lg:order-2">
                  <div className="inline-flex size-11 items-center justify-center rounded-2xl bg-white text-ink shadow-2xs">
                    <Layers className="size-5 text-moss" />
                  </div>
                  <h3 className="mt-5 text-[25px] font-extrabold tracking-tight text-ink sm:text-[30px]">
                    Built-in interactive labs
                  </h3>
                  <p className="mt-3 text-[15.5px] leading-relaxed text-muted">
                    Practice by doing right inside your lesson. Plot equations, build spreadsheet formulas, and run real Python in your browser with instant feedback that updates your tutor&rsquo;s memory.
                  </p>
                  <div className="mt-6 space-y-2.5">
                    {[
                      { label: "Graph Lab", sample: "y = -2x + 4 → (2, 0) ✓" },
                      { label: "Spreadsheet Lab", sample: "=SUM(C2:C4) → 219 ✓" },
                      { label: "Python (Pyodide)", sample: "sample_mean() → 81.0 ✓" },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between gap-3 rounded-2xl border border-black/[0.06] bg-white px-4 py-2.5 text-[12.5px]">
                        <span className="font-bold text-ink">{row.label}</span>
                        <span className="font-mono text-[11.5px] text-moss">{row.sample}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Features 3 & 4 side-by-side with studio 3D editorial panels */}
              <div className="grid gap-6 lg:grid-cols-2">
                {/* Adaptive Memory */}
                <div
                  data-reveal
                  className="lp-art-card group flex flex-col justify-between overflow-hidden rounded-[30px] border border-black/[0.06] bg-[#f7f7f5] p-6 sm:p-8"
                >
                  <div className="relative overflow-hidden rounded-[22px] border border-black/[0.07] bg-white shadow-[0_14px_40px_-26px_rgb(16_43_43/0.2)]">
                    <div className="aspect-[4/3] w-full overflow-hidden">
                      <img
                        src="/images/landing/adaptive-memory.jpg"
                        alt="Illustration of an adaptive learning path connecting concept nodes toward mastery"
                        loading="eager"
                        decoding="async"
                        className="lp-art-img h-full w-full object-cover"
                      />
                    </div>
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-ink/25 via-ink/5 to-transparent" />
                    <div className="lp-float absolute bottom-3 left-3 right-3 flex flex-wrap items-center gap-1.5" style={delay(300)}>
                      <span className="rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink-3 backdrop-blur-md">Building confidence</span>
                      <span className="rounded-full bg-ink px-2.5 py-1 text-[11px] font-bold text-lime shadow-xs">At your level</span>
                      <span className="rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink-3 backdrop-blur-md">Stretch</span>
                    </div>
                  </div>

                  <div className="mt-6">
                    <div className="inline-flex size-10 items-center justify-center rounded-2xl bg-white text-ink shadow-2xs">
                      <Brain className="size-5 text-moss" />
                    </div>
                    <h3 className="mt-4 text-[23px] font-extrabold tracking-tight text-ink sm:text-[26px]">
                      Adaptive memory that knows your mistakes
                    </h3>
                    <p className="mt-2.5 text-[15px] leading-relaxed text-muted">
                      Remembers exact misconceptions across sessions, calibrates difficulty automatically, and picks your next lesson or lab so you never waste time repeating what you already know.
                    </p>
                  </div>
                </div>

                {/* Cited Answers, Flashcards & Practice Tests */}
                <div
                  data-reveal
                  style={delay(90)}
                  className="lp-art-card group flex flex-col justify-between overflow-hidden rounded-[30px] border border-black/[0.06] bg-[#f7f7f5] p-6 sm:p-8"
                >
                  <div className="relative overflow-hidden rounded-[22px] border border-black/[0.07] bg-white shadow-[0_14px_40px_-26px_rgb(16_43_43/0.2)]">
                    <div className="aspect-[4/3] w-full overflow-hidden">
                      <img
                        src="/images/landing/cited-notes.jpg"
                        alt="Illustration of translucent study pages, emerald flashcards, and a magnifying glass"
                        loading="eager"
                        decoding="async"
                        className="lp-art-img h-full w-full object-cover"
                      />
                    </div>
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-ink/25 via-ink/5 to-transparent" />
                    <div className="lp-float-slow absolute bottom-3 left-3 right-3 flex flex-wrap items-center gap-1.5" style={delay(500)}>
                      <span className="rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink backdrop-blur-md">Cited chat</span>
                      <span className="rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink backdrop-blur-md">Spaced flashcards</span>
                      <span className="rounded-full border border-white/60 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-ink backdrop-blur-md">Practice exams</span>
                    </div>
                  </div>

                  <div className="mt-6">
                    <div className="inline-flex size-10 items-center justify-center rounded-2xl bg-white text-ink shadow-2xs">
                      <BookOpen className="size-5 text-moss" />
                    </div>
                    <h3 className="mt-4 text-[23px] font-extrabold tracking-tight text-ink sm:text-[26px]">
                      Cited answers, flashcards &amp; practice tests
                    </h3>
                    <p className="mt-2.5 text-[15px] leading-relaxed text-muted">
                      Every answer points back to the exact page or video timestamp in your own materials—paired with spaced flashcards, quick quizzes, and timed practice exams.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Simple 3-step How It Works */}
        <section id="how" className="scroll-mt-20 border-t border-black/[0.06] py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center" data-reveal>
              <h2 className="text-[32px] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[42px]">
                How your AI tutor works
              </h2>
              <p className="mt-3 text-[16px] text-muted">
                Drop in any material and start learning in under a minute.
              </p>
            </div>

            <div className="mt-12 grid gap-5 md:grid-cols-3">
              {STEPS.map((step, idx) => (
                <div
                  key={step.num}
                  data-reveal
                  style={delay(idx * 90)}
                  className="lp-art-card rounded-[24px] border border-black/[0.06] bg-[#f7f7f5] p-6 sm:p-7"
                >
                  <span className="inline-flex size-10 items-center justify-center rounded-full bg-white font-display text-[13.5px] font-extrabold text-ink shadow-2xs">
                    {step.num}
                  </span>
                  <h3 className="mt-5 text-[19px] font-extrabold tracking-tight text-ink">
                    {step.title}
                  </h3>
                  <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted">
                    {step.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Clean YouLearn-style FAQs */}
        <section id="faq" className="scroll-mt-20 border-t border-black/[0.06] py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <h2 data-reveal className="text-center text-[32px] font-extrabold tracking-[-0.03em] text-ink sm:text-[42px]">
              FAQs
            </h2>

            <div className="mt-10 space-y-2.5" data-reveal>
              {FAQS.map((item) => (
                <details
                  key={item.q}
                  className="lp-faq rounded-2xl border border-black/[0.06] bg-[#f7f7f5] px-5 py-4 transition hover:border-black/[0.12]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold text-ink">
                    <span>{item.q}</span>
                    <Plus className="lp-faq-plus size-4 shrink-0 text-muted transition-transform duration-200" />
                  </summary>
                  <p className="mt-3 pr-6 text-[14.5px] leading-relaxed text-muted">
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Calm final conversion CTA */}
        <section className="border-t border-black/[0.06] py-20 sm:py-28">
          <div className="mx-auto max-w-2xl px-4 text-center sm:px-6" data-reveal>
            <h2 className="text-[36px] font-extrabold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[50px]">
              Learn smarter, faster, easier.
            </h2>
            <p className="mt-4 text-[16px] leading-relaxed text-muted">
              Bring your notes, slides, or videos and let your AI tutor guide every step.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                prefetch={false}
                href="/signup"
                className={pillBtn + " group h-12 w-full bg-ink px-8 text-[15px] text-white shadow-[0_10px_28px_-12px_rgb(16_43_43/0.45)] hover:bg-ink-2 sm:w-auto"}
              >
                Start learning free
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link
                prefetch={false}
                href="/login"
                className={pillBtn + " h-12 w-full border border-black/[0.12] bg-white px-7 text-[15px] text-ink hover:bg-[#f7f7f5] sm:w-auto"}
              >
                Sign in
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Ultra-minimal footer */}
      <footer className="border-t border-black/[0.06] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div>
            <Logo />
            <p className="mt-3 text-[13px] text-muted">
              © {new Date().getFullYear()} Algojua. Your personal AI tutor.
            </p>
          </div>

          <nav aria-label="Footer" className="grid grid-cols-2 gap-10 text-[13.5px] text-ink-3 sm:gap-16">
            <div className="flex flex-col gap-2.5">
              <a href="#features" className="transition hover:text-ink">Features</a>
              <a href="#labs" className="transition hover:text-ink">Interactive labs</a>
              <a href="#how" className="transition hover:text-ink">How it works</a>
              <a href="#faq" className="transition hover:text-ink">FAQ</a>
            </div>
            <div className="flex flex-col gap-2.5">
              <Link prefetch={false} href="/signup" className="transition hover:text-ink">Start learning</Link>
              <Link prefetch={false} href="/login" className="transition hover:text-ink">Sign in</Link>
            </div>
          </nav>
        </div>
      </footer>

      <ScrollReveal />
    </div>
  );
}
