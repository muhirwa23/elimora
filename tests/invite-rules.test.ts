import { describe, expect, it } from "vitest";
import { cleanStatedYear, replaceDecision, youngestStatedYear } from "@/lib/tenancy";
import { canMoveDepartment } from "@/lib/department-scope";

describe("replacing an invitation that is still waiting", () => {
  it("replaces one of the same role the inviter may reach", () => {
    expect(replaceDecision({ role: "student", live: true }, "student", true)).toBe("replace");
  });
  it("refuses another role, whoever asks", () => {
    expect(replaceDecision({ role: "admin", live: true }, "student", true)).toBe("other_role");
    expect(replaceDecision({ role: "student", live: true }, "teacher", true)).toBe("other_role");
  });
  it("refuses one outside the inviter's reach", () => {
    expect(replaceDecision({ role: "student", live: true }, "student", false)).toBe("out_of_reach");
  });
  it("always replaces an expired one", () => {
    expect(replaceDecision({ role: "admin", live: false }, "student", false)).toBe("replace");
  });
});

describe("the stated birth year an invitation keeps", () => {
  it("keeps the youngest age of all the invitations to that address", () => {
    expect(youngestStatedYear(2012, 2001)).toBe(2012);
    expect(youngestStatedYear(null, 2012, undefined, 2003)).toBe(2012);
    expect(youngestStatedYear(undefined)).toBeNull();
    expect(youngestStatedYear()).toBeNull();
  });
  it("drops years the database can't keep", () => {
    expect(cleanStatedYear(1850)).toBeNull();
    expect(cleanStatedYear(2101)).toBeNull();
    expect(cleanStatedYear(2010.5)).toBeNull();
    expect(cleanStatedYear(Number.NaN)).toBeNull();
    expect(cleanStatedYear(2010)).toBe(2010);
    expect(youngestStatedYear(1850, 2005)).toBe(2005);
  });
});

describe("moving a course to another department", () => {
  it("is for owners and admins", () => {
    expect(canMoveDepartment("owner")).toBe(true);
    expect(canMoveDepartment("admin")).toBe(true);
    for (const r of ["coordinator", "course_admin", "teacher", "contributor", "student"]) expect(canMoveDepartment(r)).toBe(false);
  });
});
