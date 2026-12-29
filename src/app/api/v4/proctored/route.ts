import { z } from "zod";
import { db } from "@/lib/db";
import { activeMemberships, isStaff, membershipIn, requireUser, type Viewer } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant } from "@/lib/v4/sympy";
import { nextMasteryTransition } from "@/lib/v4/coaching";
import { scheduleVerifiedSoloRecheck } from "@/lib/v4/fsrs-retention";
import { MAX_SEED } from "@/lib/v4/types";

export const PASS_RATIO = 0.7;

export interface QuizRow {
  id: string;
  institutionId: string | null;
  title: string;
  syllabusCodes: string[];
  kind: "baseline" | "transfer" | "practice";
  mode: "lab_ai_off" | "paper_csv";
  seed: number | null;
  opensAt: Date | null;
  closesAt: Date | null;
}

function staffOf(user: Viewer, institutionId: string | null | undefined): boolean {
  return !!institutionId && isStaff(membershipIn(user, institutionId));
}

/**
 * The ONLY path to verified_solo. Promotes the learner's mastery for each syllabus code and schedules
 * the 14–21 day spaced re-check. Deterministic: no model is involved.
 */
export async function promoteVerifiedSolo(userId: string, syllabusCodes: string[]): Promise<void> {
  const sql = db();
  const now = new Date();
  for (const code of syllabusCodes) {
    // v5.1 Sprint 4: per-learner FSRS re-check (kept within the legacy 14–21 day window) when V51_DAILY_COLD is on.
    const due = await scheduleVerifiedSoloRecheck(userId, code, now);
    const [m] = await sql<{ state: "not_started" | "practiced_with_help" | "verified_solo" }[]>`
      select state from mastery_records where user_id = ${userId} and syllabus_code = ${code}`;
    const next = nextMasteryTransition({ currentState: m?.state ?? "not_started", solvedSolo: true, isProctored: true });
    await sql`
      insert into mastery_records (user_id, syllabus_code, state, solo_verified_at, recheck_due_at, last_active_at, updated_at)
      values (${userId}, ${code}, ${next}, ${now}, ${due}, ${now}, ${now})
      on conflict (user_id, syllabus_code) do update set
        state = excluded.state,
        solo_verified_at = coalesce(mastery_records.solo_verified_at, excluded.solo_verified_at),
        recheck_due_at = excluded.recheck_due_at,
        guided_concept_only = false,
        last_active_at = now(), updated_at = now()
      `;
  }
}

/** Ensure a lab quiz is open, the learner belongs to its institution, and the template is part of it. */
export async function assertLabQuizOpen(
  userId: string,
  quizId: string,
  templateId: string,
): Promise<{ id: string; syllabusCodes: string[]; seed: number }> {
  const sql = db();
  const [q] = await sql<QuizRow[]>`
    select id, institution_id, title, syllabus_codes, kind, mode, seed, opens_at, closes_at
    from v4_proctored_quizzes where id = ${quizId}`;
  if (!q) throw notFound("Quiz not found.");
  if (q.mode !== "lab_ai_off") throw badRequest("This quiz is a paper quiz; scores are imported by staff.");
  const now = Date.now();
  if (q.opensAt && new Date(q.opensAt).getTime() > now) throw forbidden("This quiz hasn't opened yet.");
  if (q.closesAt && new Date(q.closesAt).getTime() < now) throw forbidden("This quiz is closed.");
  if (q.institutionId) {
    const [m] = await sql<{ n: number }[]>`
      select count(*)::int as n from memberships
      where user_id = ${userId} and institution_id = ${q.institutionId} and status = 'active'`;
    if (!m?.n) throw forbidden("You aren't a member of this quiz's institution.");
  }
  const [t] = await sql<{ syllabusCode: string }[]>`select syllabus_code from problem_templates where id = ${templateId}`;
  if (!t || !q.syllabusCodes.includes(t.syllabusCode)) throw badRequest("That problem isn't part of this quiz.");
  return { id: q.id, syllabusCodes: q.syllabusCodes, seed: q.seed ?? 1 };
}

/** The seed a quiz assigns to every question (defaults to 1 when the quiz has no seed). */
export function quizSeed(q: { seed: number | null }): number {
  return q.seed ?? 1;
}

/** Parse a CSV of paper quiz scores: header with email|user_id, score, optional max_score. */
export function parseScoreCsv(csv: string): { key: string; score: number; maxScore: number | null }[] {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const split = (l: string) => l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
  let header = split(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, "_"));
  let start = 1;
  if (!header.some((h) => ["email", "user_id", "userid", "student", "student_email"].includes(h))) {
    header = ["email", "score", "max_score"];
    start = 0;
  }
  const keyIdx = header.findIndex((h) => ["email", "user_id", "userid", "student", "student_email"].includes(h));
  const scoreIdx = header.findIndex((h) => ["score", "marks", "points"].includes(h));
  const maxIdx = header.findIndex((h) => ["max_score", "max", "out_of", "total"].includes(h));
  if (keyIdx < 0 || scoreIdx < 0) throw badRequest("CSV needs columns: email (or user_id), score.");
  const out: { key: string; score: number; maxScore: number | null }[] = [];
  for (const line of lines.slice(start)) {
    const cells = split(line);
    const key = cells[keyIdx] ?? "";
    const score = Number(cells[scoreIdx]);
    if (!key || !Number.isFinite(score) || score < 0) continue;
    const max = maxIdx >= 0 && cells[maxIdx] !== "" ? Number(cells[maxIdx]) : NaN;
    out.push({ key, score, maxScore: Number.isFinite(max) && max > 0 ? max : null });
  }
  return out;
}

const Create = z.object({
  action: z.literal("create"),
  institutionId: z.string().uuid(),
  title: z.string().trim().min(1).max(160),
  templateIds: z.array(z.string().min(1).max(200)).min(1).max(20),
  kind: z.enum(["baseline", "transfer", "practice"]).default("practice"),
  mode: z.enum(["lab_ai_off", "paper_csv"]).default("lab_ai_off"),
  seed: z.number().int().min(0).max(MAX_SEED).optional(),
  opensAt: z.string().datetime().optional(),
  closesAt: z.string().datetime().optional(),
});

const ImportCsv = z.object({
  action: z.literal("import_csv"),
  quizId: z.string().uuid(),
  csv: z.string().min(1).max(500_000),
  /** Default max score when the CSV has no max_score column. */
  maxScore: z.number().positive().max(10_000).optional(),
});

/**
 * GET /api/v4/proctored                      -> quizzes visible to the caller
 * GET /api/v4/proctored?quizId=...           -> one quiz with its AI-off problems (no answers, no help)
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const sql = db();
  const params = new URL(req.url).searchParams;
  const quizId = params.get("quizId");
  const instIds = activeMemberships(user).map((m) => m.institutionId);

  if (quizId) {
    if (!/^[0-9a-f-]{36}$/i.test(quizId)) throw notFound("Quiz not found.");
    const [q] = await sql<QuizRow[]>`
      select id, institution_id, title, syllabus_codes, kind, mode, seed, opens_at, closes_at
      from v4_proctored_quizzes where id = ${quizId}`;
    if (!q) throw notFound("Quiz not found.");
    const staff = staffOf(user, q.institutionId);
    if (!staff && q.institutionId && !instIds.includes(q.institutionId)) throw notFound("Quiz not found.");
    if (!staff) {
      // Learners may only open a quiz inside its scheduled window.
      const nowMs = Date.now();
      if (q.opensAt && new Date(q.opensAt).getTime() > nowMs) throw forbidden("This quiz hasn't opened yet.");
      if (q.closesAt && new Date(q.closesAt).getTime() < nowMs) throw forbidden("This quiz is closed.");
    }
    await ensureAlgojuaIpTemplatesSeeded();
    const templates = await sql<{ id: string; templateKey: string; syllabusCode: string; topic: string; title: string }[]>`
      select id, template_key, syllabus_code, topic, title from problem_templates
      where syllabus_code = any(${q.syllabusCodes}) and tier in ('algojua_ip', 'nesa_public')
      order by syllabus_code`;
    const seed = quizSeed(q);
    const problems = [];
    for (const t of templates) {
      const v = await generateVariant(t.templateKey, seed);
      problems.push({
        templateId: t.id,
        seed,
        topic: t.topic,
        title: t.title,
        prompt: v.prompt,
        promptLatex: v.promptLatex,
        unit: v.unit,
      });
    }
    const scores = staff
      ? await sql`select s.user_id, u.name, u.email, s.score, s.max_score, s.source, s.created_at
                  from v4_quiz_scores s join users u on u.id = s.user_id where s.quiz_id = ${q.id} order by u.name`
      : await sql`select score, max_score, source, created_at from v4_quiz_scores where quiz_id = ${q.id} and user_id = ${user.id}`;
    return Response.json(
      {
        quiz: { id: q.id, title: q.title, kind: q.kind, mode: q.mode, opensAt: q.opensAt, closesAt: q.closesAt, institutionId: q.institutionId },
        problems: q.mode === "lab_ai_off" ? problems : [],
        aiOff: true,
        helpDisabled: true,
        scores,
        isStaff: staff,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const quizzes = await sql`
    select q.id, q.institution_id, q.title, q.syllabus_codes, q.kind, q.mode, q.opens_at, q.closes_at, q.created_at,
           (select count(*)::int from v4_quiz_scores s where s.quiz_id = q.id) as score_count
    from v4_proctored_quizzes q
    where q.institution_id = any(${instIds}::uuid[])
    order by q.created_at desc limit 100`;
  const staffInstitutions = activeMemberships(user).filter((m) => isStaff(m)).map((m) => ({ id: m.institutionId, name: m.institutionName }));
  return Response.json({ quizzes, staffInstitutions }, { headers: { "Cache-Control": "no-store" } });
});

/**
 * POST /api/v4/proctored
 *  { action: "create", institutionId, title, templateIds, kind, mode }   (staff)
 *  { action: "import_csv", quizId, csv, maxScore? }                       (staff; paper quiz scores)
 * Lab answers are submitted through POST /api/v4/attempts with quizId, where help is refused.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-proctored:${user.id}`, 60, 60_000);
  const raw = (await readJson(req)) as { action?: string };
  const sql = db();

  if (raw?.action === "create") {
    const body = Create.parse(raw);
    if (!staffOf(user, body.institutionId)) throw forbidden("Only institution staff can create proctored quizzes.");
    await ensureAlgojuaIpTemplatesSeeded();
    const rows = await sql<{ id: string; syllabusCode: string }[]>`
      select id, syllabus_code from problem_templates
      where id = any(${body.templateIds}) and tier in ('algojua_ip', 'nesa_public')`;
    if (rows.length !== new Set(body.templateIds).size) throw badRequest("Choose verified templates only.");
    const codes = [...new Set(rows.map((r) => r.syllabusCode))];
    const [q] = await sql<{ id: string }[]>`
      insert into v4_proctored_quizzes (institution_id, created_by, title, syllabus_codes, kind, mode, seed, opens_at, closes_at)
      values (${body.institutionId}, ${user.id}, ${body.title}, ${codes}, ${body.kind}, ${body.mode},
              ${body.seed ?? Math.floor(Math.random() * 1_000_000)},
              ${body.opensAt ?? null}, ${body.closesAt ?? null})
      returning id`;
    return Response.json({ quizId: q.id, syllabusCodes: codes, aiOff: body.mode === "lab_ai_off" }, { status: 201 });
  }

  if (raw?.action === "import_csv") {
    const body = ImportCsv.parse(raw);
    const [q] = await sql<QuizRow[]>`
      select id, institution_id, title, syllabus_codes, kind, mode, seed, opens_at, closes_at
      from v4_proctored_quizzes where id = ${body.quizId}`;
    if (!q) throw notFound("Quiz not found.");
    if (!staffOf(user, q.institutionId)) throw forbidden("Only institution staff can import scores.");
    const parsed = parseScoreCsv(body.csv);
    if (!parsed.length) throw badRequest("No valid rows found in the CSV.");
    const imported: { key: string; userId: string; score: number; maxScore: number; passed: boolean }[] = [];
    const skipped: string[] = [];
    for (const r of parsed) {
      const isUuid = /^[0-9a-f-]{36}$/i.test(r.key);
      const [u] = await sql<{ id: string }[]>`
        select u.id from users u
        join memberships m on m.user_id = u.id and m.institution_id = ${q.institutionId} and m.status = 'active'
        where ((${isUuid} and u.id::text = ${r.key}) or (not ${isUuid} and lower(u.email) = lower(${r.key})))
        limit 1`;
      if (!u) {
        skipped.push(r.key);
        continue;
      }
      const maxScore = r.maxScore ?? body.maxScore ?? 100;
      if (r.score > maxScore) {
        skipped.push(r.key);
        continue;
      }
      await sql`
        insert into v4_quiz_scores (quiz_id, user_id, score, max_score, source, recorded_by)
        values (${q.id}, ${u.id}, ${r.score}, ${maxScore}, 'csv', ${user.id})
        on conflict (quiz_id, user_id) do update set
          score = excluded.score, max_score = excluded.max_score, source = 'csv', recorded_by = excluded.recorded_by`;
      const passed = r.score / maxScore >= PASS_RATIO;
      if (passed) await promoteVerifiedSolo(u.id, q.syllabusCodes);
      imported.push({ key: r.key, userId: u.id, score: r.score, maxScore, passed });
    }
    return Response.json({ imported, skipped, passRatio: PASS_RATIO });
  }

  throw badRequest("Unknown action.");
});
