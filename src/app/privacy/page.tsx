// The public privacy notice for students, parents and deans. Plain server-rendered text: it needs no JavaScript.
// Every statement here matches the code (docs/DATA-MAP.md has the detail, and tests/privacy-page.test.ts checks
// that each feature it names exists). It stays marked as a draft until a lawyer has reviewed it.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui";
import { privacyContact } from "./contact";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Algojua keeps about students, where it goes, who can see it and what you can do about it.",
};

// Reads the contact setting when the page is served, so a server that sets it later shows it without a rebuild.
export const dynamic = "force-dynamic";

const UPDATED = "31 December 2026";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 border-t border-line pt-7">
      <h2 id={`${id}-title`} className="text-[20px] font-extrabold leading-snug text-ink">{title}</h2>
      <div className="mt-3 space-y-3 text-[15.5px] leading-relaxed text-ink-2">{children}</div>
    </section>
  );
}

function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-moss" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

const WHO_SEES: [string, string][] = [
  ["You", "Everything about you: your chats, answers, scores, notes, files and what the tutor remembers."],
  ["Your lecturer or teacher", "Your name and email, your progress and scores in their course, the latest questions asked in their course (without who asked them), and the mistakes the class makes most."],
  ["Your school's admins", "Your name, email, year of birth, whether a guardian's consent is needed or recorded, your courses, scores and activity. They can download a list of students with their courses and scores."],
  ["The Algojua team", "Counts of students and staff for each school, not your work. When something breaks, an engineer may need to look in the database to fix it."],
];

export default function PrivacyPage() {
  const contact = privacyContact();
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line bg-cream">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4 px-5 py-4">
          <Link href="/" aria-label="Algojua home" className="inline-flex min-h-11 items-center">
            <Logo />
          </Link>
          <Link href="/" className="inline-flex min-h-11 items-center text-[14px] font-semibold text-moss hover:text-ink">
            Back to Algojua
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-5 pb-16 pt-8">
        <p role="note" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[14.5px] font-semibold text-ink">
          Draft for review by a lawyer before the pilot.
        </p>

        <h1 className="mt-6 text-[30px] font-extrabold leading-tight">Privacy at Algojua</h1>
        <p className="mt-2 text-[14px] text-muted">Last updated {UPDATED}</p>
        <p className="mt-4 text-[16px] leading-relaxed text-ink-2">
          Algojua is a study tutor. Many students use it through their school or university. This page explains what we
          keep about you, why, where it goes, who can see it and what you can do. It is written for students, parents
          and deans.
        </p>

        <nav aria-label="On this page" className="mt-6 rounded-xl bg-cream px-4 py-3 text-[14.5px]">
          <p className="font-bold">On this page</p>
          <ol className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {[
              ["collect", "What we collect"],
              ["why", "Why we use it"],
              ["where", "Where it goes"],
              ["who", "Who in your school sees what"],
              ["under-16", "Children under 16"],
              ["choices", "Your choices"],
              ["keep", "How long we keep it"],
              ["contact", "Contact"],
              ["changes", "Changes to this page"],
            ].map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="inline-flex min-h-9 items-center text-moss underline-offset-2 hover:underline">{label}</a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-8 space-y-8">
          <Section id="collect" title="What we collect">
            <List
              items={[
                "Your name and email address, and your password. The password is stored scrambled (as a hash), so nobody can read it.",
                "If you join a secondary school: your year of birth. If you are under 16, your school also records your parent's or guardian's name and contact, and how they agreed.",
                "What you do in Algojua: the questions you ask the tutor, your quiz and exam answers and scores, your highlights and notes, and the files and links you add.",
                "What the tutor remembers: the ideas you find hard and the exact mistake you last made on each, so it can help you with them.",
                "Sign-in details: your device's internet (IP) address and browser type, to keep your account safe.",
              ]}
            />
            <p>Algojua has no adverts and no tracking tools.</p>
          </Section>

          <Section id="why" title="Why we use it">
            <List
              items={[
                "To answer your questions from your course notes, and show the page each answer comes from.",
                "To remember what you find hard, so practice and lessons fit you.",
                "To show your lecturer how the class is doing, and your school how its students are doing.",
                "To send account emails: confirming your address, resetting your password, invitations.",
                "To keep accounts safe and find out what happened if something goes wrong.",
              ]}
            />
          </Section>

          <Section id="where" title="Where it goes">
            <p>
              <strong>Where it is stored.</strong> Today Algojua runs on servers in Frankfurt, Germany (Vercel, with a
              Neon database). Before the pilot we plan to move it to a server in Rwanda (Stretch Cloud). We will update
              this page when it moves.
            </p>
            <p>
              <strong>The AI that answers.</strong> To answer you, Algojua sends an AI service your question, the parts
              of your course notes that match it, the last few messages of the chat, any text you selected, and the
              mistakes you made before on that idea. It does not send your name or email. It also takes out email
              addresses, phone numbers, ID numbers and card numbers that it finds in the text.
            </p>
            <p>
              <strong>Labs in lessons.</strong> When you press &ldquo;Review my code&rdquo; in a code lab, your code and
              its test results go to the AI service for feedback. Algojua keeps the feedback and a fingerprint of the
              code (so the same code gets the same feedback), not the code itself, though the feedback can quote a line
              of it back to you. Your lecturer sees only counts, and the feedback is in your data download.
              &ldquo;Ask about my graph&rdquo; sends where your points are on the graph, not anything you typed.
            </p>
            <p>
              <strong>Debate practice.</strong> When you practise a debate, what you write goes to the AI service,
              which argues the other side using your course files and then gives feedback. A motion you write yourself
              is checked first, and motions that attack a group of people, set Rwandans against each other or deny the
              1994 Genocide against the Tutsi are refused. Your lecturer sees only how many students practised and how
              many reached each level, never what you wrote.
            </p>
            <List
              items={[
                <><strong>DeepSeek</strong>, a company in China, writes most answers, quizzes and lessons, and marks written answers.</>,
                <><strong>Google</strong> (Gemini), a company in the United States, answers when DeepSeek cannot. It also helps search your notes, speaks the tutor&apos;s voice and reads YouTube videos.</>,
                "Your school may choose a different AI service for its students.",
              ]}
            />
            <p>
              <strong>Email.</strong> Account emails are sent through Google&apos;s Gmail, so Google handles your email
              address and the message.
            </p>
            <p>
              <strong>Speaking to the tutor.</strong> When you use the microphone, your own browser turns your voice
              into text. In Chrome, Google does this.
            </p>
          </Section>

          <Section id="who" title="Who in your school sees what">
            <dl className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {WHO_SEES.map(([who, what]) => (
                <div key={who} className="grid gap-1 px-4 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
                  <dt className="font-bold text-ink">{who}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
            <p>
              Some staff views are written in your school&apos;s activity log: opening a student&apos;s record or their
              written test answers or handed-in writing, a course&apos;s class list and questions, students&apos; next steps, common
              mistakes, a test&apos;s results and a course&apos;s results, and downloading the student list. The log
              keeps who looked, when, and which student or course, not what was shown. The same view is listed once
              every 30 minutes. If a staff member later deletes their account, these lines stay, without their name.
            </p>
          </Section>

          <Section id="safety-checks" title="Safety checks on messages to the tutor">
            <p>
              Before the AI answers, what a student writes to the tutor, asks during a whiteboard lesson, writes in a
              test answer, or sends as a photo of notes is checked for signs that they may be in danger, such as
              thoughts of self-harm or being hurt, and for content that doesn&apos;t belong in a study app. The check
              uses word lists and, unless the words already show it, a short AI check of the student&apos;s own words
              with phone numbers and ID numbers taken out.
            </p>
            <p>
              If a message is worrying, the student gets a kind reply with free help numbers instead of an AI answer,
              and the school&apos;s safety contacts are told in the app and by email. The email never contains what was
              written. Safety contacts, owners and admins can read the flagged words and the few messages before them;
              each time they open a flag it is written in the activity log. A safety contact can pause a
              student&apos;s tutor, and the student can appeal once. Parents and guardians are not told automatically.
              Flags are kept for 12 months, then deleted.
            </p>
          </Section>

          <Section id="writing" title="Writing tasks and the writing coach">
            <p>
              When a lecturer sets a writing task, the student plans and writes it in Algojua. Their work saves as they
              type, and a copy is kept on their own device until it reaches the server. If the lecturer allows it, a
              writing coach asks questions and gives feedback; it is told never to write the work for the student, and
              its feedback is checked before it is shown. What the student writes to the coach, and their draft when
              they ask for feedback, goes to the AI model with phone numbers and ID numbers taken out, and through the
              same safety check as messages to the tutor.
            </p>
            <p>
              Once the student hands the work in, the course&apos;s lecturers can read it with a record of how it was
              written: time spent in each stage, how many sittings, saved versions, and large pastes. For a paste we
              keep only its size, its first 100 characters and whether it was the student&apos;s own earlier text, never
              the pasted text itself. The record is not an AI-detection score. Each time a lecturer opens a student&apos;s
              work it is written in the school&apos;s activity log. The work is kept with the student&apos;s account and is
              part of their data download.
            </p>
          </Section>

          <Section id="under-16" title="Children under 16">
            <p>
              When a student under 16 joins a school or university, the AI tutor stays locked until the school records
              a parent&apos;s or guardian&apos;s consent. Until then, the student can still read their course
              material. Rwanda&apos;s data protection law (Law Nº 058/2021) asks for this consent.
            </p>
          </Section>

          <Section id="choices" title="Your choices">
            <List
              items={[
                <><strong>See or delete what the tutor remembers</strong> on the Memory page: one idea, one class or everything. You can also pause memory.</>,
                <><strong>Delete a chat</strong> from the chat list.</>,
                <><strong>Download my data</strong> in Settings: a file with what Algojua keeps about you.</>,
                <><strong>Delete my account</strong> in Settings. You type your email to confirm, and you must have signed in within the last 30 minutes. This deletes your account and your work for good.</>,
                "You can also ask your school to see, correct or delete your information.",
              ]}
            />
          </Section>

          <Section id="keep" title="How long we keep it">
            <List
              items={[
                "Your account, chats, answers and files: until you delete them or your account.",
                "The detailed record of each answer the tutor remembers: 12 months, or 6 months for secondary school students. A remembered mistake is cleared after 6 months.",
                "Debate practice: 12 months after your last turn.",
                "The text of account emails: cleared after 30 days.",
                "Sign-in records: deleted when they expire, 7 days after you last used Algojua on that device.",
                "On the planned server in Rwanda, nightly backup copies are kept for 14 days.",
              ]}
            />
          </Section>

          <Section id="contact" title="Contact">
            {contact ? (
              <p>
                Questions about your data: write to{" "}
                <a href={`mailto:${contact}`} className="font-semibold text-moss underline underline-offset-2">{contact}</a>, or ask your school.
              </p>
            ) : (
              <p>Questions about your data: ask your school or write to the Algojua team.</p>
            )}
          </Section>

          <Section id="changes" title="Changes to this page">
            <p>
              This is a draft. It will change after a lawyer reviews it and when Algojua moves to a server in Rwanda.
              The date at the top shows when it last changed.
            </p>
          </Section>
        </div>
      </main>
    </div>
  );
}
