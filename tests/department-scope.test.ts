import { describe, expect, it } from "vitest";
import {
  DEPARTMENT_MAX, departmentKey, headLabel, normaliseDepartment, reachCovers, sameDepartment, SCOPABLE_ROLE,
} from "@/lib/department-scope";
import { ROLE_LABELS } from "@/lib/identity/permissions";

const INST = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

describe("department names", () => {
  it("trims, folds spaces and treats empty as no department", () => {
    expect(normaliseDepartment("  Health   Sciences ")).toBe("Health Sciences");
    expect(normaliseDepartment("")).toBeNull();
    expect(normaliseDepartment("   ")).toBeNull();
    expect(normaliseDepartment(null)).toBeNull();
    expect(normaliseDepartment(undefined)).toBeNull();
  });

  it("caps the length", () => {
    expect(normaliseDepartment("x".repeat(200))!.length).toBe(DEPARTMENT_MAX);
  });

  it("compares ignoring case and extra spaces, and never matches two empty departments", () => {
    expect(departmentKey(" Health  SCIENCES")).toBe("health sciences");
    expect(sameDepartment("Health Sciences", "health  sciences ")).toBe(true);
    expect(sameDepartment("Sciences", "Health Sciences")).toBe(false);
    expect(sameDepartment(null, null)).toBe(false);
    expect(sameDepartment("", " ")).toBe(false);
  });
});

describe("what a head of department's wide rights reach", () => {
  const sciences = { institutionId: INST, department: "Sciences" };
  const whole = { institutionId: INST, department: null };

  it("a head with a department reaches only that department's courses", () => {
    expect(reachCovers(sciences, { institutionId: INST, department: "sciences" })).toBe(true);
    expect(reachCovers(sciences, { institutionId: INST, department: "Business" })).toBe(false);
    expect(reachCovers(sciences, { institutionId: INST, department: null })).toBe(false);
    expect(reachCovers(sciences, { institutionId: INST, department: "" })).toBe(false);
  });

  it("no department means the whole institution", () => {
    expect(reachCovers(whole, { institutionId: INST, department: "Business" })).toBe(true);
    expect(reachCovers(whole, { institutionId: INST, department: null })).toBe(true);
  });

  it("never reaches another institution's courses or a personal library", () => {
    expect(reachCovers(whole, { institutionId: OTHER, department: null })).toBe(false);
    expect(reachCovers(sciences, { institutionId: OTHER, department: "Sciences" })).toBe(false);
    expect(reachCovers(whole, { institutionId: null, department: null })).toBe(false);
  });
});

describe("labels", () => {
  it("the coordinator role is shown as Head of department, keeping its key", () => {
    expect(SCOPABLE_ROLE).toBe("coordinator");
    expect(ROLE_LABELS.coordinator).toBe("Head of department");
  });

  it("adds the department to the role label", () => {
    expect(headLabel("Head of department", "Sciences")).toBe("Head of department (Sciences)");
    expect(headLabel("Head of department", null)).toBe("Head of department");
  });
});
