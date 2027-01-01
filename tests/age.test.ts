// Age from a birth year alone: someone born 16 years back may still be 15, so they count as possibly under 16.
import { describe, expect, it } from "vitest";
import { mayBeUnderConsentAge } from "@/lib/age";
import { guardianConsentNeeded } from "@/lib/tenancy";

const jan1 = new Date("2027-01-01T08:00:00+02:00");
const dec31 = new Date("2027-12-31T20:00:00+02:00");

describe("mayBeUnderConsentAge", () => {
  it("counts a birth year 16 years back as possibly under 16 all year (their birthday may not have come)", () => {
    expect(mayBeUnderConsentAge(2011, jan1)).toBe(true);
    expect(mayBeUnderConsentAge(2011, dec31)).toBe(true);
    expect(mayBeUnderConsentAge(2012, jan1)).toBe(true);
  });
  it("counts 17 years back and more as 16 or over", () => {
    expect(mayBeUnderConsentAge(2010, jan1)).toBe(false);
    expect(mayBeUnderConsentAge(2003, jan1)).toBe(false);
  });
  it("is what guardian consent follows, whatever the kind of institution that has young students", () => {
    const y = new Date().getFullYear() - 16;
    for (const kind of ["school", "university", "organisation", "programme"]) expect(guardianConsentNeeded(kind, y)).toBe(true);
    expect(guardianConsentNeeded("school", y - 1)).toBe(false);
    expect(guardianConsentNeeded("school", null)).toBe(false);
  });
});
