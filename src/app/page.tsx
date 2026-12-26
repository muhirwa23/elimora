import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck,
  Check,
  FileSearch,
  Headphones,
  Layers,
  ListChecks,
  Lock,
  PenLine,
  ScrollText,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserCheck,
  Users,
} from "lucide-react";
import { Logo, LogoMark } from "@/components/ui";
import { ScrollReveal } from "@/components/landing/ScrollReveal";
import "./landing.css";

export const metadata: Metadata = {
  title: { absolute: "Algojua · Your class notes, now a tutor that teaches back" },
  description:
    "Algojua turns the material lecturers already teach from into cited answers, whiteboard lessons, flashcards and practice exams for every student. Built in Kigali for universities and secondary schools.",
  openGraph: {
    title: "Algojua · Your class notes, now a tutor that teaches back",
    description: "Cited answers, whiteboard lessons and exam practice from each class's own material. Built in Kigali.",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "Algojua" }],
  },
};

const btn = "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition duration-200 active:scale-[0.98] whitespace-nowrap focus-visible:outline-offset-4";
const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;
const draw = (len: number, delay: number, t = 1.2) => ({ "--len": len, "--d": `${delay}ms`, "--t": `${t}s` }) as CSSProperties;

/* ---------------------------------------------------------------- hero scene (pure SVG and CSS, no images) */

function HeroScene() {
  return (
    <div className="relative mx-auto w-full max-w-[560px] select-none" aria-hidden>
      {/* Lecturer's notes */}
      <div className="lp-rise relative z-10 w-[62%] -rotate-[3deg] rounded-2xl border border-line bg-paper p-4 shadow-[0_24px_60px_-28px_rgb(16_43_43/0.45)]" style={d(250)}>
        <div className="mb-3 flex items-center justify-between">
          <span className="rounded-md bg-sage px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-moss">Lecture notes · PDF</span>
          <span className="text-[9px] font-semibold text-muted">page 4</span>
        </div>
        <div className="text-[12.5px] font-extrabold leading-tight text-ink">Unit 2 · Cell respiration</div>
        <div className="mt-2.5 space-y-1.5">
          <div className="h-1.5 w-full rounded bg-line" />
          <div className="h-1.5 w-11/12 rounded bg-line" />
        </div>
        <div className="relative mt-2.5 rounded-md p-1.5">
          <span className="lp-sweep absolute inset-0 rounded-md bg-lime/75" style={d(2300)} />
          <div className="relative space-y-1">
            <div className="h-1.5 w-full rounded bg-ink/30" />
            <div className="h-1.5 w-10/12 rounded bg-ink/30" />
            <div className="h-1.5 w-7/12 rounded bg-ink/30" />
          </div>
        </div>
        <div className="mt-2.5 space-y-1.5">
          <div className="h-1.5 w-full rounded bg-line" />
          <div className="h-1.5 w-9/12 rounded bg-line" />
          <div className="h-1.5 w-10/12 rounded bg-line" />
        </div>
      </div>

      {/* Whiteboard lesson drawing itself */}
      <div className="lp-rise relative z-20 -mt-16 ml-auto w-[78%] rotate-[1.5deg] rounded-2xl bg-ink p-4 shadow-[0_30px_70px_-30px_rgb(16_43_43/0.7)]" style={d(500)}>
        <div className="mb-1 flex items-center justify-between">
          <span className="font-hand text-[22px] leading-none text-lime">Where energy comes from</span>
          <span className="flex items-end gap-[3px]">
            {[10, 16, 8, 13].map((h, i) => (
              <span key={i} className="w-[3px] rounded bg-lime motion-safe:animate-pulse" style={{ height: h, animationDelay: `${i * 140}ms` }} />
            ))}
          </span>
        </div>
        <svg viewBox="0 0 320 112" className="w-full" fill="none">
          <ellipse cx="70" cy="62" rx="56" ry="38" stroke="#a5e2be" strokeWidth="2.5" pathLength={100} className="lp-draw" style={draw(100, 900, 1.3)} />
          <path d="M40 62c8-14 16 14 24 0s16 14 24 0 16 14 24 0" stroke="#f2a65a" strokeWidth="3" strokeLinecap="round" pathLength={100} className="lp-draw" style={draw(100, 1700)} />
          <path d="M138 62h58" stroke="#d5f07b" strokeWidth="3" strokeLinecap="round" pathLength={100} className="lp-draw" style={draw(100, 2300, 0.5)} />
          <path d="M186 52l11 10-11 10" stroke="#d5f07b" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" pathLength={100} className="lp-draw" style={draw(100, 2700, 0.3)} />
          <text x="212" y="70" fill="#fffefa" fontFamily="Caveat, cursive" fontSize="30" className="lp-fade" style={d(2900)}>ATP</text>
          <path d="M210 82c18 6 40 6 58 0" stroke="#f2a65a" strokeWidth="2.5" strokeLinecap="round" pathLength={100} className="lp-draw" style={draw(100, 3300, 0.5)} />
        </svg>
      </div>

      {/* Cited answer */}
      <div className="lp-rise relative z-30 -mt-6 w-[68%] sm:-ml-6" style={d(1200)}>
        <div className="lp-float rounded-2xl border border-line bg-paper p-3.5 shadow-[0_24px_60px_-24px_rgb(16_43_43/0.5)]">
          <div className="mb-2 ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-ink px-3 py-1.5 text-[11.5px] leading-snug text-paper">Why do muscle cells need so many mitochondria?</div>
          <div className="mb-1 flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-wider text-moss">
            <Sparkles className="size-3" /> From your lecture notes
          </div>
          <p className="text-[11.5px] leading-relaxed text-ink">
            Muscles use a lot of energy, and mitochondria release it from glucose, so busy cells need more of them
            <span className="relative mx-1 inline-flex h-[18px] items-center rounded-md bg-lime px-1.5 align-middle text-[9.5px] font-extrabold text-ink">
              <span className="lp-ping absolute inset-0 rounded-md bg-lime" style={d(2300)} />
              <span className="relative">p. 4</span>
            </span>
          </p>
        </div>
      </div>

      {/* Practice exam chip */}
      <div className="lp-rise absolute -right-2 -top-5 z-30 sm:-right-6" style={d(1500)}>
        <div className="lp-float flex items-center gap-2.5 rounded-2xl border border-line bg-paper px-3 py-2 shadow-[0_18px_40px_-20px_rgb(16_43_43/0.45)]" style={d(1800)}>
          <svg viewBox="0 0 36 36" className="size-9 -rotate-90">
            <circle cx="18" cy="18" r="14" stroke="#e5eddf" strokeWidth="4" fill="none" />
            <circle cx="18" cy="18" r="14" stroke="#4f784f" strokeWidth="4" fill="none" strokeLinecap="round" pathLength={100} className="lp-draw" style={{ ...draw(100, 2000, 1.4), strokeDasharray: "80 100" }} />
          </svg>
          <div>
            <div className="text-[10px] font-semibold text-muted">Practice exam</div>
            <div className="text-[13px] font-extrabold text-ink">Marked in seconds</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- content */

const subjects = ["Human anatomy", "Financial accounting", "Calculus", "Programming", "Microbiology", "Economics", "Nursing practice", "Chemistry S5", "Physics S6", "Business law", "Statistics", "Pharmacology", "Biology S4", "Data structures"];

const howSteps = [
  { title: "Upload once", text: "A lecturer adds the notes, slides and past papers they already teach from." },
  { title: "Ask anything", text: "Students ask in their own words. Every answer links to the page it came from." },
  { title: "Watch the lesson", text: "The canvas teacher explains out loud while it writes and draws." },
  { title: "Practise for the exam", text: "Practice exams are marked the moment students hand in." },
];

const smallFeatures: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <ListChecks className="size-4" />, title: "Quizzes with feedback", text: "An explanation for every answer." },
  { icon: <CalendarCheck className="size-4" />, title: "Study plans", text: "Material split into sessions before an exam." },
  { icon: <Headphones className="size-4" />, title: "Audio recaps", text: "Short spoken summaries for the journey." },
  { icon: <BookOpen className="size-4" />, title: "A personal library", text: "Students add their own books and notes too." },
];

const portalPoints: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <Building2 className="size-5" />, title: "Its own portal and sign-in", text: "Admins, coordinators, teachers and contributors each get the rights their role needs." },
  { icon: <Users className="size-5" />, title: "Students and staff in one place", text: "Invite one by one or in bulk, share enrollment codes, suspend or close accounts." },
  { icon: <Layers className="size-5" />, title: "Courses and publishing", text: "Assign teachers, enrol students, make groups, and publish material to exactly who should see it." },
  { icon: <BarChart3 className="size-5" />, title: "Reports that answer questions", text: "Who joined and with which code, who has not been active for two weeks, and how each course is scoring." },
  { icon: <BadgeCheck className="size-5" />, title: "Licences and places", text: "See places used and when the licence ends, and ask for more without leaving the portal." },
  { icon: <ScrollText className="size-5" />, title: "An activity log", text: "Every invitation, role change, publication and export is recorded." },
];

const trust: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <UserCheck className="size-5" />, title: "Consent for under-16s", text: "Younger students can read their material at once; the AI tutor opens after the school records a parent's consent." },
  { icon: <Lock className="size-5" />, title: "Names never go to the AI", text: "The model sees the question and the passages it needs, never a student's name or email." },
  { icon: <ShieldCheck className="size-5" />, title: "Each institution kept apart", text: "One institution can never see another's students, material or reports. Every release is tested for it." },
  { icon: <Building2 className="size-5" />, title: "Ready for local hosting", text: "Algojua runs on a single server, so it can be hosted in Rwanda alongside your other systems." },
];

const faqs = [
  { q: "Does the tutor make things up?", a: "It answers from the material in the course and shows the page it used. If the notes don't cover a question it says so. A lecturer can allow general knowledge, and the tutor marks where it used it." },
  { q: "What files can we upload?", a: "PDF, Word (.docx), PowerPoint (.pptx) and text files up to 50 MB, plus web pages and pasted text." },
  { q: "Do students need a laptop?", a: "No. Algojua is built for phones first and keeps data use low. It works on a laptop or a school computer too." },
  { q: "Who decides what students see?", a: "Lecturers. Material starts as a draft and is published to a whole course or to chosen groups. Students only see what is published to them." },
  { q: "Which AI model does Algojua use?", a: "The institution chooses. Algojua works with any provider that offers an OpenAI-compatible API, so the institution controls the cost." },
  { q: "Can students study on their own?", a: "Yes. Anyone can sign up for themselves, and every student keeps a personal library next to the courses they've joined." },
];

/* ---------------------------------------------------------------- bento tiles */

function Tile({ className, children, delay = 0 }: { className?: string; children: ReactNode; delay?: number }) {
  return (
    <div data-reveal style={d(delay)} className={`relative overflow-hidden rounded-3xl border border-line bg-paper p-6 transition-shadow duration-300 hover:shadow-[0_24px_60px_-30px_rgb(16_43_43/0.35)] ${className ?? ""}`}>
      {children}
    </div>
  );
}
function TileHead({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <>
      <span className="grid size-10 place-items-center rounded-xl bg-lime/70 text-ink">{icon}</span>
      <h3 className="mt-4 text-[18px] font-extrabold tracking-tight">{title}</h3>
      <p className="mt-1.5 max-w-md text-[14.5px] leading-relaxed text-ink-3">{text}</p>
    </>
  );
}

export default function Landing() {
  return (
    <div className="lp min-h-screen bg-paper text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-paper">Skip to content</a>

      <header className="sticky top-0 z-40 border-b border-line/60 bg-paper/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link prefetch={false} href="/" aria-label="Algojua home" className="rounded-lg"><Logo /></Link>
          <nav className="hidden items-center gap-7 text-[14px] font-medium text-ink-3 md:flex" aria-label="Sections">
            <a href="#how" className="transition hover:text-ink">How it works</a>
            <a href="#features" className="transition hover:text-ink">Features</a>
            <a href="#institutions" className="transition hover:text-ink">For institutions</a>
            <a href="#trust" className="transition hover:text-ink">Safety</a>
            <a href="#faq" className="transition hover:text-ink">FAQ</a>
          </nav>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Link prefetch={false} href="/login" className={`${btn} h-10 px-3 text-sm text-ink hover:bg-sage sm:px-4`}>Sign in</Link>
            <Link prefetch={false} href="/organisations" className={`${btn} h-10 bg-ink px-4 text-sm text-paper hover:bg-ink-3 max-[379px]:hidden`}>For institutions</Link>
          </div>
        </div>
      </header>

      <main id="main">
        {/* ------------------------------------------------ hero */}
        <section className="relative overflow-hidden">
          <div className="lp-grid-bg pointer-events-none absolute inset-0" aria-hidden />
          <div className="lp-drift-a pointer-events-none absolute -left-40 -top-40 size-[520px] rounded-full bg-lime/45 blur-[90px]" aria-hidden />
          <div className="lp-drift-b pointer-events-none absolute -right-32 top-24 size-[460px] rounded-full bg-mint/50 blur-[100px]" aria-hidden />
          <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-4 pb-24 pt-14 sm:px-6 lg:grid-cols-[1.02fr_1fr] lg:pb-32 lg:pt-24">
            <div>
              <p className="lp-rise inline-flex items-center gap-2 rounded-full border border-line bg-paper/80 py-1 pl-1.5 pr-3 text-[12.5px] font-semibold text-ink-3 shadow-sm" style={d(0)}>
                <span className="relative grid size-6 place-items-center" aria-hidden>
                  <svg viewBox="0 0 24 24" className="lp-spin absolute inset-0">
                    {Array.from({ length: 8 }).map((_, i) => <path key={i} d="M12 1.5v2.5" stroke="#f2a65a" strokeWidth="1.8" strokeLinecap="round" transform={`rotate(${i * 45} 12 12)`} />)}
                  </svg>
                  <span className="size-2.5 rounded-full bg-sun" />
                </span>
                Built in Kigali for universities and secondary schools
              </p>
              <h1 className="mt-6 text-[40px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[60px]">
                <span className="lp-rise block" style={d(80)}>Your class notes,</span>
                <span className="lp-rise block" style={d(200)}>
                  now a tutor that{" "}
                  <span className="relative inline-block whitespace-nowrap">
                    teaches back
                    <svg aria-hidden viewBox="0 0 300 16" preserveAspectRatio="none" className="absolute -bottom-2 left-0 -z-10 h-3.5 w-full" fill="none">
                      <path d="M4 11C60 4 150 3 296 9" stroke="#d5f07b" strokeWidth="7" strokeLinecap="round" pathLength={100} className="lp-draw" style={draw(100, 700, 0.9)} />
                    </svg>
                  </span>
                  .
                </span>
              </h1>
              <p className="lp-rise mt-7 max-w-xl text-[17.5px] leading-relaxed text-ink-3" style={d(320)}>
                Algojua turns the material lecturers already teach from into answers that cite the page, lessons on a whiteboard and exam practice for every student, on any phone.
              </p>
              <div className="lp-rise mt-9 flex flex-col gap-3 sm:flex-row" style={d(440)}>
                <Link prefetch={false} href="/organisations" className={`${btn} group h-12 bg-ink px-6 text-[15px] text-paper shadow-[0_10px_30px_-12px_rgb(16_43_43/0.7)] hover:bg-ink-3`}>
                  Get Algojua for your institution <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
                </Link>
                <Link prefetch={false} href="/signup" className={`${btn} h-12 border border-line bg-paper px-6 text-[15px] text-ink hover:border-ink/25 hover:bg-cream`}>
                  Start learning for free
                </Link>
              </div>
              <ul className="lp-rise mt-8 flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-medium text-ink-3" style={d(560)}>
                {["Answers show the page", "Works on everyday phones", "Each institution's data kept apart"].map((t) => (
                  <li key={t} className="flex items-center gap-1.5"><Check className="size-4 text-moss" aria-hidden />{t}</li>
                ))}
              </ul>
            </div>
            <div className="pt-6 lg:pt-0">
              <HeroScene />
              <p className="mt-3 text-center text-[12px] text-muted">Illustration of the app, with example notes.</p>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ subjects marquee */}
        <section aria-label="Subjects" className="border-y border-line bg-cream/60 py-5">
          <p className="sr-only">Algojua works with any subject taught from written material, for example: {subjects.join(", ")}.</p>
          <div className="relative overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_10%,black_90%,transparent)]" aria-hidden>
            <div className="lp-marquee flex w-max gap-3">
              {[...subjects, ...subjects].map((s, i) => (
                <span key={i} className="rounded-full border border-line bg-paper px-4 py-1.5 text-[13.5px] font-semibold text-ink-3">{s}</span>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ how */}
        <section id="how" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6 lg:py-32">
            <div data-reveal className="max-w-2xl">
              <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-moss">How it works</p>
              <h2 className="mt-3 text-[34px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[44px]">From your notes to a lesson, in four steps.</h2>
              <p className="mt-4 text-[17px] leading-relaxed text-ink-3">No new content to write. Algojua works with the material your lecturers already teach from, so students practise what they will really be examined on.</p>
            </div>
            <ol className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {howSteps.map((st, i) => (
                <li key={st.title} data-reveal style={d(i * 100)} className="rounded-3xl border border-line bg-paper p-6">
                  <span className="grid size-9 place-items-center rounded-full bg-lime font-display text-[15px] font-extrabold text-ink" aria-hidden>{i + 1}</span>
                  <h3 className="mt-4 text-[17px] font-extrabold text-ink">{st.title}</h3>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink-3">{st.text}</p>
                </li>
              ))}
            </ol>
            <p data-reveal className="mt-4 text-[13px] text-muted">Students join with a short course code.</p>
          </div>
        </section>

        {/* ------------------------------------------------ features */}
        <section id="features" className="scroll-mt-20 bg-cream/60">
          <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6 lg:py-32">
            <div data-reveal className="max-w-2xl">
              <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-moss">For students</p>
              <h2 className="mt-3 text-[34px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[44px]">Everything to revise, from one set of notes.</h2>
            </div>
            <div className="mt-12 grid gap-4 md:grid-cols-6">
              <Tile className="md:col-span-4">
                <TileHead icon={<FileSearch className="size-5" />} title="Answers that show the page" text="The tutor answers from the course material and links each answer to its page, so students can check it and learn to trust what they read." />
                <div className="mt-6 grid gap-3 sm:grid-cols-[1fr_1.2fr]" aria-hidden>
                  <div className="rounded-2xl border border-line bg-cream/70 p-3">
                    <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted">Week 6 slides · page 12</div>
                    <div className="space-y-1.5">
                      <div className="h-1.5 w-full rounded bg-line" />
                      <div className="relative h-5 rounded">
                        <span className="lp-bar lp-on-reveal absolute inset-0 rounded bg-lime/80" style={d(500)} />
                        <span className="relative block h-1.5 w-10/12 translate-y-[7px] rounded bg-ink/30" />
                      </div>
                      <div className="h-1.5 w-9/12 rounded bg-line" />
                    </div>
                  </div>
                  <div className="rounded-2xl bg-ink p-3 text-[12px] leading-relaxed text-paper/90">
                    Depreciation spreads an asset&apos;s cost over its useful life
                    <span className="mx-1 whitespace-nowrap rounded bg-lime px-1 text-[10px] font-extrabold text-ink">p. 12</span>
                    , so profit isn&apos;t hit all at once in the year it was bought.
                  </div>
                </div>
              </Tile>
              <Tile className="md:col-span-2" delay={100}>
                <TileHead icon={<PenLine className="size-5" />} title="Lessons on a whiteboard" text="A teacher avatar explains a topic out loud while it writes and draws." />
                <svg viewBox="0 0 200 80" className="mt-5 w-full rounded-2xl bg-ink p-3" fill="none" aria-hidden>
                  <path d="M8 40h184" stroke="#a5e2be" strokeWidth="1.5" strokeDasharray="4 5" />
                  <path d="M10 40c15-30 30-30 45 0s30 30 45 0 30-30 45 0 30 30 45 0" stroke="#d5f07b" strokeWidth="3" strokeLinecap="round" pathLength={100} className="lp-draw lp-on-reveal" style={draw(100, 300, 1.6)} />
                  <text x="148" y="20" fill="#f2a65a" fontFamily="Caveat, cursive" fontSize="18" className="lp-fade lp-on-reveal" style={d(1500)}>sin x</text>
                </svg>
              </Tile>
              <Tile className="md:col-span-2">
                <TileHead icon={<CalendarCheck className="size-5" />} title="Practice exams" text="Timed exams shaped by past papers, marked straight away with feedback." />
                <div className="mt-5 flex items-center gap-4" aria-hidden>
                  <svg viewBox="0 0 64 64" className="size-16 -rotate-90">
                    <circle cx="32" cy="32" r="26" stroke="#e5eddf" strokeWidth="7" fill="none" />
                    <circle cx="32" cy="32" r="26" stroke="#4f784f" strokeWidth="7" fill="none" strokeLinecap="round" pathLength={100} className="lp-draw lp-on-reveal" style={{ ...draw(100, 300, 1.4), strokeDasharray: "78 100" }} />
                  </svg>
                  <div><div className="font-display text-[18px] font-extrabold leading-tight">Marked on hand-in</div><div className="mt-1 text-[12px] text-muted">With feedback on every answer</div></div>
                </div>
              </Tile>
              <Tile className="md:col-span-2" delay={100}>
                <TileHead icon={<Layers className="size-5" />} title="Flashcards that come back" text="Spaced repetition brings each card back just before it would be forgotten." />
                <div className="mt-5 h-20 [perspective:600px]" aria-hidden>
                  <div className="lp-flip lp-on-reveal relative h-full w-full">
                    <div className="lp-face absolute inset-0 grid place-items-center rounded-2xl border border-line bg-cream text-[13px] font-bold">What does ATP store?</div>
                    <div className="lp-face lp-back absolute inset-0 grid place-items-center rounded-2xl bg-lime px-3 text-center text-[13px] font-bold">Energy the cell can use right away</div>
                  </div>
                </div>
              </Tile>
              <Tile className="md:col-span-2" delay={200}>
                <TileHead icon={<BarChart3 className="size-5" />} title="Know what's mastered" text="A mastery map shows each student which topics are solid and which need work." />
                <div className="mt-5 space-y-2" aria-hidden>
                  {/* Words, not made-up scores: the real map shows each student's own topics. */}
                  {([["Cell structure", "Solid", "w-[88%]"], ["Respiration", "Getting there", "w-[62%]"], ["Genetics", "Needs work", "w-[34%]"]] as const).map(([t, level, width], i) => (
                    <div key={t}>
                      <div className="mb-1 flex justify-between text-[11.5px] font-semibold text-ink-3"><span>{t}</span><span>{level}</span></div>
                      <div className="h-2 overflow-hidden rounded-full bg-sage"><div className={`lp-bar lp-on-reveal h-full rounded-full bg-moss ${width}`} style={d(300 + i * 150)} /></div>
                    </div>
                  ))}
                </div>
              </Tile>
              <p className="text-[12.5px] text-muted md:col-span-6">The pictures in these cards are illustrations of the app, with example topics.</p>
              <Tile className="md:col-span-6 md:flex md:items-center md:gap-10">
                <div className="md:w-1/2">
                  <TileHead icon={<Smartphone className="size-5" />} title="Made for everyday phones and slow connections" text="Light pages that open fast on an ordinary Android phone, so every student can use it, not only those with a laptop." />
                </div>
                <ul className="mt-6 grid flex-1 gap-3 sm:grid-cols-2 md:mt-0">
                  {smallFeatures.map((f) => (
                    <li key={f.title} className="flex gap-3 rounded-2xl border border-line bg-cream/60 p-4">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-paper text-moss" aria-hidden>{f.icon}</span>
                      <span><span className="block text-[14px] font-extrabold">{f.title}</span><span className="block text-[13px] text-ink-3">{f.text}</span></span>
                    </li>
                  ))}
                </ul>
              </Tile>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ institutions */}
        <section id="institutions" className="relative scroll-mt-20 overflow-hidden bg-ink text-paper">
          <div className="lp-grid-dark pointer-events-none absolute inset-0" aria-hidden />
          <div className="lp-drift-b pointer-events-none absolute -right-40 -top-40 size-[520px] rounded-full bg-moss/40 blur-[110px]" aria-hidden />
          <div className="relative mx-auto max-w-6xl px-4 py-24 sm:px-6 lg:py-32">
            <div className="grid items-center gap-14 lg:grid-cols-[1fr_1.05fr]">
              <div data-reveal>
                <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-lime">For institutions</p>
                <h2 className="mt-3 text-[34px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[44px]">A management portal, not just an app.</h2>
                <p className="mt-5 max-w-lg text-[17px] leading-relaxed text-paper/75">
                  Your institution gets its own portal with its own sign-in. Lecturers stay in charge of what students learn, and administrators see enrolment, progress and licences in one place.
                </p>
                <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                  <Link prefetch={false} href="/organisations" className={`${btn} group h-12 bg-lime px-6 text-[15px] text-ink hover:bg-lime-2`}>
                    Get Algojua for your institution <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
                  </Link>
                  <Link prefetch={false} href="/institution/login" className={`${btn} h-12 border border-paper/20 px-6 text-[15px] text-paper hover:bg-paper/10`}>Institution sign-in</Link>
                </div>
              </div>
              {/* Portal preview: an illustration of the layout, with no figures, since there are no real ones to show yet */}
              <figure data-reveal style={d(150)} className="rounded-3xl border border-paper/10 bg-ink-2/80 p-5 shadow-[0_40px_80px_-40px_rgb(0_0_0/0.6)]">
                <div aria-hidden>
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-2"><LogoMark light className="size-6" /><span className="text-[13px] font-bold">Your institution · Admin</span></div>
                    <span className="rounded-md bg-paper/10 px-2 py-0.5 text-[10px] font-bold text-paper/70">Illustration</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {["Students", "Active this week", "Courses"].map((l) => (
                      <div key={l} className="rounded-2xl bg-paper/5 p-3">
                        <div className="text-[10.5px] text-paper/60">{l}</div>
                        <div className="mt-2.5 h-3.5 w-12 rounded bg-paper/15" />
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 rounded-2xl bg-paper/5 p-3">
                    <div className="mb-3 flex justify-between text-[11px] text-paper/60"><span>New students per week</span><span>code · invitation</span></div>
                    <div className="flex h-24 items-end gap-2">
                      {[30, 48, 40, 66, 58, 82, 74, 96].map((h, i) => (
                        <div key={i} className="flex h-full flex-1 items-end gap-0.5">
                          <div className="lp-col lp-on-reveal w-full rounded-t bg-paper/20" style={{ height: `${h}%`, ...d(200 + i * 70) }} />
                          <div className="lp-col lp-on-reveal w-full rounded-t bg-paper/10" style={{ height: `${h * 0.4}%`, ...d(260 + i * 70) }} />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="mt-3 rounded-2xl bg-paper/5 p-3">
                    <div className="mb-1.5 text-[11px] text-paper/60">Licence places used</div>
                    <div className="h-2 overflow-hidden rounded-full bg-paper/10"><div className="lp-bar lp-on-reveal h-full w-[60%] rounded-full bg-paper/25" style={d(600)} /></div>
                  </div>
                </div>
                <figcaption className="mt-3 text-[12px] text-paper/50">How the portal is laid out. Your own students, courses and licence appear here once you set it up.</figcaption>
              </figure>
            </div>
            <ul className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {portalPoints.map((p, i) => (
                <li key={p.title} data-reveal style={d((i % 3) * 100)} className="rounded-3xl border border-paper/10 bg-paper/[0.03] p-6 transition hover:bg-paper/[0.06]">
                  <span className="grid size-10 place-items-center rounded-xl bg-paper/10 text-lime" aria-hidden>{p.icon}</span>
                  <h3 className="mt-4 text-[17px] font-extrabold">{p.title}</h3>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-paper/70">{p.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ------------------------------------------------ trust */}
        <section id="trust" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6 lg:py-32">
            <div data-reveal className="max-w-2xl">
              <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-moss">Safety and privacy</p>
              <h2 className="mt-3 text-[34px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[44px]">Safe for students. Clear for institutions.</h2>
            </div>
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {trust.map((t, i) => (
                <div key={t.title} data-reveal style={d(i * 100)} className="rounded-3xl border border-line bg-paper p-6">
                  <span className="grid size-10 place-items-center rounded-xl bg-sage text-moss" aria-hidden>{t.icon}</span>
                  <h3 className="mt-4 text-[17px] font-extrabold">{t.title}</h3>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink-3">{t.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-line bg-cream/60">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-24 sm:px-6 lg:grid-cols-[0.8fr_1.2fr] lg:py-28">
            <div data-reveal>
              <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-moss">FAQ</p>
              <h2 className="mt-3 text-[34px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[40px]">Questions schools ask</h2>
            </div>
            <div data-reveal style={d(100)} className="divide-y divide-line rounded-3xl border border-line bg-paper">
              {faqs.map((f) => (
                <details key={f.q} className="lp-faq px-6 py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-md text-[16px] font-bold">
                    {f.q}
                    <span className="lp-faq-icon grid size-7 shrink-0 place-items-center rounded-full bg-sage text-[18px] font-bold text-moss transition-transform duration-300" aria-hidden>+</span>
                  </summary>
                  <p className="mt-3 text-[15px] leading-relaxed text-ink-3">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ CTA */}
        <section className="px-4 py-20 sm:px-6">
          <div data-reveal className="relative mx-auto max-w-6xl overflow-hidden rounded-[32px] bg-ink px-6 py-16 text-center text-paper sm:px-12 sm:py-20">
            <div className="lp-sunrise lp-on-reveal pointer-events-none absolute inset-x-0 -bottom-[60%] mx-auto size-[520px] rounded-full bg-sun/30 blur-[90px]" aria-hidden />
            <LogoMark light className="relative mx-auto size-12" />
            <h2 className="relative mt-6 text-[32px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[46px]">Bring Algojua to your classes this term.</h2>
            <p className="relative mx-auto mt-4 max-w-xl text-[17px] text-paper/75">Tell us about your institution. Once it&apos;s set up, invite your lecturers and start with one course.</p>
            <div className="relative mt-9 flex flex-col justify-center gap-3 sm:flex-row">
              <Link prefetch={false} href="/organisations" className={`${btn} h-12 bg-lime px-7 text-[15px] text-ink hover:bg-lime-2`}>Get Algojua for your institution</Link>
              <Link prefetch={false} href="/signup" className={`${btn} h-12 border border-paper/20 px-7 text-[15px] text-paper hover:bg-paper/10`}>I&apos;m a student</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-xs">
            <Logo />
            <p className="mt-3 text-[14px] leading-relaxed text-muted"><span className="font-semibold text-ink-3">Jua</span> is Swahili for both &ldquo;to know&rdquo; and &ldquo;the sun&rdquo;. We help every student know their course.</p>
          </div>
          <nav aria-label="Footer" className="flex flex-col gap-2 text-[14px] text-ink-3 sm:flex-row sm:gap-16">
            <div className="flex flex-col gap-2">
              <span className="mb-1 text-[12px] font-bold uppercase tracking-wider text-muted">Product</span>
              <a href="#how" className="hover:text-ink">How it works</a>
              <a href="#features" className="hover:text-ink">Features</a>
              <a href="#trust" className="hover:text-ink">Safety</a>
            </div>
            <div className="flex flex-col gap-2">
              <span className="mb-1 mt-4 text-[12px] font-bold uppercase tracking-wider text-muted sm:mt-0">Get started</span>
              <Link prefetch={false} href="/signup" className="hover:text-ink">Student sign-up</Link>
              <Link prefetch={false} href="/organisations" className="hover:text-ink">For institutions</Link>
              <Link prefetch={false} href="/institution/login" className="hover:text-ink">Institution sign-in</Link>
            </div>
          </nav>
        </div>
        <div className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 py-5 text-[13px] text-muted sm:flex-row sm:px-6">
            <span>© {new Date().getFullYear()} Algojua. Made in Kigali, Rwanda.</span>
            <Link prefetch={false} href="/login" className="hover:text-ink">Sign in</Link>
          </div>
        </div>
      </footer>

      <ScrollReveal />
    </div>
  );
}
