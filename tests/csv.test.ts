import { describe, expect, it } from "vitest";
import { csvCell, csvNumber } from "@/lib/csv";

describe("csvCell", () => {
  it("lets real numbers through as they are, negative ones too", () => {
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell(-0.25)).toBe("-0.25");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(12)).toBe("12");
    expect(csvCell(BigInt(-7))).toBe("-7");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(Infinity)).toBe("");
  });
  it("guards text that starts like a formula, a minus sign included", () => {
    expect(csvCell("-3")).toBe("'-3");
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tx")).toBe("\"'\tx\"");
  });
  it("guards a formula hidden behind leading spaces or line breaks", () => {
    expect(csvCell("  =HYPERLINK(1)")).toBe("'  =HYPERLINK(1)");
    expect(csvCell(" -2+3")).toBe("' -2+3");
    expect(csvCell("\u00a0@cmd")).toBe("'\u00a0@cmd");
    expect(csvCell("\n=1+1")).toBe("\"'\n=1+1\"");
    expect(csvCell("plain text")).toBe("plain text");
    expect(csvCell("a = b")).toBe("a = b");
  });
  it("quotes semicolons and tabs, so French-locale Excel keeps the cell whole", () => {
    expect(csvCell("Kigali; Rwanda")).toBe('"Kigali; Rwanda"');
    expect(csvCell("a\tb")).toBe('"a\tb"');
  });
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell('a, "b"')).toBe('"a, ""b"""');
    expect(csvCell("one\ntwo")).toBe('"one\ntwo"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(new Date("2026-12-31T00:00:00Z"))).toBe("2026-12-31T00:00:00.000Z");
  });
});

describe("csvNumber", () => {
  it("turns a whole-number string from the database into a number", () => {
    expect(csvNumber("-3")).toBe(-3);
    expect(csvNumber("12")).toBe(12);
    expect(csvNumber("1.5")).toBe(1.5);
    expect(csvCell(csvNumber("-3"))).toBe("-3");
  });
  it("leaves other values alone", () => {
    expect(csvNumber("=1+1")).toBe("=1+1");
    expect(csvNumber("")).toBe("");
    expect(csvNumber(4)).toBe(4);
    expect(csvNumber(null)).toBe(null);
  });
});
