import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth";
import {
  ensureAlgojuaIpTemplatesSeeded,
  extractOriginalEquation,
  generateVariant,
  listEngineTemplates,
  localizeStepError,
  validateTemplateMetadata,
} from "@/lib/v4/sympy";
import {
  getV51Flags,
  isDailyColdEnabled,
  isMixedSetEnabled,
  isPrereqTuneupEnabled,
  isStepLocalizationEnabled,
  readV51Flag,
} from "@/lib/v4/flags";

const ADMIN_URL = "postgres://elimora:elimora@localhost/postgres";
const TEST_DB = `elimora_v51_localization_test_${process.pid}`;
process.env.DATABASE_URL = `postgres://elimora:elimora@localhost/${TEST_DB}`;

const authState = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth", async (orig) => {
  const actual = await orig<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => {
      if (!authState.user) throw new Error("no user");
      return authState.user;
    },
    currentUser: async () => (authState.user as never) ?? null,
  };
});

const modelCalls = vi.hoisted(() => ({ prompts: [] as string[] }));
vi.mock("@/lib/v4/model-router", async (orig) => {
  const actual = await orig<typeof import("@/lib/v4/model-router")>();
  return {
    ...actual,
    callModelSlot: async (input: { slot: string; userPrompt: string }) => {
      modelCalls.prompts.push(input.userPrompt);
      return {
        text: "Look at that transition: what did you do to both sides, and does it keep them balanced?",
        slot: input.slot,
        model: "mock",
        requestedModel: "mock",
        source: "default",
        latencyMs: 1,
        promptTokens: 1,
        completionTokens: 1,
        slotVersionRecord: {},
      };
    },
  };
});

type Sql = ReturnType<(typeof import("postgres"))["default"]>;
let sql: Sql;
let attempts: typeof import("@/app/api/v4/attempts/route");
let hint: typeof import("@/app/api/v4/coaching/hint/route");

function migrate() {
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env: { ...process.env }, stdio: "pipe" });
}

function viewer(id: string): Viewer {
  return { id, memberships: [] } as unknown as Viewer;
}

async function makeUser(tag: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`insert into users (email, name) values (${`v51-${tag}-${Date.now()}-${Math.random()}@example.invalid`}, ${tag}) returning id`;
  return u.id;
}

function post(url: string, body: unknown): Request {
  return new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

const LINEAR = "IGCSE-0580-E2.5";

async function tableNames(): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  return rows.map((r) => r.name);
}

beforeAll(async () => {
  const postgres = (await import("postgres")).default;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEST_DB}`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();
  migrate();
  sql = postgres(process.env.DATABASE_URL!, { max: 4, onnotice: () => {} });
  attempts = await import("@/app/api/v4/attempts/route");
  hint = await import("@/app/api/v4/coaching/hint/route");
}, 180_000);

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

describe("migration 0017_algojua_v51_frontier", () => {
  it("adds the 6 metadata/flow columns, the cluster index and the flow check, with zero new tables", async () => {
    const body = fs.readFileSync(path.join(process.cwd(), "db/migrations/0017_algojua_v51_frontier.sql"), "utf8");
    expect(body).not.toMatch(/create\s+table/i);
    expect(body).not.toMatch(/certificate|badge|streak|leaderboard|\bxp\b|cfa|acca|\bcpa\b/i);

    const cols = await sql<{ tbl: string; col: string; typ: string; nullable: string; def: string | null }[]>`
      select table_name as tbl, column_name as col, data_type as typ, is_nullable as nullable, column_default as def
      from information_schema.columns
      where (table_name = 'problem_templates' and column_name in
              ('method_family', 'accepted_method_families', 'confusable_cluster', 'confusable_families', 'prerequisite_ids'))
         or (table_name = 'attempt_submissions' and column_name = 'flow')`;
    expect(cols).toHaveLength(6);
    const col = (name: string) => cols.find((c) => c.col === name)!;
    expect(col("method_family").typ).toBe("text");
    expect(col("confusable_cluster").typ).toBe("text");
    for (const c of ["accepted_method_families", "confusable_families", "prerequisite_ids"]) {
      expect(col(c).typ, c).toBe("ARRAY");
      expect(col(c).nullable, c).toBe("NO");
    }
    expect(col("flow").nullable).toBe("NO");
    expect(col("flow").def).toContain("practice");

    const idx = await sql<{ indexname: string }[]>`select indexname from pg_indexes where tablename = 'problem_templates'`;
    expect(idx.some((i) => i.indexname === "problem_templates_cluster_idx")).toBe(true);
    const [ck] = await sql<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'attempt_submissions_flow_check'`;
    for (const f of ["practice", "mixed_gate", "micro_repair", "daily_cold"]) expect(ck.def).toContain(f);
  });

  it("is idempotent and creates no tables", async () => {
    const before = await tableNames();
    const body = fs.readFileSync(path.join(process.cwd(), "db/migrations/0017_algojua_v51_frontier.sql"), "utf8");
    await sql.unsafe(body);
    await sql.unsafe(body);
    migrate();
    migrate();
    expect(await tableNames()).toEqual(before);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from schema_migrations where name = '0017_algojua_v51_frontier.sql'`;
    expect(n).toBe(1);
  });

  it("rejects an unknown flow value", async () => {
    const [ck] = await sql<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'attempt_submissions_flow_check'`;
    expect(ck.def).not.toContain("exam");
  });
});

describe("v5.1 template metadata", () => {
  it("validate_template_metadata passes on all 36 templates with the 4 clusters populated", async () => {
    const templates = await listEngineTemplates();
    expect(templates).toHaveLength(36);
    const v = validateTemplateMetadata(templates);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    const keys = new Set(templates.map((t) => t.templateKey));
    for (const t of templates) {
      const prereqs = t.prerequisiteIds ?? [];
      expect(prereqs.length, t.templateKey).toBeLessThanOrEqual(2);
      expect(prereqs, t.templateKey).not.toContain(t.templateKey);
      for (const p of prereqs) expect(keys.has(p), `${t.templateKey} -> ${p}`).toBe(true);
    }
    for (const c of ["tvm_discounting", "ratios_returns", "equation_types", "cost_of_capital"]) {
      expect(v.clusters[c].templates.length, c).toBeGreaterThanOrEqual(2);
    }
    for (const c of ["tvm_discounting", "ratios_returns", "equation_types", "cost_of_capital"]) {
      expect(v.clusters[c].methodFamilies.length, c).toBeGreaterThanOrEqual(3);
    }
    expect(v.clusters.tvm_discounting.templates.sort()).toEqual(
      ["ACC-FIN-2.1", "ACC-FIN-2.3", "fin_bond_price", "fin_irr_two_period", "fin_pv_fv_annuity"].sort(),
    );
    expect(v.clusters.cost_of_capital.templates.sort()).toEqual(["fin_capm_expected_return", "fin_ddm_cost_of_equity", "fin_wacc"]);
    const wacc = templates.find((t) => t.templateKey === "fin_wacc")!;
    expect(wacc.prerequisiteIds).toEqual(["fin_capm_expected_return", "fin_ddm_cost_of_equity"]);
    expect(wacc.confusableFamilies?.sort()).toEqual(["capm", "dividend_growth"]);
  });

  it("python validate_template_metadata agrees", () => {
    const python = process.env.SYMPY_PYTHON_BIN || path.join(process.cwd(), ".venv-sympy", "bin", "python");
    const out = execFileSync(python, ["python/sympy_engine.py"], {
      input: JSON.stringify({ action: "validate_metadata" }),
      encoding: "utf8",
    });
    const res = JSON.parse(out);
    expect(res.ok).toBe(true);
    expect(res.validation.ok).toBe(true);
    expect(res.validation.templateCount).toBe(36);
  });

  it("seeds metadata into problem_templates", async () => {
    expect(await ensureAlgojuaIpTemplatesSeeded(true)).toBe(36);
    const rows = await sql<{ id: string; methodFamily: string | null; accepted: string[]; cluster: string | null; confusable: string[]; prereqs: string[] }[]>`
      select id, method_family as "methodFamily", accepted_method_families as accepted, confusable_cluster as cluster,
             confusable_families as confusable, prerequisite_ids as prereqs
      from problem_templates where tier = 'algojua_ip'`;
    expect(rows).toHaveLength(36);
    const npv = rows.find((r) => r.id === "ACC-FIN-2.3")!;
    expect(npv.methodFamily).toBe("npv");
    expect(npv.cluster).toBe("tvm_discounting");
    expect(npv.prereqs).toEqual(["ACC-FIN-2.1"]);
    expect(npv.accepted).toContain("npv");
    expect(npv.confusable).toContain("irr");
    const clustered = rows.filter((r) => r.cluster);
    expect(clustered).toHaveLength(16);
    // Re-seeding is idempotent.
    await ensureAlgojuaIpTemplatesSeeded(true);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from problem_templates where tier = 'algojua_ip' and confusable_cluster is not null`;
    expect(n).toBe(16);
  });
});

describe("localize_first_error", () => {
  it("localizes a linear sign error at the first student step", async () => {
    const r = await localizeStepError({ originalEq: "2x + 5 = 17", studentSteps: ["2x = 22", "x = 11"] });
    expect(r.status).toBe("error_localized");
    expect(r.first_error_index).toBe(0);
    expect(r.previous_step).toBe("2x + 5 = 17");
    expect(r.broken_step).toBe("2x = 22");
    expect(r.all_steps_equivalent).toBe(false);
    expect(r.error_category).toBe("operation_not_equivalent");
    expect(r.reason).not.toContain("6");
    expect(r.reason).not.toContain("11");
  });

  it("localizes a later break after a valid first step", async () => {
    const r = await localizeStepError({ originalEq: "3(x - 2) = 12", studentSteps: ["3x - 6 = 12", "3x = 6"] });
    expect(r.status).toBe("error_localized");
    expect(r.first_error_index).toBe(1);
    expect(r.previous_step).toBe("3x - 6 = 12");
    expect(r.broken_step).toBe("3x = 6");
  });

  it("localizes an expression simplification error", async () => {
    const r = await localizeStepError({ originalEq: "(x + 3)^2", studentSteps: ["x^2 + 9"] });
    expect(r.status).toBe("error_localized");
    expect(r.first_error_index).toBe(0);
    expect(r.error_category).toBe("arithmetic_error");
  });

  it("accepts fully equivalent steps, including LaTeX and implicit multiplication", async () => {
    const r = await localizeStepError({ originalEq: "2x + 5 = 17", studentSteps: ["2x = 12", "x = 6"] });
    expect(r.status).toBe("all_equivalent");
    expect(r.first_error_index).toBeNull();
    expect(r.all_steps_equivalent).toBe(true);
    const lx = await localizeStepError({
      originalEq: "$2x + 5 = 17$",
      studentSteps: ["\\dfrac{2x}{2} = \\dfrac{12}{2}", "x=6"],
    });
    expect(lx.status).toBe("all_equivalent");
    const expanded = await localizeStepError({ originalEq: "(x + 3)^2", studentSteps: ["x^2 + 6x + 9"] });
    expect(expanded.status).toBe("all_equivalent");
  });

  it("returns parse_error for a malformed step without crashing", async () => {
    const r = await localizeStepError({ originalEq: "2x + 5 = 17", studentSteps: ["2x = 12", "\\frac{"] });
    expect(r.status).toBe("parse_error");
    expect(r.first_error_index).toBe(1);
    expect(r.previous_step).toBe("2x = 12");
    expect(r.error_category).toBe("parse_error");
    expect(r.reason).toMatch(/Could not parse step mathematically/i);
    const bad = await localizeStepError({ originalEq: "2x + 5 = 17", studentSteps: ["??? ==="] });
    expect(["parse_error", "error_localized"]).toContain(bad.status);
  });

  it("extracts the starting equation from a template prompt", async () => {
    const v = await generateVariant(LINEAR, 3);
    const eq = extractOriginalEquation(v.promptLatex, v.prompt);
    expect(eq).toContain("=");
  });
});

describe("v5.1 feature flags", () => {
  it("defaults to enabled and respects env overrides", () => {
    expect(readV51Flag("V51_STEP_LOCALIZATION", {})).toBe(true);
    expect(readV51Flag("V51_STEP_LOCALIZATION", { V51_STEP_LOCALIZATION: "1" })).toBe(true);
    expect(readV51Flag("V51_STEP_LOCALIZATION", { V51_STEP_LOCALIZATION: "true" })).toBe(true);
    expect(readV51Flag("V51_STEP_LOCALIZATION", { V51_STEP_LOCALIZATION: "0" })).toBe(false);
    expect(readV51Flag("V51_STEP_LOCALIZATION", { V51_STEP_LOCALIZATION: "FALSE" })).toBe(false);
    const saved = { ...process.env };
    try {
      process.env.V51_STEP_LOCALIZATION = "0";
      process.env.V51_PREREQ_TUNEUP = "false";
      process.env.V51_MIXED_SET = "1";
      delete process.env.V51_DAILY_COLD;
      expect(isStepLocalizationEnabled()).toBe(false);
      expect(isPrereqTuneupEnabled()).toBe(false);
      expect(isMixedSetEnabled()).toBe(true);
      expect(isDailyColdEnabled()).toBe(true);
      expect(getV51Flags()).toEqual({ stepLocalization: false, prereqTuneup: false, mixedSet: true, dailyCold: true });
    } finally {
      for (const k of ["V51_STEP_LOCALIZATION", "V51_PREREQ_TUNEUP", "V51_MIXED_SET", "V51_DAILY_COLD"]) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });
});

describe("hint route step localization", () => {
  async function wrongAttempt(userId: string, seed: number) {
    authState.user = viewer(userId);
    const v = await generateVariant(LINEAR, seed);
    const n = Number(v.canonicalExpr);
    const wrong = Number.isFinite(n) ? String(n + 999) : "987654321";
    const r = await json(await attempts.POST(post("/api/v4/attempts", { templateId: LINEAR, seed, submittedLatex: wrong }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.isCorrect).toBe(false);
  }

  it("returns errorLocalization and feeds the broken transition to MODEL_REASONING", async () => {
    const u = await makeUser("loc");
    await wrongAttempt(u, 21);
    modelCalls.prompts.length = 0;
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR,
      seed: 21,
      originalEq: "2x + 5 = 17",
      intermediateSteps: ["2x = 22", "x = 11"],
    }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.action).toBe("give_socratic_hint");
    expect(typeof r.body.hint).toBe("string");
    expect(r.body.errorLocalization.status).toBe("error_localized");
    expect(r.body.errorLocalization.first_error_index).toBe(0);
    expect(r.body.errorLocalization.broken_step).toBe("2x = 22");
    expect(r.body.errorLocalization.studentSteps).toEqual(["2x = 22", "x = 11"]);
    expect(modelCalls.prompts.some((p) => p.includes("2x = 22") && p.includes("first_error_index: 0"))).toBe(true);
  });

  it("reports all-equivalent steps and derives the original equation from the prompt", async () => {
    const u = await makeUser("ok");
    await wrongAttempt(u, 22);
    modelCalls.prompts.length = 0;
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR,
      seed: 22,
      intermediateSteps: ["x = 0"],
      originalEq: "x = 0",
    }), undefined as never));
    expect(r.status).toBe(200);
    expect(r.body.errorLocalization.status).toBe("all_equivalent");
    expect(modelCalls.prompts.some((p) => /intermediate steps are all algebraically valid/.test(p))).toBe(true);

    const v = await generateVariant(LINEAR, 22);
    const derived = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR,
      seed: 22,
      intermediateSteps: [extractOriginalEquation(v.promptLatex, v.prompt)],
    }), undefined as never));
    expect(derived.status).toBe(200);
    expect(derived.body.errorLocalization.status).toBe("all_equivalent");
    expect(derived.body.originalEq).toContain("=");
  });

  it("rejects more than 6 steps or lines over 300 chars, and ignores steps when the flag is off", async () => {
    const u = await makeUser("lim");
    await wrongAttempt(u, 23);
    const tooMany = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed: 23, intermediateSteps: ["x = 1", "x = 1", "x = 1", "x = 1", "x = 1", "x = 1", "x = 1"],
    }), undefined as never));
    expect(tooMany.status).toBe(400);
    const tooLong = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed: 23, intermediateSteps: ["x".repeat(301)],
    }), undefined as never));
    expect(tooLong.status).toBe(400);

    process.env.V51_STEP_LOCALIZATION = "0";
    try {
      const off = await json(await hint.POST(post("/api/v4/coaching/hint", {
        templateId: LINEAR, seed: 23, intermediateSteps: ["2x = 22"],
      }), undefined as never));
      // Flag off: the normal coaching flow applies (why-gate required before the hint).
      expect(off.body.errorLocalization).toBeUndefined();
      expect(off.body.action).toBe("require_why_gate");
    } finally {
      delete process.env.V51_STEP_LOCALIZATION;
    }
  });

  it("requires a submitted attempt before checking steps", async () => {
    const u = await makeUser("none");
    authState.user = viewer(u);
    const r = await json(await hint.POST(post("/api/v4/coaching/hint", {
      templateId: LINEAR, seed: 24, intermediateSteps: ["2x = 22"],
    }), undefined as never));
    expect(r.status).toBe(400);
  });
});
