import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowRight,
  BarChart3,
  BookMarked,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  Headphones,
  Layers,
  ListChecks,
  MapPin,
  PenLine,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  UserCheck,
  Users,
} from "lucide-react";
import { Logo } from "@/components/ui";

export const metadata: Metadata = {
  title: { absolute: "Algojua · Class notes that teach back" },
  description:
    "Lecturers upload their class material once. Every student gets a tutor that answers from those notes and shows the page, plus whiteboard lessons, flashcards, quizzes and practice exams.",
};

const linkBtn = "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[0.98] whitespace-nowrap";

function HeroIllustration() {
  return (
    <div className="relative mx-auto w-full max-w-[520px] select-none" aria-hidden>
      <div className="absolute -inset-6 -z-10 rounded-[40px] bg-linear-to-br from-sage via-cream to-lime/40" />
      <div className="grid grid-cols-[0.9fr_1.1fr] gap-3">
        {/* The lecturer's notes */}
        <div className="rotate-[-2deg] rounded-2xl border border-line bg-paper p-3.5 shadow-[var(--shadow-lift)] motion-safe:animate-rise">
          <div className="mb-2 flex items-center justify-between">
            <span className="rounded-md bg-sage px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-moss">PDF</span>
            <span className="text-[9px] font-semibold text-muted">page 4</span>
          </div>
          <div className="text-[11px] font-extrabold leading-tight text-ink">Unit 2 · The cell</div>
          <div className="mt-2 space-y-1.5">
            <div className="h-1.5 w-full rounded bg-line" />
            <div className="h-1.5 w-11/12 rounded bg-line" />
            <div className="h-1.5 w-4/5 rounded bg-line" />
          </div>
          <div className="mt-2.5 rounded-md bg-lime/70 p-1.5">
            <div className="h-1.5 w-full rounded bg-ink/25" />
            <div className="mt-1 h-1.5 w-10/12 rounded bg-ink/25" />
            <div className="mt-1 h-1.5 w-7/12 rounded bg-ink/25" />
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="h-1.5 w-full rounded bg-line" />
            <div className="h-1.5 w-9/12 rounded bg-line" />
          </div>
          <svg viewBox="0 0 120 54" className="mt-3 w-full" fill="none">
            <ellipse cx="60" cy="27" rx="54" ry="22" stroke="#4f784f" strokeWidth="2" fill="#e5eddf" />
            <path d="M22 27c8-12 16 12 24 0s16 12 24 0 16 12 24 0" stroke="#e7a76d" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="60" cy="27" r="3" fill="#102b2b" />
          </svg>
        </div>

        {/* The tutor's answer */}
        <div className="flex flex-col gap-2 pt-6 motion-safe:animate-rise" style={{ animationDelay: "120ms" }}>
          <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-ink px-3 py-2 text-[11.5px] leading-snug text-paper shadow-[var(--shadow-soft)]">
            Why do muscle cells have so many mitochondria?
          </div>
          <div className="rounded-2xl rounded-bl-md border border-line bg-paper p-3 text-[11.5px] leading-relaxed text-ink shadow-[var(--shadow-lift)]">
            <div className="mb-1 flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-wide text-moss">
              <span className="size-1.5 rounded-full bg-moss" /> From your notes
            </div>
            Muscles use a lot of energy. Mitochondria release that energy from glucose during respiration, so busy cells need more of them
            <span className="mx-0.5 inline-flex h-4 items-center rounded bg-sage px-1 align-middle text-[9.5px] font-bold text-moss">p. 4</span>.
            <div className="mt-2 flex gap-1.5">
              <span className="rounded-full bg-cream px-2 py-0.5 text-[9.5px] font-semibold text-ink-3">Quiz me</span>
              <span className="rounded-full bg-cream px-2 py-0.5 text-[9.5px] font-semibold text-ink-3">Explain simpler</span>
            </div>
          </div>
        </div>
      </div>

      {/* A small whiteboard lesson */}
      <div className="relative -mt-2 ml-8 mr-2 rotate-[1deg] rounded-2xl bg-ink-2 p-3.5 shadow-[var(--shadow-lift)] motion-safe:animate-rise sm:ml-16" style={{ animationDelay: "240ms" }}>
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <div className="font-hand text-[19px] leading-tight text-lime">Respiration</div>
            <svg viewBox="0 0 220 56" className="mt-1 w-full" fill="none">
              <text x="0" y="22" fill="#fffefa" fontFamily="Caveat, cursive" fontSize="19">glucose + O₂</text>
              <path d="M104 16h34m-8-6 8 6-8 6" stroke="#d5f07b" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <text x="146" y="22" fill="#fffefa" fontFamily="Caveat, cursive" fontSize="19">energy</text>
              <path d="M146 30c14 4 34 4 50 0" stroke="#e7a76d" strokeWidth="2" strokeLinecap="round" />
              <text x="0" y="48" fill="#a5e2be" fontFamily="Caveat, cursive" fontSize="15">+ CO₂ + water</text>
            </svg>
          </div>
          <div className="flex flex-col items-center gap-1">
            <svg viewBox="0 0 48 48" className="size-11">
              <circle cx="24" cy="24" r="23" fill="#d5f07b" />
              <circle cx="24" cy="20" r="8" fill="#102b2b" />
              <path d="M10 40c3-8 9-11 14-11s11 3 14 11" fill="#102b2b" />
            </svg>
            <span className="flex gap-0.5" title="Speaking">
              <span className="h-2 w-0.5 rounded bg-lime motion-safe:animate-pulse" />
              <span className="h-3 w-0.5 rounded bg-lime motion-safe:animate-pulse [animation-delay:150ms]" />
              <span className="h-1.5 w-0.5 rounded bg-lime motion-safe:animate-pulse [animation-delay:300ms]" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const steps = [
  { icon: <UploadCloud className="size-5" />, title: "Lecturers upload once", text: "Add the notes, slides, readings and past papers you already use. Algojua reads every page." },
  { icon: <Users className="size-5" />, title: "Students join with a code", text: "Share one short code with the class. Students sign up on their phone in a minute." },
  { icon: <PenLine className="size-5" />, title: "Everyone learns from the same notes", text: "Students ask, revise and practise. You see which topics the class finds hard." },
];

const features: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <FileSearch className="size-5" />, title: "Answers that show the page", text: "The tutor answers from the class notes and points to the page, so students can check it themselves." },
  { icon: <PenLine className="size-5" />, title: "Whiteboard lessons", text: "A teacher avatar explains a topic step by step while it writes and draws on a board." },
  { icon: <Layers className="size-5" />, title: "Flashcards that come back", text: "Spaced repetition brings each card back just before it would be forgotten." },
  { icon: <ListChecks className="size-5" />, title: "Quizzes with feedback", text: "Quick checks after reading, with an explanation for every answer." },
  { icon: <ClipboardCheck className="size-5" />, title: "Practice exams like the real ones", text: "Timed exams shaped by your past papers, marked straight away." },
  { icon: <CalendarCheck className="size-5" />, title: "A study plan", text: "The material broken into small sessions that fit the weeks before an exam." },
  { icon: <Headphones className="size-5" />, title: "Audio recaps", text: "Short spoken summaries to listen to on the way to school." },
  { icon: <Smartphone className="size-5" />, title: "Made for phones and low data", text: "Light pages that work on an everyday Android phone and a slow connection." },
];

const schoolPoints: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <BarChart3 className="size-5" />, title: "Lecturer dashboard", text: "See what students ask about, where quiz scores drop and which topics need another lesson." },
  { icon: <CheckCircle2 className="size-5" />, title: "You approve study sets", text: "Check the summaries, flashcards and exams made from your notes before students see them." },
  { icon: <UserCheck className="size-5" />, title: "Parental consent for under-16s", text: "Younger students can read class material, and the AI tutor opens once the school records a parent's consent." },
  { icon: <MapPin className="size-5" />, title: "Your data stays in Rwanda", text: "Accounts, files and progress are kept on servers in Rwanda. The AI model sees the question and the notes it needs, never student names." },
];

const faqs = [
  {
    q: "Does the tutor make things up?",
    a: "It answers from the material in the class and shows the page it used. If the notes don't cover a question it says so. A lecturer can choose to let it add general knowledge, and it will say when it does.",
  },
  {
    q: "What files can we upload?",
    a: "PDF, Word (.docx), PowerPoint (.pptx) and plain text files up to 50 MB, as well as web pages and pasted text.",
  },
  {
    q: "Do students need a laptop?",
    a: "No. Algojua is built for phones first and keeps data use low. It works on a laptop or a school computer too.",
  },
  {
    q: "Can students study on their own?",
    a: "Yes. Every student has a personal library for their own books and notes, next to the classes they've joined. Anyone can also sign up just for themselves.",
  },
  {
    q: "Which AI model does Algojua use?",
    a: "Your school chooses. Algojua works with any provider that offers an OpenAI-compatible API, so the school controls the cost.",
  },
  {
    q: "How do younger students join?",
    a: "They sign up with the class code and their year of birth. Students under 16 can read their material straight away, and the AI tutor opens once the school records a parent's or guardian's consent.",
  },
];

export default function Landing() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-40 border-b border-line/70 bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="Algojua home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-6 text-[14px] font-medium text-ink-3 md:flex" aria-label="Sections">
            <a href="#how" className="hover:text-ink">How it works</a>
            <a href="#features" className="hover:text-ink">Features</a>
            <a href="#schools" className="hover:text-ink">For schools</a>
            <a href="#faq" className="hover:text-ink">FAQ</a>
          </nav>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Link href="/login" className={`${linkBtn} h-10 px-3 text-sm text-ink hover:bg-sage sm:px-4`}>
              Sign in
            </Link>
            <Link href="/signup" className={`${linkBtn} h-10 bg-ink px-4 text-sm text-paper hover:bg-ink-3`}>
              Get started
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pb-24 lg:pt-20">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full bg-sage px-3 py-1 text-[12px] font-semibold text-moss">
                <BookMarked className="size-3.5" /> For universities and secondary schools in Rwanda
              </p>
              <h1 className="mt-5 text-[38px] font-extrabold leading-[1.05] tracking-[-0.035em] sm:text-[52px]">
                Class notes that <span className="relative whitespace-nowrap">teach back<svg aria-hidden viewBox="0 0 200 14" className="absolute -bottom-2 left-0 w-full" fill="none"><path d="M3 9c40-6 120-8 194-2" stroke="#c4e35e" strokeWidth="6" strokeLinecap="round" /></svg></span>.
              </h1>
              <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-3">
                Lecturers upload their material once. Every student gets a tutor that answers from those notes and shows the page, plus lessons, flashcards and practice exams built from the same course.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link href="/signup" className={`${linkBtn} h-12 bg-ink px-6 text-[15px] text-paper hover:bg-ink-3`}>
                  Get started <ArrowRight className="size-4" />
                </Link>
                <a href="#how" className={`${linkBtn} h-12 border border-line bg-paper px-6 text-[15px] text-ink hover:bg-cream`}>
                  See how it works
                </a>
              </div>
              <p className="mt-4 text-[13px] text-muted">Students: ask your lecturer for the class code, then sign up with it.</p>
            </div>
            <HeroIllustration />
          </div>
        </section>

        <section id="how" className="scroll-mt-20 border-y border-line bg-cream/70">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 className="text-[30px] font-extrabold sm:text-[36px]">How it works</h2>
            <p className="mt-2 max-w-xl text-[16px] text-muted">No new content to write. Algojua works with the material your lecturers already teach from.</p>
            <ol className="mt-10 grid gap-4 md:grid-cols-3">
              {steps.map((s, i) => (
                <li key={s.title} className="relative rounded-2xl border border-line bg-paper p-6 shadow-[var(--shadow-soft)]">
                  <span className="font-hand text-[44px] leading-none text-lime-2">{i + 1}</span>
                  <span className="absolute right-6 top-6 grid size-10 place-items-center rounded-xl bg-sage text-moss">{s.icon}</span>
                  <h3 className="mt-3 text-[18px] font-extrabold">{s.title}</h3>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-ink-3">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="features" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
            <div className="max-w-2xl">
              <h2 className="text-[30px] font-extrabold sm:text-[36px]">Everything a student needs to revise, from one set of notes</h2>
              <p className="mt-3 text-[16px] text-muted">Each tool is made from the class material, so students practise what they will really be examined on.</p>
            </div>
            <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {features.map((f) => (
                <div key={f.title} className="rounded-2xl border border-line bg-paper p-5 transition hover:border-ink/20 hover:shadow-[var(--shadow-soft)]">
                  <span className="grid size-10 place-items-center rounded-xl bg-lime/70 text-ink">{f.icon}</span>
                  <h3 className="mt-4 text-[16px] font-extrabold">{f.title}</h3>
                  <p className="mt-1 text-[14px] leading-relaxed text-ink-3">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="schools" className="scroll-mt-20 bg-ink text-paper">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:py-24">
            <div>
              <p className="font-hand text-[26px] text-lime">For schools and universities</p>
              <h2 className="mt-2 text-[30px] font-extrabold leading-tight sm:text-[36px]">Lecturers stay in charge of what students learn</h2>
              <p className="mt-4 max-w-md text-[16px] leading-relaxed text-paper/75">
                Algojua is set up per institution. Your admin invites lecturers with a staff code, lecturers run their classes, and students only see what their classes share.
              </p>
              <Link href="/signup" className={`${linkBtn} mt-8 h-12 bg-lime px-6 text-[15px] text-ink hover:bg-lime-2`}>
                Set up your institution <ArrowRight className="size-4" />
              </Link>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {schoolPoints.map((p) => (
                <div key={p.title} className="rounded-2xl border border-paper/10 bg-ink-2 p-5">
                  <span className="grid size-10 place-items-center rounded-xl bg-paper/10 text-lime">{p.icon}</span>
                  <h3 className="mt-4 text-[16px] font-extrabold">{p.title}</h3>
                  <p className="mt-1 text-[14px] leading-relaxed text-paper/70">{p.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="scroll-mt-20">
          <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:py-24">
            <h2 className="text-[30px] font-extrabold sm:text-[36px]">Questions</h2>
            <div className="mt-8 divide-y divide-line rounded-2xl border border-line bg-paper">
              {faqs.map((f) => (
                <details key={f.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-bold">
                    {f.q}
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sage text-moss transition group-open:rotate-45" aria-hidden>
                      +
                    </span>
                  </summary>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink-3">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="px-4 pb-20 sm:px-6">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 rounded-3xl bg-lime px-6 py-10 sm:px-10 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-[26px] font-extrabold leading-tight sm:text-[32px]">Bring your class notes to life this term</h2>
              <p className="mt-2 max-w-lg text-[15px] text-ink-3">Set up your institution, create a class and share the code. Students can start the same day.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link href="/signup" className={`${linkBtn} h-12 bg-ink px-6 text-[15px] text-paper hover:bg-ink-3`}>
                Get started <ArrowRight className="size-4" />
              </Link>
              <Link href="/login" className={`${linkBtn} h-12 border border-ink/20 px-6 text-[15px] text-ink hover:bg-lime-2`}>
                Sign in
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-cream/60">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-xs">
            <Logo />
            <p className="mt-3 text-[13px] text-muted">An AI study platform from Kigali, for students and lecturers in Rwanda.</p>
          </div>
          <nav className="grid grid-cols-2 gap-x-10 gap-y-2 text-[14px] text-ink-3" aria-label="Footer">
            <a href="#how" className="hover:text-ink">How it works</a>
            <Link href="/signup" className="hover:text-ink">Get started</Link>
            <a href="#features" className="hover:text-ink">Features</a>
            <Link href="/login" className="hover:text-ink">Sign in</Link>
            <a href="#schools" className="hover:text-ink">For schools</a>
            <a href="#faq" className="hover:text-ink">FAQ</a>
          </nav>
        </div>
        <div className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[12px] text-muted sm:px-6">
            <span>© Algojua, Kigali</span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5" /> Parental consent for students under 16, built in
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
