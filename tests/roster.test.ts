import { describe, expect, it } from "vitest";
import {
  checkRoster, cleanEmail, countStatuses, decodeCsvBytes, detectDelimiter, headerField, isEmail, looksLikeWorkbook,
  matchCourse, parseBirthYear, parseCsv, parseRoster, templateCsv, toCsv, type CourseRef, type RosterContext, type RosterRow,
} from "@/lib/roster";

const NOW = new Date("2026-12-31T12:00:00Z");

describe("parseCsv", () => {
  it("reads plain rows and keeps each row's line number", () => {
    expect(parseCsv("a,b\nc,d\n")).toEqual([{ line: 1, cells: ["a", "b"] }, { line: 2, cells: ["c", "d"] }]);
  });
  it("handles quoted fields, commas and line breaks inside quotes, and doubled quotes", () => {
    const rows = parseCsv('name,note\n"Uwase, Amina","said ""hi""\nthen left"\nEric,ok\n');
    expect(rows[1]).toEqual({ line: 2, cells: ["Uwase, Amina", 'said "hi"\nthen left'] });
    expect(rows[2]).toEqual({ line: 4, cells: ["Eric", "ok"] });
  });
  it("strips a BOM, accepts CRLF and lone CR, and skips blank lines", () => {
    const rows = parseCsv("\ufeffa,b\r\n\r\n,\r\nc,d\re,f");
    expect(rows.map((r) => r.cells)).toEqual([["a", "b"], ["c", "d"], ["e", "f"]]);
    expect(rows.map((r) => r.line)).toEqual([1, 4, 5]);
  });
  it("keeps empty cells in the middle and at the end", () => {
    expect(parseCsv("a,,c,\n")[0].cells).toEqual(["a", "", "c", ""]);
  });
  it("reads a quoted field that starts after spaces", () => {
    expect(parseCsv('a, "b,c"\n')[0].cells).toEqual(["a", "b,c"]);
  });
});

describe("detectDelimiter", () => {
  it("picks semicolons (Excel in French), tabs (pasted cells) and commas", () => {
    expect(detectDelimiter("nom;courriel\nA;b@c.rw")).toBe(";");
    expect(detectDelimiter("name\temail\nA\tb@c.rw")).toBe("\t");
    expect(detectDelimiter("name,email")).toBe(",");
  });
  it("ignores separators inside quotes", () => {
    expect(detectDelimiter('"Uwase, Amina";a@b.rw;2008')).toBe(";");
  });
  it("looks at the first line with content", () => {
    expect(detectDelimiter("\n\nnom;courriel")).toBe(";");
  });
});

describe("headerField", () => {
  it("knows English and French headers", () => {
    expect(headerField("Name")).toBe("name");
    expect(headerField("Nom")).toBe("name");
    expect(headerField("Nom complet")).toBe("name");
    expect(headerField("E-mail")).toBe("email");
    expect(headerField("Courriel")).toBe("email");
    expect(headerField("Adresse e-mail")).toBe("email");
    expect(headerField("Student email")).toBe("email");
    expect(headerField("Birth year")).toBe("birthYear");
    expect(headerField("Année de naissance")).toBe("birthYear");
    expect(headerField("birth_year")).toBe("birthYear");
    expect(headerField("Course code")).toBe("course");
    expect(headerField("Cours")).toBe("course");
    expect(headerField("Prénom")).toBe("firstName");
    expect(headerField("Nom de famille")).toBe("lastName");
    expect(headerField("Surname")).toBe("lastName");
  });
  it("ignores a parent's columns and unknown headers", () => {
    expect(headerField("Parent email")).toBeNull();
    expect(headerField("Nom du tuteur")).toBeNull();
    expect(headerField("Phone")).toBeNull();
    expect(headerField("")).toBeNull();
  });
});

describe("values", () => {
  it("cleans email addresses", () => {
    expect(cleanEmail("  Amina.Uwase@School.RW ")).toBe("amina.uwase@school.rw");
    expect(cleanEmail("Amina Uwase <amina@school.rw>")).toBe("amina@school.rw");
    expect(cleanEmail("mailto:eric@school.rw")).toBe("eric@school.rw");
  });
  it("tells good and bad addresses apart", () => {
    expect(isEmail("a@b.rw")).toBe(true);
    expect(isEmail("first.last+tag@uni.ac.rw")).toBe(true);
    for (const bad of ["", "amina", "a@b", "a b@c.rw", "a@@b.rw", "a@b..rw", "a,b@c.rw", `${"x".repeat(250)}@b.rw`]) expect(isEmail(bad)).toBe(false);
  });
  it("reads a birth year from a year, a date or an Excel date number", () => {
    expect(parseBirthYear("2008", NOW)).toBe(2008);
    expect(parseBirthYear("2008-05-14", NOW)).toBe(2008);
    expect(parseBirthYear("14/05/2008", NOW)).toBe(2008);
    expect(parseBirthYear("39583", NOW)).toBe(2008); // 2008-05-16 as Excel stores it
    expect(parseBirthYear("", NOW)).toBeNull();
    expect(parseBirthYear("  ", NOW)).toBeNull();
  });
  it("refuses years that can't be a student's", () => {
    expect(parseBirthYear("1850", NOW)).toBe("invalid");
    expect(parseBirthYear("2025", NOW)).toBe("invalid");
    expect(parseBirthYear("sixteen", NOW)).toBe("invalid");
    expect(parseBirthYear("08", NOW)).toBe("invalid");
  });
});

describe("parseRoster", () => {
  it("reads the template", () => {
    // The template is the header alone; a school fills in the rows.
    const r = parseRoster(templateCsv() + "Amina Uwase,amina.uwase@example.com,2008,MAT101\r\nEric Mugisha,eric.mugisha@example.com,,Biology S5\r\n");
    expect(r.problem).toBeNull();
    expect(r.headerFound).toBe(true);
    expect(r.rows).toEqual([
      { line: 2, name: "Amina Uwase", email: "amina.uwase@example.com", birthYear: "2008", course: "MAT101" },
      { line: 3, name: "Eric Mugisha", email: "eric.mugisha@example.com", birthYear: "", course: "Biology S5" },
    ]);
  });
  it("reads a French Excel file: semicolons, BOM, accents, columns in another order", () => {
    const r = parseRoster("\ufeffCourriel;Nom;Année de naissance;Cours\r\nmuhire@ecole.rw;Muhire Hélène;2009;Chimie S4\r\n");
    expect(r.columns).toEqual({ email: 0, name: 1, birthYear: 2, course: 3 });
    expect(r.rows[0]).toEqual({ line: 2, name: "Muhire Hélène", email: "muhire@ecole.rw", birthYear: "2009", course: "Chimie S4" });
  });
  it("joins first and last name columns", () => {
    const r = parseRoster("Prénom,Nom de famille,E-mail\nAmina,Uwase,a@b.rw\n");
    expect(r.rows[0].name).toBe("Amina Uwase");
  });
  it("guesses columns when there is no header, as when cells are pasted from a sheet", () => {
    const r = parseRoster("Amina Uwase\tamina@b.rw\t2008\nEric Mugisha\teric@b.rw\t2007\n");
    expect(r.headerFound).toBe(false);
    expect(r.columns).toMatchObject({ name: 0, email: 1, birthYear: 2 });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0].line).toBe(1);
  });
  it("takes a bare list of emails", () => {
    const r = parseRoster("a@b.rw\nc@d.rw\n");
    expect(r.rows.map((x) => x.email)).toEqual(["a@b.rw", "c@d.rw"]);
  });
  it("doesn't take a first row with an email for a header, even if a name looks like one", () => {
    const r = parseRoster("Nomvula Dube,nomvula@b.rw\nEric,eric@b.rw\n");
    expect(r.headerFound).toBe(false);
    expect(r.rows).toHaveLength(2);
  });
  it("says what's wrong with a file it can't use", () => {
    expect(parseRoster("").problem).toMatch(/empty/);
    expect(parseRoster("\n\n").problem).toMatch(/empty/);
    expect(parseRoster("name,phone\nAmina,078\n").problem).toMatch(/email column/);
    expect(parseRoster("hello\nworld\n").problem).toMatch(/couldn't find email/);
    expect(parseRoster("name,email\n").problem).toMatch(/no student rows/);
  });
  it("stops at the row cap and says how many rows there were", () => {
    const text = "email\n" + Array.from({ length: 12 }, (_, i) => `s${i}@b.rw`).join("\n");
    const r = parseRoster(text, 10);
    expect(r.rows).toHaveLength(10);
    expect(r.totalRows).toBe(12);
    expect(r.truncated).toBe(true);
  });
  it("cleans names and short rows", () => {
    const r = parseRoster("name,email,course\n  Amina\u0007   Uwase ,a@b.rw\n");
    expect(r.rows[0]).toMatchObject({ name: "Amina Uwase", course: "" });
  });
});

describe("matchCourse", () => {
  const courses: CourseRef[] = [
    { id: "c1", name: "Mathematics S4", code: "MAT101" },
    { id: "c2", name: "Biology", code: null },
    { id: "c3", name: "Biology", code: "BIO-2" },
    { id: "c4", name: "Old course", code: "OLD1", archived: true },
  ];
  it("matches a code or a name without case, spaces or dashes", () => {
    expect(matchCourse("mat 101", courses)).toEqual({ id: "c1" });
    expect(matchCourse("MATHEMATICS s4", courses)).toEqual({ id: "c1" });
    expect(matchCourse("bio2", courses)).toEqual({ id: "c3" });
  });
  it("won't guess between two courses with one name, or use an archived course", () => {
    expect(matchCourse("Biology", courses)).toEqual({ note: expect.stringMatching(/More than one/) });
    expect(matchCourse("OLD1", courses)).toEqual({ note: expect.stringMatching(/archived/) });
    expect(matchCourse("Physics", courses)).toEqual({ note: expect.stringMatching(/No course/) });
  });
});

describe("checkRoster", () => {
  const ctx: RosterContext = {
    members: new Set(["member@b.rw"]),
    invited: new Set(["invited@b.rw"]),
    courses: [{ id: "c1", name: "Mathematics", code: "MAT101" }],
    minor: (y) => NOW.getFullYear() - y < 16,
    now: NOW,
  };
  const row = (line: number, email: string, extra: Partial<RosterRow> = {}): RosterRow => ({ line, name: "X", email, birthYear: "", course: "", ...extra });

  it("sorts every kind of row", () => {
    const out = checkRoster([
      row(2, "ready@b.rw", { course: "mat101", birthYear: "2005" }),
      row(3, "Member@B.rw"),
      row(4, "invited@b.rw"),
      row(5, "READY@b.rw"),
      row(6, "not-an-email"),
      row(7, ""),
      row(8, "year@b.rw", { birthYear: "1700" }),
      row(9, "course@b.rw", { course: "Physics" }),
      row(10, "young@b.rw", { birthYear: "2013" }),
    ], ctx);
    expect(out.map((r) => [r.line, r.status])).toEqual([
      [2, "ready"], [3, "member"], [4, "invited"], [5, "duplicate"], [6, "bad_email"], [7, "bad_email"],
      [8, "bad_birth_year"], [9, "unknown_course"], [10, "ready"],
    ]);
    expect(out[0]).toMatchObject({ email: "ready@b.rw", courseId: "c1", birthYear: 2005, minor: false });
    expect(out[3].note).toBe("Same email as line 2.");
    expect(out[5].note).toBe("No email in this row.");
    expect(out[8]).toMatchObject({ minor: true, birthYear: 2013 });
    expect(countStatuses(out)).toEqual({ ready: 2, member: 1, invited: 1, duplicate: 1, bad_email: 2, bad_birth_year: 1, unknown_course: 1 });
  });
  it("sends every row to the fixed course and ignores the course column", () => {
    const out = checkRoster([row(2, "a@b.rw", { course: "Nonsense" })], { ...ctx, fixedCourseId: "c9" });
    expect(out[0]).toMatchObject({ status: "ready", courseId: "c9" });
  });
  it("asks for a course on every row when one is required (a head of department's list)", () => {
    const out = checkRoster([row(2, "a@b.rw"), row(3, "b@b.rw", { course: "MAT101" }), row(4, "c@b.rw", { course: "Physics" })], { ...ctx, courseRequired: true });
    expect(out.map((r) => r.status)).toEqual(["unknown_course", "ready", "unknown_course"]);
    expect(out[0].note).toMatch(/department's courses/);
    expect(out[2].note).toMatch(/No course/);
    expect(checkRoster([row(2, "a@b.rw")], { ...ctx, courseRequired: true, fixedCourseId: "c9" })[0]).toMatchObject({ status: "ready", courseId: "c9" });
  });
  it("counts a later duplicate of a bad row as a duplicate only once the first is good", () => {
    const out = checkRoster([row(2, "a@b.rw", { birthYear: "x" }), row(3, "a@b.rw")], ctx);
    expect(out.map((r) => r.status)).toEqual(["bad_birth_year", "duplicate"]);
  });
});

describe("CSV out", () => {
  it("guards formula-like values when it echoes them back", () => {
    const csv = toCsv([["line", "email"], [3, "=HYPERLINK(\"http://x\")"], [4, "+250788"], [5, "@SUM(1)"], [6, "-1"]]);
    expect(csv).toBe('line,email\r\n3,"\'=HYPERLINK(""http://x"")"\r\n4,\'+250788\r\n5,\'@SUM(1)\r\n6,\'-1\r\n');
  });
  it("the template starts with a BOM and parses back", () => {
    expect(templateCsv().startsWith("\ufeffname,email,birth_year,course\r\n")).toBe(true);
  });
});

describe("bytes", () => {
  it("reads UTF-8, falls back to Windows-1252, and reads UTF-16 with a BOM", () => {
    expect(decodeCsvBytes(new TextEncoder().encode("Hélène"))).toBe("Hélène");
    expect(decodeCsvBytes(new Uint8Array([0x48, 0xe9, 0x6c, 0xe8, 0x6e, 0x65]))).toBe("Hélène");
    expect(decodeCsvBytes(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0xe9, 0x00]))).toBe("Aé");
  });
  it("spots an Excel workbook", () => {
    expect(looksLikeWorkbook(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(true);
    expect(looksLikeWorkbook(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe(true);
    expect(looksLikeWorkbook(new TextEncoder().encode("name,email"))).toBe(false);
  });
});
