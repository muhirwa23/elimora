"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client/api";

interface RoutedTopic {
  topic: string;
  mode: "verified_quant_track" | "guided_concept_mode";
  label: string;
  templateId: string | null;
  templateTitle: string | null;
  practiceUrl: string | null;
}

const C = { paper: "#fffefa", cream: "#f6f5ed", ink: "#102b2b", lime: "#d5f07b", moss: "#4f784f", coral: "#e06a4e", line: "#d8dfd5" };

export default function UploadPage() {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [topics, setTopics] = useState<RoutedTopic[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      let r: { topics: RoutedTopic[] };
      if (file) {
        const form = new FormData();
        form.set("file", file);
        r = await api("/api/v4/uploads", { form });
      } else {
        r = await api("/api/v4/uploads", { body: { text } });
      }
      setTopics(r.topics);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const matched = topics?.filter((t) => t.mode === "verified_quant_track") ?? [];
  const guided = topics?.filter((t) => t.mode === "guided_concept_mode") ?? [];

  return (
    <div style={{ color: C.ink, display: "grid", gap: 16, maxWidth: 860 }}>
      <header>
        <h1 style={{ margin: 0, fontSize: 26 }}>Your study list</h1>
        <p style={{ margin: "4px 0 0", opacity: 0.75 }}>
          Paste your own study list or upload a PDF or text file. Topics that match a verified template go to the
          Verified Quant Track; anything else becomes private Guided Concept Mode (study support only, never graded).
        </p>
      </header>

      <section style={{ background: C.paper, border: `1px solid ${C.line}`, borderRadius: 16, padding: 18 }}>
        <label style={{ fontWeight: 600 }}>
          One topic per line
          <textarea
            rows={7}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Compound interest\nBond pricing\nPhotosynthesis"}
            style={{ display: "block", width: "100%", marginTop: 6, borderRadius: 10, border: `1px solid ${C.line}`, padding: 10 }}
          />
        </label>
        <label style={{ display: "block", marginTop: 10, fontSize: 14 }}>
          Or a PDF / text file:{" "}
          <input type="file" accept=".pdf,.txt,.md,application/pdf,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <button
          type="button"
          disabled={busy || (!file && !text.trim())}
          onClick={submit}
          style={{ marginTop: 12, height: 40, padding: "0 16px", borderRadius: 12, border: "none", background: C.ink, color: C.paper, fontWeight: 700, cursor: "pointer" }}
        >
          Route my topics
        </button>
        {error && <p role="alert" style={{ color: C.coral }}>{error}</p>}
      </section>

      {topics && (
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
          <section style={{ background: C.paper, border: `1px solid ${C.moss}`, borderRadius: 16, padding: 18 }}>
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Verified Quant Track</h2>
            <p style={{ fontSize: 13, opacity: 0.75 }}>Graded deterministically by the symbolic engine.</p>
            {matched.length === 0 && <p>No topics matched a verified template.</p>}
            <ul style={{ paddingLeft: 18 }}>
              {matched.map((t) => (
                <li key={t.topic} style={{ marginBottom: 6 }}>
                  {t.topic} →{" "}
                  <Link href={t.practiceUrl ?? "/app/practice"} style={{ color: C.moss, fontWeight: 600 }}>
                    {t.templateTitle}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section style={{ background: C.paper, border: `1px dashed ${C.line}`, borderRadius: 16, padding: 18 }}>
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Guided Concept Mode</h2>
            <p style={{ fontSize: 13, opacity: 0.75 }}>
              Study support only: never graded, never counted as mastery, and never shown on Readiness Cards. Private to you.
            </p>
            {guided.length === 0 && <p>Nothing here.</p>}
            <ul style={{ paddingLeft: 18 }}>
              {guided.map((t) => (
                <li key={t.topic}>{t.topic}</li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
