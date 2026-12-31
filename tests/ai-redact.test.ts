import { describe, expect, it } from "vitest";
import { hasRwandanIdStructure, passesLuhn, redactPersonal } from "@/lib/ai/redact";

const r = redactPersonal;

describe("redactPersonal: what it cuts", () => {
  it("replaces email addresses", () => {
    expect(r("Mail me at jean.bosco+notes@gmail.com please")).toBe("Mail me at [email] please");
    expect(r("lecturer: A.Uwase@ur.ac.rw.")).toBe("lecturer: [email].");
    expect(r("two: a@b.co, c_d@mail.school.rw")).toBe("two: [email], [email]");
  });

  it("replaces Rwandan mobile numbers in their usual forms", () => {
    for (const phone of ["+250788123456", "+250 788 123 456", "+250-788-123-456", "250788123456", "250 788 123 456", "0788123456", "0788 123 456", "078 812 3456", "0722-123-456", "00250788123456", "(0788) 123 456"]) {
      expect(r(`Call ${phone} today`), phone).toBe("Call [phone] today");
    }
  });

  it("replaces international numbers with 9 or more digits", () => {
    expect(r("UK office +44 20 7946 0958.")).toBe("UK office [phone].");
    expect(r("US: +1 (555) 123-4567")).toBe("US: [phone]");
    expect(r("Kenya +254712345678")).toBe("Kenya [phone]");
    expect(r("US (555) 123-4567")).toBe("US [phone]");
    expect(r("0044 20 7946 0958")).toBe("[phone]");
  });

  it("replaces Rwandan national ID numbers, with or without spaces", () => {
    expect(r("ID 1199080012345012")).toBe("ID [national ID]");
    expect(r("ID: 1 1990 8 0012345 0 12")).toBe("ID: [national ID]");
    expect(r("my id is 1200570123456789 ok")).toBe("my id is [national ID] ok");
    // Written in fours, the number looks like a table row, so it needs a word such as "ID" before it.
    expect(r("National ID: 1199 0800 1234 5012")).toBe("National ID: [national ID]");
    expect(r("Indangamuntu 1199 0800 1234 5012")).toBe("Indangamuntu [national ID]");
    expect(r("irangamuntu: 2199080012345012")).toBe("irangamuntu: [national ID]");
    expect(r("NID 3200780012345012")).toBe("NID [national ID]");
    expect(r("No. ID 1199 0800 1234 5012")).toBe("No. ID [national ID]");
    expect(r("ID no 1200 1500 1800 2000")).toBe("ID no [national ID]");
  });

  it("tags an unbroken ID with the full Rwandan structure even with no word before it", () => {
    expect(hasRwandanIdStructure("1199080012345012")).toBe(true); // 1, born 1990, male
    expect(hasRwandanIdStructure("1200570123456789")).toBe(true); // 1, born 2005, female
    expect(hasRwandanIdStructure("1199050012345012")).toBe(false); // gender digit 5
    expect(hasRwandanIdStructure("1125899906842624")).toBe(false); // year 1258
    expect(hasRwandanIdStructure("1203080012345012")).toBe(false); // year 2030
    expect(r("Send 1199080012345012 to the office")).toBe("Send [national ID] to the office");
    expect(r("1 1990 8 0012345 0 12")).toBe("[national ID]");
  });

  it("replaces card numbers that pass the Luhn check", () => {
    expect(passesLuhn("4111111111111111")).toBe(true);
    expect(passesLuhn("4111111111111112")).toBe(false);
    expect(r("card 4111 1111 1111 1111 exp")).toBe("card [card] exp");
    expect(r("card 4111-1111-1111-1111")).toBe("card [card]");
    expect(r("Mastercard 5500005555555559")).toBe("Mastercard [card]");
    expect(r("amex 3782 822463 10005")).toBe("amex [card]");
    expect(r("Visa: 4111111111111111")).toBe("Visa: [card]");
    expect(r("carte 4111 1111 1111 1111")).toBe("carte [card]");
    expect(r("ikarita 4111 1111 1111 1111")).toBe("ikarita [card]");
    expect(r("card no. 4500 3200 1250 982")).toBe("card no. [card]");
  });

  it("replaces phone numbers in brackets, dots, hyphens and glued to words", () => {
    expect(r("Call (+250) 788 123 456 now")).toBe("Call [phone] now");
    expect(r("UK (+44) 20 7946 0958")).toBe("UK [phone]");
    expect(r("Call (+250) 788 123 456 2026")).toBe("Call [phone] 2026");
    expect(r("Call 0788.123.456 now")).toBe("Call [phone] now");
    expect(r("Call 078.812.3456 now")).toBe("Call [phone] now");
    expect(r("Or +250.788.123.456.")).toBe("Or [phone].");
    expect(r("Call 0788-123-456 now")).toBe("Call [phone] now");
    expect(r("mumpigire na+250788123456 ejo")).toBe("mumpigire na[phone] ejo");
    expect(r("contact:+250788123456;")).toBe("contact:[phone];");
  });

  it("replaces a mobile without its 0 only after a phone word", () => {
    for (const word of ["Tel", "tel.", "Phone:", "call me on", "WhatsApp", "telefone", "Mob:"]) {
      expect(r(`${word} 788 123 456`), word).toBe(`${word} [phone]`);
    }
    expect(r("WhatsApp: 788123456")).toBe("WhatsApp: [phone]");
    expect(r("The answer is 788 123 456")).toBe("The answer is 788 123 456");
  });

  it("is safe to run twice and leaves no trace of the detail", () => {
    const once = r("Ask 0788123456 or uwase@gmail.com");
    expect(r(once)).toBe(once);
    expect(once).not.toMatch(/0788|uwase/);
  });
});

describe("redactPersonal: what it leaves alone in course material", () => {
  const unchanged = [
    "6CO2 + 6H2O → C6H12O6 + 6O2",
    "A = P(1 + r)^t",
    "A = 100000(1 + 0.05)^3 = 115,763",
    "In 2026 the fee rose by +5%.",
    "The fee is 100,000 RWF, or 1 000 000 RWF for ten students.",
    "See ISBN 978-0-306-40615-7 and ISBN-10: 0-306-40615-2.",
    "Read 9780306406157 for chapter 3.",
    "Pages 112-118, page 45, p. 1203.",
    "pi = 3.14159265358979323846",
    "e = 2.7182818284590452",
    "x^2 - 4x + 4 = 0, so x = 2",
    "Write 1011011010 in decimal.",
    "Years: 2019 2020 2021 2022",
    "From 1994-2024 the population grew.",
    "Avogadro: 6.02214076 × 10^23",
    "Big number 123456789 is divisible by 9.",
    "Sort 12 34 56 78 90 11 22.",
    "Digits 0 7 8 8 1 2 3 4 5 6",
    "GDP was 13,312,000,000 USD.",
    "Version 1.2.3, port 8080, code E-404.",
    "Ratio 3:2 and 10/20/30",
    "Fourier: f(x) = a0 + Σ (an cos(nx) + bn sin(nx))",
    "Matrix [[1, 2], [3, 4]]",
    "Account sizes: -1234567890123 is negative.",
    "Total 4111111111111111.50 is not a card here.",
    // Table rows, big powers and timestamps that look like ID or card numbers but have no "ID" or "card" before them.
    "Sales: 1200 1500 1800 2000",
    "Row 1199 1205 1950 2001",
    "2200 1500 1800 2000",
    "3190 1500 1800 2000",
    "2^50 = 1125899906842624",
    "Timestamp 1735689600000000 µs",
    "1767225600123456 microseconds since 1970",
    "2199080012345012 is a 16-digit number.",
    "Costs 4500 3200 1250 980 per term",
    "Costs 4500 3200 1250 982 per term",
    "Costs 4500 3200 1250 990 per term",
    "5500005555555559",
    "Version 10.0.19041.1234 and IP 192.168.100.200",
    "Dates 07.12.2026 and 31.12.2026",
    "Score 788 123 456 points",
    "x+2507881234567",
    "a+1234567890 = b",
    "(+5) 1 2",
    "",
  ];
  for (const text of unchanged) {
    it(JSON.stringify(text), () => expect(r(text)).toBe(text));
  }

  it("keeps the rest of a sentence when it cuts a detail", () => {
    expect(r("Email jb@ur.ac.rw about 6CO2 + 6H2O by 2026, call +250 788 123 456.")).toBe("Email [email] about 6CO2 + 6H2O by 2026, call [phone].");
  });
});
