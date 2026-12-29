import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureAlgojuaIpTemplatesSeeded,
  generateVariant,
  gradeWithSympy,
  listEngineTemplates,
} from "@/lib/v4/sympy";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v4_sympy_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;

const EXPECTED_KEYS = [
  "IGCSE-0580-E2.5", "IGCSE-0580-E2.7", "IGCSE-0580-E3.2", "IGCSE-0580-E5.3", "IGCSE-0580-E8.3",
  "IB-AA-SL-1.3", "IB-AA-SL-2.4", "IB-AA-SL-2.9", "IB-AA-SL-5.3", "IB-AA-SL-5.5",
  "NESA-S6-MATH-C1", "NESA-S6-MATH-C2", "NESA-S6-MATH-M1", "NESA-S6-PHY-K1", "NESA-S6-PHY-M2", "NESA-S6-PHY-E1",
  "ECON-MIC-1.2", "ECON-MIC-1.5", "ECON-MAC-2.1",
  "ACC-FIN-1.1", "ACC-FIN-2.1", "ACC-FIN-2.3",
  "STAT-INF-1.1", "STAT-INF-2.2",
  "CS-ALG-1.1",
  // v5 general finance & accounting math skills
  "fin_pv_fv_annuity", "fin_irr_two_period", "fin_bond_price", "fin_current_yield", "fin_macaulay_duration",
  "fin_holding_period_return", "acc_current_quick_ratios", "acc_inventory_turnover_days", "fin_wacc",
  "fin_capm_expected_return", "fin_ddm_cost_of_equity",
];

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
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

describe("parametric templates", () => {
  it("has all 36 syllabus templates across the six subjects", async () => {
    const list = await listEngineTemplates();
    expect(list).toHaveLength(36);
    expect(list.map((t) => t.templateKey).sort()).toEqual([...EXPECTED_KEYS].sort());
    const subjects = new Set(list.map((t) => t.subject));
    expect([...subjects].sort()).toEqual(["accounting", "cs", "economics", "math", "physics", "statistics"]);
    for (const t of list) {
      expect(t.syllabusCode).toBe(t.templateKey);
      expect(t.methodTags.length).toBeGreaterThan(0);
      expect(t.tier).toBe("algojua_ip");
    }
  });

  it("generates deterministic variants whose own answer grades correct", async () => {
    for (const key of EXPECTED_KEYS) {
      for (const seed of [0, 1, 7, 42, 123456]) {
        const a = await generateVariant(key, seed);
        const b = await generateVariant(key, seed);
        expect(b).toEqual(a);
        expect(a.seed).toBe(seed);
        expect(a.promptLatex.length).toBeGreaterThan(10);
        expect(a.canonicalExpr.length).toBeGreaterThan(0);
        expect(a.isomorphicExample.steps.length).toBeGreaterThan(1);
        const g = await gradeWithSympy(a.answerLatex, a.canonicalExpr, a.tolerance);
        expect(g.isCorrect, `${key} seed ${seed}: ${a.answerLatex} vs ${a.canonicalExpr} (${g.reason})`).toBe(true);
      }
    }
  }, 180_000);

  it("produces different numbers across seeds", async () => {
    for (const key of EXPECTED_KEYS) {
      const prompts = new Set<string>();
      for (let seed = 1; seed <= 10; seed++) prompts.add((await generateVariant(key, seed)).promptLatex);
      expect(prompts.size, key).toBeGreaterThanOrEqual(6);
    }
  }, 180_000);

  it("builds an isomorphic worked example with different numbers, deterministically", async () => {
    for (const key of EXPECTED_KEYS) {
      for (const seed of [1, 2, 3, 99]) {
        const v = await generateVariant(key, seed);
        expect(v.isomorphicSeed).not.toBe(seed);
        expect(v.isomorphicExample.promptLatex).not.toBe(v.promptLatex);
        const iso = await generateVariant(key, v.isomorphicSeed);
        expect(iso.promptLatex).toBe(v.isomorphicExample.promptLatex);
        expect(iso.answerLatex).toBe(v.isomorphicExample.finalAnswerLatex);
        const again = await generateVariant(key, seed);
        expect(again.isomorphicSeed).toBe(v.isomorphicSeed);
      }
    }
  }, 180_000);
});

describe("SymPy equivalence grading", () => {
  const yes: [string, string][] = [
    ["1/2", "1/2"],
    ["0.5", "1/2"],
    ["\\frac{1}{2}", "1/2"],
    ["\\dfrac{1}{2}", "0.5"],
    ["(x+1)^2", "x^2 + 2x + 1"],
    ["x^{2}+2x+1", "(x+1)^2"],
    ["2\\sqrt{2}", "\\sqrt{8}"],
    ["\\sqrt{8}", "2*sqrt(2)"],
    ["\\pi", "pi"],
    ["3.1416", "pi"],
    ["-3/4", "-0.75"],
    ["1.5 \\times 10^3", "1500"],
    ["3x - 7", "3*x-7"],
    ["605\\pi", "605*pi"],
    ["50%", "1/2"],
    ["x = 3", "3"],
    ["\\left(2,\\ 3\\right)", "(2, 3)"],
    ["2, 3", "(2, 3)"],
    ["(x+1)(x-1)", "x^2-1"],
  ];
  it.each(yes)("accepts %s == %s", async (submitted, canonical) => {
    const g = await gradeWithSympy(submitted, canonical);
    expect(g.isCorrect, `${submitted} vs ${canonical}: ${g.reason}`).toBe(true);
    expect(g.normalizedExpr).not.toBeNull();
  });

  const no: [string, string][] = [
    ["1/3", "1/2"],
    ["\\frac{2}{3}", "1/2"],
    ["x^2 + 2x + 2", "(x+1)^2"],
    ["2\\sqrt{2}", "\\sqrt{2}"],
    ["(2, 4)", "(2, 3)"],
    ["3", "(2, 3)"],
    ["0.501", "1/2"],
  ];
  it.each(no)("rejects %s != %s", async (submitted, canonical) => {
    const g = await gradeWithSympy(submitted, canonical);
    expect(g.isCorrect, `${submitted} vs ${canonical}`).toBe(false);
  });

  const malicious = [
    "__import__('os')",
    "__import__('os').system('id')",
    "().__class__.__bases__",
    "1; import os",
    "eval('1')",
    "open('/etc/passwd')",
    "9^9^9^9",
    "2**100000",
    "[x for x in range(3)]",
    "lambda: 1",
  ];
  it.each(malicious)("safely rejects %s", async (submitted) => {
    const g = await gradeWithSympy(submitted, "1/2");
    expect(g.isCorrect).toBe(false);
  });

  it("rejects an empty or over-long answer without crashing", async () => {
    expect((await gradeWithSympy("   ", "1")).isCorrect).toBe(false);
    expect((await gradeWithSympy("1+".repeat(400) + "1", "1")).isCorrect).toBe(false);
  });
});

describe("migration 0015", () => {
  it("creates the v4 tables with uuid user/institution keys", async () => {
    const tables = await sql<{ name: string }[]>`
      select table_name as name from information_schema.tables
      where table_schema = 'public' and table_name in
        ('problem_templates', 'attempt_submissions', 'mastery_records', 'spot_checks',
         'v4_term_usage', 'v4_proctored_quizzes', 'v4_quiz_scores')`;
    expect(tables.map((t) => t.name).sort()).toEqual([
      "attempt_submissions", "mastery_records", "problem_templates", "spot_checks",
      "v4_proctored_quizzes", "v4_quiz_scores", "v4_term_usage",
    ]);
    const cols = await sql<{ tbl: string; col: string; typ: string }[]>`
      select table_name as tbl, column_name as col, data_type as typ from information_schema.columns
      where (table_name = 'problem_templates' and column_name in ('id', 'institution_id'))
         or (table_name in ('attempt_submissions', 'mastery_records', 'spot_checks', 'v4_term_usage') and column_name = 'user_id')`;
    const type = (t: string, c: string) => cols.find((x) => x.tbl === t && x.col === c)?.typ;
    expect(type("problem_templates", "id")).toBe("text");
    expect(type("problem_templates", "institution_id")).toBe("uuid");
    for (const t of ["attempt_submissions", "mastery_records", "spot_checks", "v4_term_usage"]) {
      expect(type(t, "user_id"), t).toBe("uuid");
    }
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from schema_migrations where name = '0015_algojua_v4_mastery.sql'`;
    expect(n).toBe(1);
  });

  it("is idempotent when run again, and npm run migrate skips it", async () => {
    const body = fs.readFileSync(path.join(process.cwd(), "db/migrations/0015_algojua_v4_mastery.sql"), "utf8");
    await sql.unsafe(body);
    await sql.unsafe(body);
    migrate();
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from schema_migrations where name = '0015_algojua_v4_mastery.sql'`;
    expect(n).toBe(1);
  });

  it("enforces tenant isolation constraints and cascades user deletion", async () => {
    const [inst] = await sql<{ id: string }[]>`insert into institutions (name, kind, slug) values ('V4 School', 'school', 'v4-school') returning id`;
    await expect(
      sql`insert into problem_templates (id, syllabus_code, subject, topic, title, tier, template_key)
          values ('priv-no-tenant', 'X', 'math', 't', 't', 'private_upload', 'k')`,
    ).rejects.toThrow();
    await sql`insert into problem_templates (id, syllabus_code, subject, topic, title, tier, institution_id, template_key)
              values ('priv-a', 'X', 'math', 't', 't', 'private_upload', ${inst.id}, 'k')`;
    const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`v4-${Date.now()}@example.invalid`}, 'V4') returning id`;
    await sql`insert into mastery_records (user_id, syllabus_code) values (${u.id}, 'IGCSE-0580-E2.5')`;
    await sql`insert into attempt_submissions (user_id, template_id, seed, attempt_number, submitted_latex, is_correct)
              values (${u.id}, 'priv-a', 1, 1, '1/2', true)`;
    await sql`delete from users where id = ${u.id}`;
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from mastery_records where user_id = ${u.id}`;
    expect(n).toBe(0);
  });
});

describe("template seeding", () => {
  it("upserts the 35 Tier-A templates idempotently", async () => {
    expect(await ensureAlgojuaIpTemplatesSeeded(true)).toBe(36);
    expect(await ensureAlgojuaIpTemplatesSeeded(true)).toBe(36);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from problem_templates where tier = 'algojua_ip'`;
    expect(n).toBe(36);
  });
});
