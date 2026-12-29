import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowRight,
  Building2,
  Check,
  FileUp,
  GraduationCap,
  MessageCircleQuestion,
  Plus,
  ShieldCheck,
  Sigma,
  Timer,
  UserRound,
} from "lucide-react";
import { Logo } from "@/components/ui";
import { ScrollReveal } from "@/components/landing/ScrollReveal";
import "./landing.css";

export const metadata: Metadata = {
  title: { absolute: "Algojua · Independent Mastery for Quantitative STEM & Finance" },
  description:
    "Practice with AI. Prove it without AI. Build real exam confidence in quantitative STEM and finance with SymPy-verified practice and supportive coaching.",
  openGraph: {
    title: "Algojua · Independent Mastery for Quantitative STEM & Finance",
    description:
      "Practice with AI. Prove it without AI. Build real exam confidence with SymPy-verified grading, Learn-Then-Prove walkthroughs, and a free 10-minute AI-off readiness check.",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "Algojua" }],
  },
};

const pillBtn =
  "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition duration-200 active:scale-[0.98] whitespace-nowrap focus-visible:outline-offset-4";
const delay = (ms: number) => ({ "--d": ms + "ms" }) as CSSProperties;

const STEPS = [
  {
    num: "01",
    title: "Learn the method",
    body: "New to a topic? Take the optional 3-screen Learn-Then-Prove walkthrough: a short concept, a fully worked similar problem with different numbers, and one completion step checked by SymPy.",
  },
  {
    num: "02",
    title: "Practise with support",
    body: "Take a short moment to think it through first. When you want help, a concise Socratic nudge, a step-by-step check of your working, or a worked example of a similar problem helps you find the next step yourself.",
  },
  {
    num: "03",
    title: "Prove it solo",
    body: "A fresh-seed version of the problem, with new numbers, checks that you can do it yourself. Verified Solo is earned only in proctored in-class quizzes.",
  },
];

const MASTERY = [
  { state: "Not started", body: "No attempt on this topic yet.", tone: "border-line bg-paper text-ink-3" },
  { state: "Practised with help", body: "Solved after a walkthrough, hint or worked example.", tone: "border-amber/50 bg-amber/15 text-ink" },
  { state: "Verified Solo", body: "Solved unaided in a proctored in-class quiz.", tone: "border-moss/40 bg-lime/60 text-ink" },
];

const AUDIENCES = [
  {
    icon: <GraduationCap className="size-5 text-moss" />,
    title: "Kigali Cambridge & IB private schools",
    body: "Teachers get clear visibility into which problems each student solved cold, without AI. Built for schools at $6–$10 per student per term, with Proctored Lab mode or Paper + CSV quiz mode and 1-page Principal Impact Briefs comparing the Week-1 baseline with Week-6 unseen transfer.",
  },
  {
    icon: <Building2 className="size-5 text-moss" />,
    title: "Universities",
    body: "Quantitative courses get the same verified practice, visibility into which problems each student solved cold, 1-in-4 spot checks and lecturer misconception digests, with 1-page Dean Impact Briefs.",
  },
  {
    icon: <UserRound className="size-5 text-moss" />,
    title: "Self-directed learners",
    body: "Take the free 10-minute AI-off readiness check, or bring your own study list or private notes and route them into verified SymPy skill templates.",
  },
];

const TRACKS = ["NESA S6", "IGCSE 0580", "IB AA SL", "Quantitative finance & accounting skills"];

const FAQS = [
  {
    q: "What is Algojua's Independent Mastery System?",
    a: "It is a practice system for quantitative STEM and finance that checks whether you can solve unseen problems on your own. Answers are graded symbolically by SymPy, and mastery is only verified when you solve problems without help.",
  },
  {
    q: "How is grading verified?",
    a: "Every problem comes from a parametric template. SymPy checks your answer for mathematical equivalence, so grading does not depend on an AI model guessing. You type answers with a visual math keyboard, with no raw LaTeX needed.",
  },
  {
    q: "What if I'm new to a topic?",
    a: "Choose \"I'm new to this\" on a topic's first attempt to open the optional 3-screen Learn-Then-Prove walkthrough. It ends with a fresh-seed solo attempt, and the topic stays at Practised with help.",
  },
  {
    q: "How does Verified Solo work?",
    a: "Practice moves a topic from Not started to Practised with help. Verified Solo is earned only in proctored in-class quizzes, in a computer lab with AI off or on paper with CSV score import, followed by a spaced re-check 14–21 days later.",
  },
  {
    q: "What happens when I upload my own notes?",
    a: "Topics that match verified templates go to the SymPy-verified Quant Track. Topics that don't match open in clearly labelled Guided Concept Mode, which is study support only: never graded and never counted toward mastery. Your uploads stay private to you.",
  },
  {
    q: "What is the free readiness check?",
    a: "Five timed parametric questions for a track you choose, with AI off and no hints on the cold run, plus an optional hinted retry. You get a Readiness Card comparing cold and hinted results that you can share on WhatsApp. It is self-tested, not proctored.",
  },
];

function FeatureIcon({ children }: { children: ReactNode }) {
  return <div className="inline-flex size-11 items-center justify-center rounded-2xl bg-paper text-ink shadow-2xs">{children}</div>;
}

export default function Landing() {
  return (
    <div className="lp min-h-screen overflow-x-clip bg-cream text-ink selection:bg-lime/70">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-paper"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-line/70 bg-cream/85 backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link prefetch={false} href="/" aria-label="Algojua home" className="rounded-lg">
            <Logo />
          </Link>

          <nav className="hidden items-center gap-7 text-[14px] font-medium text-ink/75 lg:flex" aria-label="Primary">
            <a href="#features" className="transition hover:text-ink">Features</a>
            <a href="#mastery" className="transition hover:text-ink">Mastery</a>
            <a href="#schools" className="transition hover:text-ink">For schools</a>
            <a href="#upload" className="transition hover:text-ink">Your uploads</a>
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
              href="/readiness"
              className={pillBtn + " hidden h-10 bg-ink px-4 text-[13.5px] font-medium text-paper hover:bg-ink-2 sm:inline-flex sm:px-5"}
            >
              Readiness check
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="relative overflow-hidden bg-cream px-5 pb-16 pt-16 sm:px-8 sm:pb-24 sm:pt-24">
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_50%_35%,rgba(255,254,250,0.9),transparent_75%)]"
            aria-hidden
          />
          <div className="relative mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-line bg-paper px-3 py-1 text-[12.5px] font-semibold text-ink-2">
                <span className="size-1.5 rounded-full bg-moss" />
                Algojua Independent Mastery System
              </span>
              <h1 className="mt-5 text-[40px] font-extrabold leading-[1.04] tracking-[-0.035em] text-ink sm:text-[56px] lg:text-[62px]">
                Practice with AI. Prove it without AI.
              </h1>
              <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted sm:text-[19px]">
                Build real exam confidence in quantitative STEM and finance. Practise with supportive AI coaching, then see for yourself what you can solve on your own. Every answer is checked by SymPy, and schools can see which problems each student solved cold.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link
                  prefetch={false}
                  href="/readiness"
                  className={pillBtn + " group h-12 bg-ink px-7 text-[15px] text-paper hover:bg-ink-2"}
                >
                  Free 10-min AI-off readiness check
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <Link
                  prefetch={false}
                  href="/organisations"
                  className={pillBtn + " h-12 border border-ink/20 bg-paper px-7 text-[15px] text-ink hover:bg-sage/60"}
                >
                  For schools and universities
                </Link>
              </div>
              <p className="mt-4 text-[13px] text-muted">Self-tested, not proctored. No sign-up needed to start.</p>
            </div>

            {/* Mastery preview (illustration) */}
            <div className="lp-rise relative rounded-[28px] border border-line bg-paper p-5 shadow-[0_24px_60px_-32px_rgb(16_43_43/0.35)] sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">Topic mastery</span>
                <span className="rounded-full border border-line bg-cream px-2.5 py-0.5 text-[11px] font-medium text-muted">Illustration</span>
              </div>
              <ol className="mt-4 space-y-2.5">
                {MASTERY.map((m, i) => (
                  <li key={m.state} className={"flex items-start gap-3 rounded-2xl border px-4 py-3 " + m.tone}>
                    <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-lime">{i + 1}</span>
                    <span>
                      <span className="block text-[14.5px] font-bold">{m.state}</span>
                      <span className="block text-[12.5px] text-muted">{m.body}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-4 rounded-2xl border border-line bg-cream/70 p-4">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-2">
                  <Sigma className="size-4 text-moss" /> SymPy equivalence check
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[13px] text-ink">
                  <span className="rounded-lg bg-paper px-2 py-1">your answer</span>
                  <span className="text-muted">≡</span>
                  <span className="rounded-lg bg-paper px-2 py-1">template answer</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-lime px-2 py-0.5 text-[11.5px] font-bold">
                    <Check className="size-3" /> verified
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20 border-t border-line bg-paper py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center" data-reveal>
              <h2 className="text-[32px] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[42px]">Built for real exam confidence</h2>
              <p className="mt-3 text-[16px] text-muted">Supportive help while you practise, and a clear picture of what you can solve on your own.</p>
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-2">
              <div data-reveal className="lp-art-card rounded-[28px] border border-line bg-cream/60 p-6 sm:p-8">
                <FeatureIcon><Sigma className="size-5 text-moss" /></FeatureIcon>
                <h3 className="mt-5 text-[23px] font-extrabold tracking-tight text-ink sm:text-[26px]">SymPy-verified parametric practice</h3>
                <p className="mt-2.5 text-[15px] leading-relaxed text-muted">
                  Symbolic math grading with zero AI guesswork: SymPy checks equivalence, so answers are never graded by a language model. Enter answers with a visual MathLive keyboard, no raw LaTeX. Worked examples are isomorphic: different numbers, same method.
                </p>
                <ul className="mt-5 space-y-2 text-[14px] text-ink-2">
                  {["Deterministic seeds give each attempt fresh numbers", "Visual math input built for phones and laptops", "Worked examples never reuse the solo problem"].map((t) => (
                    <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-moss" />{t}</li>
                  ))}
                </ul>
              </div>

              <div data-reveal style={delay(90)} className="lp-art-card rounded-[28px] border border-line bg-cream/60 p-6 sm:p-8">
                <FeatureIcon><Timer className="size-5 text-moss" /></FeatureIcon>
                <h3 className="mt-5 text-[23px] font-extrabold tracking-tight text-ink sm:text-[26px]">Supportive coaching &amp; novice walkthrough</h3>
                <p className="mt-2.5 text-[15px] leading-relaxed text-muted">
                  An optional 3-screen Learn-Then-Prove walkthrough for new topics, a 45-second think timer, a &ldquo;Why did that step work?&rdquo; reflection gate, and concise Socratic hints before a fresh-seed solo proof.
                </p>
                <div className="mt-5 grid gap-2 sm:grid-cols-3">
                  {[
                    ["1", "Concept in 3 lines or fewer"],
                    ["2", "Worked similar problem"],
                    ["3", "One completion step"],
                  ].map(([n, t]) => (
                    <div key={n} className="rounded-2xl border border-line bg-paper px-3.5 py-3">
                      <span className="text-[11px] font-bold text-moss">Screen {n}</span>
                      <span className="mt-1 block text-[13px] font-semibold text-ink">{t}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div id="mastery" data-reveal className="lp-art-card scroll-mt-24 rounded-[28px] border border-line bg-cream/60 p-6 sm:p-8 lg:col-span-2">
                <div className="grid gap-8 lg:grid-cols-[1fr_1fr] lg:items-center">
                  <div>
                    <FeatureIcon><ShieldCheck className="size-5 text-moss" /></FeatureIcon>
                    <h3 className="mt-5 text-[23px] font-extrabold tracking-tight text-ink sm:text-[26px]">3-state verified mastery &amp; 1-in-4 spot checks</h3>
                    <p className="mt-2.5 text-[15px] leading-relaxed text-muted">
                      Not Started → Practised with Help → Verified Solo. Verified Solo is earned only in proctored in-class quizzes, with spaced re-checks 14–21 days later. Random 1-in-4 spot checks, 45–60 seconds of voice or typed explanation, feed lecturer misconception digests.
                    </p>
                  </div>
                  <ol className="grid gap-2.5">
                    {MASTERY.map((m, i) => (
                      <li key={m.state} className={"flex items-center gap-3 rounded-2xl border px-4 py-3 " + m.tone}>
                        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-lime">{i + 1}</span>
                        <span className="text-[14.5px] font-bold">{m.state}</span>
                        <span className="ml-auto hidden text-right text-[12.5px] text-muted sm:block">{m.body}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Schools */}
        <section id="schools" className="scroll-mt-20 border-t border-line bg-cream py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center" data-reveal>
              <h2 className="text-[32px] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[42px]">For schools, universities and independent learners</h2>
            </div>
            <div className="mt-12 grid gap-5 md:grid-cols-3">
              {AUDIENCES.map((a, i) => (
                <div key={a.title} data-reveal style={delay(i * 90)} className="lp-art-card rounded-[24px] border border-line bg-paper p-6 sm:p-7">
                  <div className="inline-flex size-10 items-center justify-center rounded-2xl bg-sage">{a.icon}</div>
                  <h3 className="mt-5 text-[19px] font-extrabold tracking-tight text-ink">{a.title}</h3>
                  <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted">{a.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Readiness */}
        <section id="readiness" className="scroll-mt-20 border-t border-line bg-ink py-16 text-paper sm:py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-[1.1fr_0.9fr]">
            <div data-reveal>
              <span className="inline-flex items-center gap-2 rounded-full border border-paper/20 px-3 py-1 text-[12.5px] font-semibold text-lime">
                <Timer className="size-3.5" /> Free · 10 minutes · AI off
              </span>
              <h2 className="mt-5 text-[32px] font-extrabold leading-[1.1] tracking-[-0.03em] sm:text-[42px]">Free 10-minute AI-off Readiness Check</h2>
              <p className="mt-4 text-[16px] leading-relaxed text-paper/75">
                Five timed parametric questions for the track you choose, with no hints on the cold run and an optional hinted retry. Get a shareable Readiness Card comparing cold and hinted results, with a WhatsApp share link.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                {TRACKS.map((t) => (
                  <span key={t} className="rounded-full border border-paper/20 bg-paper/5 px-3 py-1 text-[13px] font-medium text-paper/90">{t}</span>
                ))}
              </div>
              <Link prefetch={false} href="/readiness" className={pillBtn + " group mt-8 h-12 bg-lime px-7 text-[15px] text-ink hover:bg-lime-2"}>
                Start the readiness check
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </div>
            <div data-reveal style={delay(90)} className="rounded-[28px] border border-paper/15 bg-paper p-6 text-ink shadow-[var(--shadow-lift)]">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-muted">Readiness Card</span>
                <span className="rounded-full border border-line bg-cream px-2.5 py-0.5 text-[11px] font-medium text-muted">Illustration</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-lime/60 p-4">
                  <div className="text-[12px] font-semibold text-ink-2">Cold</div>
                  <div className="mt-1 text-[14px] font-bold">Solved with no hints</div>
                </div>
                <div className="rounded-2xl bg-sage p-4">
                  <div className="text-[12px] font-semibold text-ink-2">Hinted</div>
                  <div className="mt-1 text-[14px] font-bold">Optional hinted retry</div>
                </div>
              </div>
              <p className="mt-4 rounded-xl border border-line bg-cream px-3 py-2 text-[13px] font-semibold text-ink-2">Self-tested, not proctored</p>
            </div>
          </div>
        </section>

        {/* Upload routing */}
        <section id="upload" className="scroll-mt-20 border-t border-line bg-paper py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="grid items-start gap-10 lg:grid-cols-[0.9fr_1.1fr]">
              <div data-reveal>
                <FeatureIcon><FileUp className="size-5 text-moss" /></FeatureIcon>
                <h2 className="mt-5 text-[30px] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[38px]">Bring your own study list or notes</h2>
                <p className="mt-3 text-[16px] leading-relaxed text-muted">
                  Upload your own notes or PDFs, or list the topics you are studying. Algojua extracts the text and maps it to existing verified templates. Your uploads stay private to you.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div data-reveal className="rounded-[24px] border border-moss/30 bg-lime/30 p-6">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[11.5px] font-bold text-lime"><Sigma className="size-3" /> Matched topics</span>
                  <h3 className="mt-4 text-[19px] font-extrabold text-ink">Verified Quant Track</h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">Topics that match verified templates are practised and graded by SymPy.</p>
                </div>
                <div data-reveal style={delay(90)} className="rounded-[24px] border border-line bg-cream p-6">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-1 text-[11.5px] font-bold text-ink-2"><MessageCircleQuestion className="size-3" /> Unmatched topics</span>
                  <h3 className="mt-4 text-[19px] font-extrabold text-ink">Guided Concept Mode</h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-muted">Clearly labelled study support only: never graded, never counted toward mastery, and never shown on Readiness Cards.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-20 border-t border-line bg-cream py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center" data-reveal>
              <h2 className="text-[32px] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[42px]">How independent mastery works</h2>
              <p className="mt-3 text-[16px] text-muted">Learn the method, practise with support, then prove it on your own.</p>
            </div>
            <div className="mt-12 grid gap-5 md:grid-cols-3">
              {STEPS.map((step, idx) => (
                <div key={step.num} data-reveal style={delay(idx * 90)} className="lp-art-card rounded-[24px] border border-line bg-paper p-6 sm:p-7">
                  <span className="inline-flex size-10 items-center justify-center rounded-full bg-ink font-display text-[13.5px] font-extrabold text-lime">{step.num}</span>
                  <h3 className="mt-5 text-[19px] font-extrabold tracking-tight text-ink">{step.title}</h3>
                  <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-line bg-paper py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <h2 data-reveal className="text-center text-[32px] font-extrabold tracking-[-0.03em] text-ink sm:text-[42px]">FAQs</h2>
            <div className="mt-10 space-y-2.5" data-reveal>
              {FAQS.map((item) => (
                <details key={item.q} className="lp-faq rounded-2xl border border-line bg-cream/60 px-5 py-4 transition hover:border-moss/40">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold text-ink">
                    <span>{item.q}</span>
                    <Plus className="lp-faq-plus size-4 shrink-0 text-muted transition-transform duration-200" />
                  </summary>
                  <p className="mt-3 pr-6 text-[14.5px] leading-relaxed text-muted">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-line bg-cream py-20 sm:py-28">
          <div className="mx-auto max-w-2xl px-4 text-center sm:px-6" data-reveal>
            <h2 className="text-[36px] font-extrabold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[50px]">Find out what you can solve on your own.</h2>
            <p className="mt-4 text-[16px] leading-relaxed text-muted">Take the free 10-minute AI-off readiness check and see your cold and hinted results.</p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link prefetch={false} href="/readiness" className={pillBtn + " group h-12 w-full bg-ink px-7 text-[15px] text-paper hover:bg-ink-2 sm:w-auto"}>
                Free 10-min AI-off readiness check
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link prefetch={false} href="/signup" className={pillBtn + " h-12 w-full border border-ink/20 bg-paper px-7 text-[15px] text-ink hover:bg-sage/60 sm:w-auto"}>
                Create an account
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-paper">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div>
            <Logo />
            <p className="mt-3 text-[13px] text-muted">© {new Date().getFullYear()} Algojua. Independent Mastery for Quantitative STEM &amp; Finance.</p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-10 text-[13.5px] text-ink-3 sm:gap-16">
            <div className="flex flex-col gap-2.5">
              <a href="#features" className="transition hover:text-ink">Features</a>
              <a href="#mastery" className="transition hover:text-ink">Mastery</a>
              <a href="#how" className="transition hover:text-ink">How it works</a>
              <a href="#faq" className="transition hover:text-ink">FAQ</a>
            </div>
            <div className="flex flex-col gap-2.5">
              <Link prefetch={false} href="/readiness" className="transition hover:text-ink">Readiness check</Link>
              <Link prefetch={false} href="/login" className="transition hover:text-ink">Sign in</Link>
              <Link prefetch={false} href="/organisations" className="transition hover:text-ink">For schools and organisations</Link>
            </div>
          </nav>
        </div>
      </footer>

      <ScrollReveal />
    </div>
  );
}
