"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { MathLiveInput } from "@/components/v4/MathLiveInput";

interface QuizSummary {
  id: string;
  institutionId: string | null;
  title: string;
  kind: string;
  mode: string;
  scoreCount: number;
}
interface Problem { templateId: string; seed: number; topic: string; title: string; prompt: string; unit: string | null }
interface Brief {
  institutionName: string;
  headline: string;
  baseline: { learners: number; avgPercent: number | null; passRate: number | null };
  transfer: { learners: number; avgPercent: number | null; passRate: number | null };
  changePoints: number | null;
  mastery: { practicedWithHelp: number; verifiedSolo: number };
  soloTransfer: { rate: number | null };
  dropoutAlerts: number;
}

const C = { paper: "#fffefa", cream: "#f6f5ed", ink: "#102b2b", lime: "#d5f07b", moss: "#4f784f", coral: "#e06a4e", line: "#d8dfd5" };
const card: React.CSSProperties = { background: C.paper, border: `1px solid ${C.line}`, borderRadius: 16, padding: 18, color: C.ink };
const btn: React.CSSProperties = { height: 38, padding: "0 14px", borderRadius: 10, border: "none", background: C.ink, color: C.paper, fontWeight: 700, cursor: "pointer" };
const pct = (v: number | null) => (v === null ? "—" : `${v}%`);

export default function ProctoredPage() {
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [templates, setTemplates] = useState<{ id: string; title: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // create form
  const [inst, setInst] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("practice");
  const [mode, setMode] = useState("lab_ai_off");
  const [picked, setPicked] = useState<string[]>([]);

  // csv
  const [csvQuiz, setCsvQuiz] = useState("");
  const [csv, setCsv] = useState("");

  // brief
  const [brief, setBrief] = useState<Brief | null>(null);

  // lab
  const [lab, setLab] = useState<{ id: string; title: string; problems: Problem[] } | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, boolean>>({});

  const reload = () =>
    api<{ quizzes: QuizSummary[]; staffInstitutions: { id: string; name: string }[] }>("/api/v4/proctored")
      .then((r) => {
        setQuizzes(r.quizzes);
        setStaff(r.staffInstitutions);
        if (!inst && r.staffInstitutions[0]) setInst(r.staffInstitutions[0].id);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoaded(true));

  useEffect(() => {
    reload();
    api<{ templates: { id: string; title: string; tier: string }[] }>("/api/v4/templates")
      .then((r) => setTemplates(r.templates.filter((t) => t.tier !== "personal_upload")))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function create() {
    setError(null);
    try {
      await api("/api/v4/proctored", { body: { action: "create", institutionId: inst, title, templateIds: picked, kind, mode } });
      setNotice("Quiz created.");
      setTitle("");
      setPicked([]);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function importCsv() {
    setError(null);
    try {
      const r = await api<{ imported: { passed: boolean }[]; skipped: string[] }>("/api/v4/proctored", {
        body: { action: "import_csv", quizId: csvQuiz, csv },
      });
      setNotice(`Imported ${r.imported.length} scores (${r.imported.filter((i) => i.passed).length} passed).${r.skipped.length ? ` Skipped: ${r.skipped.join(", ")}` : ""}`);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function loadBrief() {
    setError(null);
    try {
      const r = await api<{ brief: Brief }>(`/api/v4/proctored/impact-brief?institutionId=${inst}`);
      setBrief(r.brief);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function openLab(id: string) {
    setError(null);
    try {
      const r = await api<{ quiz: { id: string; title: string; mode: string }; problems: Problem[] }>(`/api/v4/proctored?quizId=${id}`);
      if (r.quiz.mode !== "lab_ai_off") {
        setNotice("This is a paper quiz. Your teacher records the scores.");
        return;
      }
      setLab({ id, title: r.quiz.title, problems: r.problems });
      setAnswers({});
      setResults({});
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function submitLab(p: Problem) {
    if (!lab) return;
    try {
      const r = await api<{ isCorrect: boolean; masteryState: string }>("/api/v4/attempts", {
        body: { templateId: p.templateId, seed: p.seed, submittedLatex: answers[p.templateId] ?? "", quizId: lab.id },
      });
      setResults((s) => ({ ...s, [p.templateId]: r.isCorrect }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (lab) {
    return (
      <div style={{ display: "grid", gap: 14, color: C.ink, maxWidth: 820 }}>
        <div style={{ ...card, background: C.ink, color: C.paper }}>
          <strong>{lab.title}</strong> · Proctored computer-lab mode: AI off. No hints, walkthroughs or worked examples.
        </div>
        {lab.problems.map((p, i) => (
          <section key={p.templateId} style={card}>
            <div style={{ fontSize: 13, opacity: 0.7 }}>Question {i + 1} · {p.topic}</div>
            <p style={{ fontSize: 17 }}>{p.prompt}</p>
            <MathLiveInput
              value={answers[p.templateId] ?? ""}
              onChange={(v) => setAnswers((s) => ({ ...s, [p.templateId]: v }))}
              unit={p.unit ?? undefined}
              disabled={results[p.templateId] !== undefined}
            />
            <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center" }}>
              <button type="button" style={btn} disabled={results[p.templateId] !== undefined} onClick={() => submitLab(p)}>Submit</button>
              {results[p.templateId] !== undefined && (
                <span style={{ color: results[p.templateId] ? C.moss : C.coral, fontWeight: 600 }}>
                  {results[p.templateId] ? "Correct" : "Incorrect"}
                </span>
              )}
            </div>
          </section>
        ))}
        <button type="button" style={{ ...btn, background: C.lime, color: C.ink, justifySelf: "start" }} onClick={() => setLab(null)}>
          Back to quizzes
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16, color: C.ink }}>
      <header>
        <h1 style={{ margin: 0, fontSize: 26 }}>Proctored quizzes</h1>
        <p style={{ margin: "4px 0 0", opacity: 0.75 }}>
          Verified solo mastery comes only from a passed proctored quiz, in the computer lab with AI off or from imported paper scores.
        </p>
      </header>
      {error && <p role="alert" style={{ color: C.coral }}>{error}</p>}
      {notice && <p role="status" style={{ color: C.moss }}>{notice}</p>}

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Quizzes</h2>
        {!loaded && !error && <p style={{ opacity: 0.7 }}>Loading quizzes…</p>}
        {loaded && quizzes.length === 0 && (
          <div style={{ background: C.cream, border: `1px dashed ${C.line}`, borderRadius: 12, padding: 18, textAlign: "center" }}>
            <strong style={{ display: "block", fontSize: 16 }}>No proctored quizzes scheduled</strong>
            <p style={{ margin: "6px 0 0", opacity: 0.8, fontSize: 14 }}>
              {staff.length > 0
                ? "You get visibility into which problems each student solved cold, without AI. Proctored lab quizzes you create for your learners will be listed here."
                : "Proctored lab quizzes appear here when an instructor schedules one for you. Until then, keep practising in the Practice Arena and build your cold-solve confidence."}
            </p>
          </div>
        )}
        <ul style={{ listStyle: "none", padding: 0 }}>
          {quizzes.map((q) => (
            <li key={q.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "8px 0", borderBottom: `1px solid ${C.line}` }}>
              <span>
                <strong>{q.title}</strong> · {q.kind} · {q.mode === "lab_ai_off" ? "Lab, AI off" : "Paper + CSV"} · {q.scoreCount} scores
              </span>
              {q.mode === "lab_ai_off" && <button type="button" style={btn} onClick={() => openLab(q.id)}>Open</button>}
            </li>
          ))}
        </ul>
      </section>

      {staff.length > 0 && (
        <>
          <section style={card}>
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Create a proctored quiz</h2>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <select value={inst} onChange={(e) => setInst(e.target.value)} aria-label="Institution">
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Quiz title" aria-label="Quiz title" />
              <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
                <option value="baseline">Week-1 baseline</option>
                <option value="transfer">Week-6 unseen transfer</option>
                <option value="practice">Practice</option>
              </select>
              <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Mode">
                <option value="lab_ai_off">Computer lab, AI off</option>
                <option value="paper_csv">Paper + CSV import</option>
              </select>
            </div>
            <div style={{ maxHeight: 200, overflowY: "auto", marginTop: 10, border: `1px solid ${C.line}`, borderRadius: 10, padding: 8 }}>
              {templates.map((t) => (
                <label key={t.id} style={{ display: "block", fontSize: 14 }}>
                  <input
                    type="checkbox"
                    checked={picked.includes(t.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, t.id] : p.filter((x) => x !== t.id)))}
                  />{" "}
                  {t.title}
                </label>
              ))}
            </div>
            <button type="button" style={{ ...btn, marginTop: 10 }} disabled={!title.trim() || !picked.length || !inst} onClick={create}>
              Create quiz
            </button>
          </section>

          <section style={card}>
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Import paper quiz scores (CSV)</h2>
            <select value={csvQuiz} onChange={(e) => setCsvQuiz(e.target.value)} aria-label="Quiz for CSV import">
              <option value="">Choose a quiz…</option>
              {quizzes.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
            </select>
            <textarea
              rows={5}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              placeholder={"email,score,max_score\nstudent@example.com,8,10"}
              aria-label="CSV scores"
              style={{ display: "block", width: "100%", marginTop: 8, borderRadius: 10, border: `1px solid ${C.line}`, padding: 8 }}
            />
            <button type="button" style={{ ...btn, marginTop: 8 }} disabled={!csvQuiz || !csv.trim()} onClick={importCsv}>Import scores</button>
          </section>

          <section style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>Principal / Dean Impact Brief</h2>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" style={btn} onClick={loadBrief}>Load brief</button>
                {brief && (
                  <a href={`/api/v4/proctored/impact-brief?institutionId=${inst}&format=html`} target="_blank" rel="noreferrer" style={{ ...btn, background: C.lime, color: C.ink, textDecoration: "none", display: "inline-flex", alignItems: "center" }}>
                    Printable view
                  </a>
                )}
              </div>
            </div>
            {brief && (
              <div style={{ marginTop: 12 }}>
                <p>{brief.headline}</p>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr><th align="left">Measure</th><th align="left">Learners</th><th align="left">Average</th><th align="left">Pass rate</th></tr></thead>
                  <tbody>
                    <tr><td>Week-1 baseline</td><td>{brief.baseline.learners}</td><td>{pct(brief.baseline.avgPercent)}</td><td>{pct(brief.baseline.passRate)}</td></tr>
                    <tr><td>Week-6 unseen transfer</td><td>{brief.transfer.learners}</td><td>{pct(brief.transfer.avgPercent)}</td><td>{pct(brief.transfer.passRate)}</td></tr>
                  </tbody>
                </table>
                <p style={{ fontSize: 14 }}>
                  Verified solo: {brief.mastery.verifiedSolo} · Practiced with help: {brief.mastery.practicedWithHelp} · Inactive 10+ days: {brief.dropoutAlerts}
                </p>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
