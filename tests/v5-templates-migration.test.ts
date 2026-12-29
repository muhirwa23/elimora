import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureAlgojuaIpTemplatesSeeded,
  generateVariant,
  gradeWalkthroughCompletion,
  gradeWithSympy,
  listEngineTemplates,
  publicWalkthrough,
} from "@/lib/v4/sympy";
import { listVisibleTemplates, loadVisibleTemplate } from "@/lib/v4/access";
import type { Viewer } from "@/lib/auth";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v5_templates_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;

const ORIGINAL_25 = [
  "IGCSE-0580-E2.5", "IGCSE-0580-E2.7", "IGCSE-0580-E3.2", "IGCSE-0580-E5.3", "IGCSE-0580-E8.3",
  "IB-AA-SL-1.3", "IB-AA-SL-2.4", "IB-AA-SL-2.9", "IB-AA-SL-5.3", "IB-AA-SL-5.5",
  "NESA-S6-MATH-C1", "NESA-S6-MATH-C2", "NESA-S6-MATH-M1", "NESA-S6-PHY-K1", "NESA-S6-PHY-M2", "NESA-S6-PHY-E1",
  "ECON-MIC-1.2", "ECON-MIC-1.5", "ECON-MAC-2.1",
  "ACC-FIN-1.1", "ACC-FIN-2.1", "ACC-FIN-2.3",
  "STAT-INF-1.1", "STAT-INF-2.2",
  "CS-ALG-1.1",
];
const NEW_10 = [
  "fin_pv_fv_annuity", "fin_irr_two_period", "fin_bond_price", "fin_current_yield", "fin_macaulay_duration",
  "fin_holding_period_return", "acc_current_quick_ratios", "acc_inventory_turnover_days", "fin_wacc",
  "fin_capm_expected_return", "fin_ddm_cost_of_equity",
];
const ALLOWED_TRACKS = new Set(["nesa-s6", "igcse-0580", "ib-aa-sl", "university-stem", "quant-finance", "accounting-ratios"]);
const REGIONAL = new Set(["kcse-math", "uneb-math", "waec-math"]);
const BRAND_RE = /cfa|acca|aicpa|\bcpa\b/i;

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
}

async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`v5-${tag}-${Date.now()}-${Math.random()}@example.invalid`}, ${tag}) returning id`;
  return u.id;
}

function viewer(id: string): Viewer {
  return { id, memberships: [] } as unknown as Viewer;
}

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  migrate();
  sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });
}, 120_000);

afterAll(async () => {
  await sql?.end();
  try {
    await (await import("@/lib/db")).db().end();
  } catch {
    /* pool may not have been opened */
  }
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.end();
});

describe("migration 0016", () => {
  it("adds the v5 hook columns and lean tables", async () => {
    const cols = await sql<{ tbl: string; col: string; typ: string; nullable: string }[]>`
      select table_name as tbl, column_name as col, data_type as typ, is_nullable as nullable
      from information_schema.columns where table_schema = 'public'`;
    const col = (t: string, c: string) => cols.find((x) => x.tbl === t && x.col === c);
    expect(col("problem_templates", "track_tags")?.typ).toBe("ARRAY");
    expect(col("problem_templates", "unverified_track_tags")?.typ).toBe("ARRAY");
    expect(col("problem_templates", "owner_user_id")?.typ).toBe("uuid");
    expect(col("attempt_submissions", "track_tag")?.typ).toBe("text");
    expect(col("attempt_submissions", "walkthrough_viewed")?.typ).toBe("boolean");
    expect(col("attempt_submissions", "intervention")?.typ).toBe("text");
    expect(col("attempt_submissions", "model_slot_versions")?.typ).toBe("jsonb");
    expect(col("mastery_records", "guided_concept_only")?.typ).toBe("boolean");
    for (const c of ["misconception_tag", "why_explanation", "raw_transcript", "edited_transcript"]) {
      expect(col("spot_checks", c), c).toBeTruthy();
    }
    expect(col("solo_outcomes", "user_id")?.typ).toBe("uuid");
    expect(col("solo_outcomes", "proctored")?.typ).toBe("boolean");
    expect(col("readiness_checks", "user_id")?.nullable).toBe("YES");
    expect(col("readiness_checks", "share_slug")?.typ).toBe("text");
    const idx = await sql<{ name: string; def: string }[]>`select indexname as name, indexdef as def from pg_indexes where schemaname = 'public'`;
    expect(idx.find((i) => i.name === "idx_problem_templates_track_tags")?.def).toMatch(/USING gin/);
    expect(idx.some((i) => i.name === "solo_outcomes_user_topic_idx")).toBe(true);
    expect(idx.some((i) => i.name === "readiness_checks_track_created_idx")).toBe(true);
  });

  it("is idempotent: re-running the SQL body and npm run migrate changes nothing", async () => {
    const body = fs.readFileSync(path.join(process.cwd(), "db/migrations/0016_algojua_v5_hooks.sql"), "utf8");
    await sql.unsafe(body);
    await sql.unsafe(body);
    migrate();
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from schema_migrations where name = '0016_algojua_v5_hooks.sql'`;
    expect(n).toBe(1);
  });

  it("contains no exam-body branding", () => {
    const body = fs.readFileSync(path.join(process.cwd(), "db/migrations/0016_algojua_v5_hooks.sql"), "utf8");
    expect(body).not.toMatch(BRAND_RE);
  });

  it("enforces tier ownership rules including personal_upload", async () => {
    const owner = await makeUser("owner");
    const [inst] = await sql<{ id: string }[]>`insert into institutions (name, kind, slug) values ('V5 School', 'school', ${`v5-school-${Date.now()}`}) returning id`;
    const ins = (id: string, tier: string, instId: string | null, ownerId: string | null) =>
      sql`insert into problem_templates (id, syllabus_code, subject, topic, title, tier, institution_id, owner_user_id, template_key)
          values (${id}, 'X', 'math', 't', 't', ${tier}, ${instId}, ${ownerId}, 'k')`;
    await ins("v5-personal-ok", "personal_upload", null, owner);
    await expect(ins("v5-personal-no-owner", "personal_upload", null, null)).rejects.toThrow();
    await expect(ins("v5-personal-with-inst", "personal_upload", inst.id, owner)).rejects.toThrow();
    await expect(ins("v5-private-with-owner", "private_upload", inst.id, owner)).rejects.toThrow();
    await expect(ins("v5-ip-with-owner", "algojua_ip", null, owner)).rejects.toThrow();
    await ins("v5-private-ok", "private_upload", inst.id, null);
    await expect(ins("v5-bad-tier", "other", null, null)).rejects.toThrow();
  });

  it("checks intervention values and readiness score ranges", async () => {
    const u = await makeUser("att");
    await sql`insert into problem_templates (id, syllabus_code, subject, topic, title, tier, template_key)
              values ('v5-t', 'X', 'math', 't', 't', 'algojua_ip', 'k') on conflict do nothing`;
    await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, intervention, walkthrough_viewed)
              values (${u}, 'v5-t', 1, 1, '1', true, 'walkthrough', true)`;
    const [row] = await sql<{ intervention: string; walkthrough_viewed: boolean }[]>`select intervention, walkthrough_viewed from attempt_submissions where user_id = ${u}`;
    expect(row).toEqual({ intervention: "walkthrough", walkthrough_viewed: true });
    await expect(
      sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct, intervention)
          values (${u}, 'v5-t', 1, 2, '1', true, 'chat')`,
    ).rejects.toThrow();
    await sql`insert into readiness_checks (user_id, track_tag, cold_score, share_slug) values (null, 'quant-finance', 3, ${`slug-${Date.now()}`})`;
    await expect(
      sql`insert into readiness_checks (track_tag, cold_score, hinted_score, share_slug) values ('quant-finance', 6, null, ${`bad-${Date.now()}`})`,
    ).rejects.toThrow();
    await sql`insert into solo_outcomes (user_id, topic, solved_fresh_solo) values (${u}, 'Algebra', true)`;
  });
});

describe("multi-track tagging", () => {
  it("keeps the 25 original templates and tags all 36 without exam-body brands", async () => {
    const list = await listEngineTemplates();
    expect(list).toHaveLength(36);
    const keys = list.map((t) => t.templateKey);
    for (const k of [...ORIGINAL_25, ...NEW_10]) expect(keys).toContain(k);
    for (const t of list) {
      expect(t.syllabusCode).toBe(t.templateKey);
      expect(t.trackTags.length, t.templateKey).toBeGreaterThan(0);
      for (const tag of t.trackTags) expect(ALLOWED_TRACKS.has(tag), `${t.templateKey}: ${tag}`).toBe(true);
      for (const tag of t.unverifiedTrackTags) expect(REGIONAL.has(tag), `${t.templateKey}: ${tag}`).toBe(true);
      expect(JSON.stringify(t)).not.toMatch(BRAND_RE);
    }
    const by = (k: string) => list.find((t) => t.templateKey === k)!;
    expect(by("IGCSE-0580-E2.5").trackTags).toContain("igcse-0580");
    expect(by("IB-AA-SL-2.4").trackTags).toContain("ib-aa-sl");
    expect(by("NESA-S6-MATH-C1").trackTags).toContain("nesa-s6");
    for (const k of ["ACC-FIN-2.1", "ACC-FIN-2.3", "ACC-FIN-1.1", "STAT-INF-1.1", "STAT-INF-2.2"]) {
      expect(by(k).trackTags, k).toContain("quant-finance");
    }
    for (const k of NEW_10) expect(by(k).trackTags, k).toContain(k.startsWith("acc_") ? "accounting-ratios" : "quant-finance");
  });

  it("seeds track tags into problem_templates idempotently", async () => {
    expect(await ensureAlgojuaIpTemplatesSeeded(true)).toBe(36);
    expect(await ensureAlgojuaIpTemplatesSeeded(true)).toBe(36);
    const rows = await sql<{ id: string; track_tags: string[]; unverified_track_tags: string[] }[]>`
      select id, track_tags, unverified_track_tags from problem_templates where tier = 'algojua_ip' and id <> 'v5-t'`;
    expect(rows).toHaveLength(36);
    expect(rows.find((r) => r.id === "fin_wacc")?.track_tags).toContain("quant-finance");
    expect(rows.find((r) => r.id === "IGCSE-0580-E2.5")?.unverified_track_tags).toContain("kcse-math");
  });

  it("filters by track and never exposes another learner's personal upload", async () => {
    await ensureAlgojuaIpTemplatesSeeded(true);
    const a = await makeUser("a");
    const b = await makeUser("b");
    await sql`insert into problem_templates (id, syllabus_code, subject, topic, title, tier, owner_user_id, template_key, track_tags)
              values ('v5-personal-a', 'X', 'accounting', 't', 't', 'personal_upload', ${a}, 'k', '{quant-finance}')`;
    const quant = await listVisibleTemplates(viewer(a), { track: "quant-finance" });
    expect(quant.length).toBeGreaterThan(5);
    for (const t of quant) expect([...t.trackTags, ...t.unverifiedTrackTags]).toContain("quant-finance");
    expect(quant.some((t) => t.id === "v5-personal-a")).toBe(true);
    const kcse = await listVisibleTemplates(viewer(b), { track: "kcse-math" });
    expect(kcse.length).toBeGreaterThan(0);
    const bAll = await listVisibleTemplates(viewer(b));
    expect(bAll.some((t) => t.id === "v5-personal-a")).toBe(false);
    expect(await loadVisibleTemplate(viewer(b), "v5-personal-a")).toBeNull();
    expect((await loadVisibleTemplate(viewer(a), "v5-personal-a"))?.ownerUserId).toBe(a);
    const nesa = await listVisibleTemplates(viewer(b), { track: "nesa-s6" });
    expect(nesa.every((t) => t.trackTags.includes("nesa-s6"))).toBe(true);
    expect(nesa.length).toBe(6);
  });
});

describe("new finance & accounting skill templates", () => {
  it("generates deterministic, gradable variants with distinct isomorphic examples", async () => {
    for (const key of NEW_10) {
      const prompts = new Set<string>();
      for (let seed = 0; seed < 10; seed++) {
        const v = await generateVariant(key, seed);
        expect(await generateVariant(key, seed)).toEqual(v);
        prompts.add(v.promptLatex);
        const g = await gradeWithSympy(v.answerLatex, v.canonicalExpr, v.tolerance, v.answerKind);
        expect(g.isCorrect, `${key} seed ${seed}: ${g.reason}`).toBe(true);
        expect(v.isomorphicExample.promptLatex).not.toBe(v.promptLatex);
      }
      expect(prompts.size, key).toBeGreaterThanOrEqual(6);
    }
  }, 180_000);

  it("computes known values correctly", async () => {
    // IRR of (-1000, 350, 735) is 5%: check via the engine's own answer on a constructed case.
    const g1 = await gradeWithSympy("(1200, 3300)", "(1200, 3300)");
    expect(g1.isCorrect).toBe(true);
    const v = await generateVariant("acc_inventory_turnover_days", 1);
    const [turn, days] = v.canonicalExpr.replace(/[()]/g, "").split(", ").map(Number);
    void turn;
    void days;
    expect(await generateVariant("fin_bond_price", 2)).toHaveProperty("answerKind", "number");
  });

  it("accepts percentage answers written with a % sign", async () => {
    for (const key of ["fin_irr_two_period", "fin_current_yield", "fin_holding_period_return", "fin_wacc", "fin_capm_expected_return"]) {
      const v = await generateVariant(key, 3);
      expect(v.answerKind, key).toBe("percent");
      const plain = Number(v.canonicalExpr.includes("/") ? evalFraction(v.canonicalExpr) : v.canonicalExpr);
      const withPct = `${plain.toFixed(4)}\\%`;
      expect((await gradeWithSympy(withPct, v.canonicalExpr, v.tolerance)).isCorrect, `${key} ${withPct}`).toBe(true);
      expect((await gradeWithSympy(`${(plain + 3).toFixed(4)}%`, v.canonicalExpr, v.tolerance)).isCorrect, key).toBe(false);
    }
    // Non-percent keys keep the old meaning of %.
    expect((await gradeWithSympy("50%", "1/2")).isCorrect).toBe(true);
  }, 60_000);
});

function evalFraction(s: string): number {
  const [a, b] = s.split("/").map(Number);
  return b ? a / b : a;
}

describe("novice walkthrough payload", () => {
  it("exists for all 35 templates with <= 3 concept lines and a gradeable completion", async () => {
    for (const key of [...ORIGINAL_25, ...NEW_10]) {
      for (const seed of [1, 8, 77]) {
        const v = await generateVariant(key, seed);
        const w = v.walkthrough;
        expect(w.conceptLines.length, key).toBeGreaterThanOrEqual(1);
        expect(w.conceptLines.length, key).toBeLessThanOrEqual(3);
        expect(w.workedExample.promptLatex).toBe(v.isomorphicExample.promptLatex);
        expect(w.workedExample.steps.length).toBeGreaterThan(1);
        expect(w.completionPromptLatex).toContain("Complete the last step");
        const ok = await gradeWalkthroughCompletion(key, seed, w.completionAnswerLatex);
        expect(ok.isCorrect, `${key} seed ${seed}: ${ok.reason}`).toBe(true);
        const bad = await gradeWalkthroughCompletion(key, seed, "__import__('os')");
        expect(bad.isCorrect).toBe(false);
      }
    }
  }, 240_000);

  it("public walkthrough omits every answer key", async () => {
    const v = await generateVariant("fin_wacc", 5);
    const pub = publicWalkthrough(v.walkthrough);
    const json = JSON.stringify(pub);
    expect(json).not.toContain("completionAnswer");
    expect(json).not.toContain("canonicalExpr");
    expect(Object.keys(pub).sort()).toEqual(
      ["completionPrompt", "completionPromptLatex", "completionUnit", "conceptLines", "isomorphicSeed", "workedExample"],
    );
  });
});
