import { describe, expect, it } from "vitest";
import { keepThousandsInLatex, keepThousandsTogether } from "@/lib/math-text";

describe("keepThousandsTogether", () => {
  it("keeps thousands whole inside formulas", () => {
    expect(keepThousandsTogether("$A = 100,000 \\times 1.05$")).toBe("$A = 100{,}000 \\times 1.05$");
    expect(keepThousandsTogether("$$\n1,250,000\n$$")).toBe("$$\n1{,}250{,}000\n$$");
  });
  it("leaves plain text, lists and code alone", () => {
    expect(keepThousandsTogether("It costs 100,000 RWF.")).toBe("It costs 100,000 RWF.");
    expect(keepThousandsTogether("$f(1,2)$ and $x_{1,2}$")).toBe("$f(1,2)$ and $x_{1,2}$");
    expect(keepThousandsTogether("`$1,000$`")).toBe("`$1,000$`");
    expect(keepThousandsTogether("Pay \\$1,000 and \\$2,000 today")).toBe("Pay \\$1,000 and \\$2,000 today");
  });
  it("does the same for bare LaTeX", () => {
    expect(keepThousandsInLatex("P = 100,000")).toBe("P = 100{,}000");
    expect(keepThousandsInLatex("(3,14)")).toBe("(3,14)");
  });
});
