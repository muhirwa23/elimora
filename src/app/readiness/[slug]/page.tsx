import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadReadinessCard, SELF_TESTED_LABEL } from "@/lib/v4/readiness";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Readiness Card",
  description: "Algojua Readiness Card: cold score vs hinted score. Self-tested, not proctored.",
  robots: { index: false, follow: false },
};

const C = {
  cream: "#f6f5ed",
  paper: "#fffefa",
  ink: "#102b2b",
  lime: "#d5f07b",
  moss: "#4f784f",
  coral: "#e06a4e",
  line: "#d8dfd5",
  muted: "#687a74",
};

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Kigali" }).format(new Date(iso));
}

/** /readiness/[slug] — public, shareable Readiness Card. */
export default async function ReadinessCardPage({ params }: PageProps<"/readiness/[slug]">) {
  const { slug } = await params;
  const card = await loadReadinessCard(decodeURIComponent(slug));
  if (!card) notFound();

  const scoreBox = (label: string, value: string, accent: string) => (
    <div style={{ flex: "1 1 160px", background: C.cream, borderRadius: 14, padding: "16px 18px", borderTop: `4px solid ${accent}` }}>
      <div style={{ fontSize: 13, color: C.muted, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.1, marginTop: 4 }}>{value}</div>
    </div>
  );

  return (
    <main style={{ minHeight: "100vh", background: C.cream, color: C.ink, padding: "32px 16px" }}>
      <div style={{ maxWidth: 680, margin: "0 auto", display: "grid", gap: 20 }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Link href="/" style={{ color: C.ink, fontWeight: 700, textDecoration: "none", fontSize: 20 }}>
            Algojua
          </Link>
          <span style={{ fontSize: 13, color: C.muted }}>Independent Mastery System</span>
        </header>

        <article
          data-testid="readiness-card"
          style={{
            background: C.paper,
            border: `1px solid ${C.line}`,
            borderRadius: 18,
            padding: 28,
            boxShadow: "0 1px 2px rgb(16 43 43 / 0.06), 0 8px 24px rgb(16 43 43 / 0.06)",
          }}
        >
          <div style={{ fontSize: 13, letterSpacing: 1, textTransform: "uppercase", color: C.moss, fontWeight: 700 }}>
            Readiness Card
          </div>
          <h1 style={{ fontSize: 28, margin: "6px 0 4px" }}>{card.trackName}</h1>
          <div style={{ color: C.muted, fontSize: 14 }}>{formatDate(card.createdAt)}</div>

          <div
            data-testid="self-tested-label"
            style={{
              display: "inline-block",
              marginTop: 14,
              background: C.lime,
              color: C.ink,
              borderRadius: 999,
              padding: "6px 14px",
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            {SELF_TESTED_LABEL}
          </div>

          <div style={{ display: "flex", gap: 14, marginTop: 20, flexWrap: "wrap" }}>
            {scoreBox("Cold score", `${card.coldScore}/5`, C.ink)}
            {scoreBox("Hinted score", card.hintedScore === null ? "Not taken" : `${card.hintedScore}/5`, C.moss)}
          </div>

          {card.percentile !== null && (
            <div style={{ marginTop: 18, fontSize: 15 }}>
              Cold-score percentile on this track: <strong>{card.percentile}</strong>{" "}
              <span style={{ color: C.muted }}>(among {card.trackChecks90d} checks in the last 90 days)</span>
            </div>
          )}

          <p style={{ marginTop: 18, marginBottom: 0, fontSize: 13, color: C.muted }}>
            Cold score: answered alone in a timed 10-minute run with no hints and no AI. Hinted score: missed questions
            retried with a worked-example hint. Checked exactly by Algojua&apos;s symbolic math engine.
          </p>

          <div style={{ marginTop: 22, display: "flex", gap: 12, flexWrap: "wrap" }}>
            <a
              href={card.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                background: C.moss,
                color: C.paper,
                borderRadius: 12,
                padding: "12px 20px",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Share on WhatsApp
            </a>
            <Link
              href="/readiness"
              style={{
                background: C.paper,
                color: C.ink,
                border: `1px solid ${C.line}`,
                borderRadius: 12,
                padding: "12px 20px",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Take the Readiness Check
            </Link>
          </div>
        </article>

        <section
          style={{ background: C.ink, color: C.paper, borderRadius: 18, padding: 24, display: "grid", gap: 12 }}
          aria-labelledby="next-steps"
        >
          <h2 id="next-steps" style={{ margin: 0, fontSize: 20, color: C.lime }}>
            Keep proving it solo
          </h2>
          <p style={{ margin: 0, fontSize: 14, opacity: 0.9 }}>
            Practise with fresh problems graded by the symbolic engine, or bring your own private study list and we will
            route it to matching verified skills.
          </p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Link
              href="/app/practice"
              style={{ background: C.lime, color: C.ink, borderRadius: 12, padding: "10px 18px", fontWeight: 700, textDecoration: "none" }}
            >
              Start practising
            </Link>
            <Link
              href="/app/upload"
              style={{
                background: "transparent",
                color: C.paper,
                border: `1px solid ${C.paper}`,
                borderRadius: 12,
                padding: "10px 18px",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Upload a private study list
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
