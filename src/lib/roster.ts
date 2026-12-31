/**
 * Class lists from a spreadsheet: reading a CSV (or rows pasted from Excel), finding the name, email, birth year and
 * course columns in English or French, and sorting each row into ready / already a member / already invited / a
 * problem to fix. Pure functions with no server imports, so the browser (preview) and the server (the real check)
 * use the same rules.
 */
import { csvCell } from "./csv";

/** The most rows one import handles. Bigger classes go in more than one file. */
export const ROSTER_MAX_ROWS = 500;
/** The largest file the screen reads (a 500-row class list is far smaller). */
export const ROSTER_MAX_BYTES = 2 * 1024 * 1024;

export type RosterField = "name" | "firstName" | "lastName" | "email" | "birthYear" | "course";

/** One student row as read from the file. Values are trimmed text; nothing is checked yet. */
export interface RosterRow {
  /** Line in the file (1 = first line), so a problem can be found in the spreadsheet. */
  line: number;
  name: string;
  email: string;
  birthYear: string;
  course: string;
}

export interface ParsedRoster {
  rows: RosterRow[];
  /** Which column holds what (0-based), as found from the header row or guessed from the values. */
  columns: Partial<Record<RosterField, number>>;
  headerFound: boolean;
  /** A problem with the whole file (no email column, nothing in it); null when rows could be read. */
  problem: string | null;
  /** Rows after the first ROSTER_MAX_ROWS are left out; this is how many student rows the file had in all. */
  totalRows: number;
  truncated: boolean;
}

// ------------------------------------------------------------------ bytes and text

/**
 * File bytes to text. Excel's "CSV UTF-8" is UTF-8 with a BOM; its plain "CSV" in a French or English Windows is
 * Windows-1252, so é in a name would break if read as UTF-8. UTF-16 (Excel's "Unicode text") is read from its BOM.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** True for an Excel workbook (.xlsx/.xls) rather than text: those must be saved as CSV first. */
export function looksLikeWorkbook(bytes: Uint8Array): boolean {
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04; // .xlsx is a zip
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0; // old .xls
  return zip || ole;
}

// ------------------------------------------------------------------ CSV records

/** Picks the separator from the first line with content: comma, semicolon (Excel in French) or tab (pasted cells). */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  let seen = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (seen) break;
    } else if (!inQuotes && (ch === "," || ch === ";" || ch === "\t")) {
      counts[ch]++;
      seen = true;
    } else if (!inQuotes && ch.trim()) seen = true;
  }
  if (counts["\t"] > 0 && counts["\t"] >= counts[","] && counts["\t"] >= counts[";"]) return "\t";
  if (counts[";"] > counts[","]) return ";";
  return ",";
}

/**
 * Splits CSV text into records: quoted fields, "" for a quote inside quotes, separators and line breaks inside
 * quotes, CRLF or LF or CR line ends, a leading BOM. Each record keeps the line it starts on. Blank lines are dropped.
 */
export function parseCsv(text: string, delimiter: string = detectDelimiter(text)): { line: number; cells: string[] }[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  const endRecord = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== "")) out.push({ line: startLine, cells });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n" || (ch === "\r" && src[i + 1] !== "\n")) line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === "") {
      cell = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endRecord();
      line++;
      startLine = line;
    } else cell += ch;
  }
  if (cell !== "" || cells.length) endRecord();
  return out;
}

// ------------------------------------------------------------------ headers

/** Lower case, no accents, letters and digits only: "Adresse e-mail" -> "adresseemail", "Année de naissance" -> "anneedenaissance". */
export function headerKey(raw: string): string {
  return raw.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

const EXACT: Record<string, RosterField> = {
  name: "name", names: "name", fullname: "name", fullnames: "name", studentname: "name", student: "name", learner: "name",
  learnername: "name", nom: "name", noms: "name", nomcomplet: "name", nometprenom: "name", nometprenoms: "name",
  nomsetprenoms: "name", prenometnom: "name", prenomsetnoms: "name", nomdeleleve: "name", nomdeletudiant: "name", amazina: "name",
  firstname: "firstName", givenname: "firstName", forename: "firstName", prenom: "firstName", prenoms: "firstName",
  lastname: "lastName", surname: "lastName", familyname: "lastName", nomdefamille: "lastName",
  email: "email", emails: "email", mail: "email", emailaddress: "email", courriel: "email", adressecourriel: "email",
  adresseemail: "email", adressemail: "email", adresseelectronique: "email", imeri: "email",
  birthyear: "birthYear", yearofbirth: "birthYear", born: "birthYear", dob: "birthYear", dateofbirth: "birthYear",
  birthdate: "birthYear", anneedenaissance: "birthYear", datedenaissance: "birthYear", naissance: "birthYear", anneenaissance: "birthYear",
  course: "course", coursecode: "course", coursename: "course", class: "course", classe: "course", cours: "course",
  codeducours: "course", codecours: "course", module: "course", unit: "course", courscode: "course",
};

/** The field a header cell names, or null. Exact words first, then words that contain a clear hint. */
export function headerField(raw: string): RosterField | null {
  const k = headerKey(raw);
  if (!k) return null;
  if (EXACT[k]) return EXACT[k];
  if (/parent|guardian|tuteur/.test(k)) return null; // a parent's email or name is not the student's
  if (/e?mail|courriel/.test(k)) return "email";
  if (/birth|naissance/.test(k)) return "birthYear";
  if (/cours|course|module/.test(k)) return "course";
  if (/prenom|firstname|givenname/.test(k)) return "firstName";
  if (/surname|lastname|famille/.test(k)) return "lastName";
  if (/name|nom/.test(k)) return "name";
  return null;
}

// ------------------------------------------------------------------ values

/** A clean email address: trimmed, lower case, "mailto:" and "Name <address>" taken off. */
export function cleanEmail(raw: string): string {
  let s = raw.trim();
  const angle = s.match(/<([^<>]+)>/);
  if (angle) s = angle[1];
  return s.replace(/^mailto:/i, "").trim().toLowerCase();
}

export function isEmail(s: string): boolean {
  return s.length <= 254 && /^[^\s@<>()[\]",;:\\]+@[^\s@<>()[\]",;:\\]+\.[a-z]{2,}$/i.test(s) && !s.includes("..");
}

/** A display name: control characters and extra spaces removed, at most 160 characters. */
export function cleanName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
}

/**
 * The year in a birth-year cell: "2008", a date such as 2008-05-14 or 14/05/2008, or an Excel date number
 * (days since 1899-12-30, when a date cell is saved without its format). Empty gives null; anything else "invalid".
 */
export function parseBirthYear(raw: string, now = new Date()): number | null | "invalid" {
  const s = raw.trim();
  if (!s) return null;
  let year: number | null = null;
  if (/^\d{4}$/.test(s)) year = Number(s);
  else if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 864e5);
    year = d.getUTCFullYear();
  } else {
    const m = s.match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/);
    if (m) year = Number(m[1]);
  }
  if (year == null) return "invalid";
  if (year < 1900 || year > now.getFullYear() - 3) return "invalid";
  return year;
}

/** A course name or code compared without case, spaces, dashes or accents: "MAT 101" matches "mat-101". */
export const courseKey = (raw: string) => headerKey(raw);

// ------------------------------------------------------------------ the whole file

/** Guesses columns when the first row isn't a header: the column of emails, a column of years, a column of words. */
function guessColumns(records: string[][]): Partial<Record<RosterField, number>> {
  const width = Math.max(...records.map((r) => r.length));
  const sample = records.slice(0, 50);
  const share = (col: number, test: (v: string) => boolean) => {
    const vals = sample.map((r) => (r[col] ?? "").trim()).filter(Boolean);
    return vals.length ? vals.filter(test).length / vals.length : 0;
  };
  const cols: Partial<Record<RosterField, number>> = {};
  let best = -1, bestShare = 0;
  for (let c = 0; c < width; c++) {
    const s = share(c, (v) => isEmail(cleanEmail(v)));
    if (s > bestShare) { best = c; bestShare = s; }
  }
  if (best < 0 || bestShare < 0.5) return cols;
  cols.email = best;
  for (let c = 0; c < width; c++) {
    if (c === best) continue;
    if (cols.birthYear == null && share(c, (v) => typeof parseBirthYear(v) === "number") >= 0.8) cols.birthYear = c;
    else if (cols.name == null && share(c, (v) => /\p{L}{2}/u.test(v) && !/\d/.test(v)) >= 0.8) cols.name = c;
    else if (cols.course == null && share(c, (v) => /\p{L}/u.test(v)) >= 0.8) cols.course = c;
  }
  return cols;
}

/** Reads a class list: finds the columns, then one RosterRow per student line (at most ROSTER_MAX_ROWS). */
export function parseRoster(text: string, maxRows = ROSTER_MAX_ROWS): ParsedRoster {
  const records = parseCsv(text);
  const empty: ParsedRoster = { rows: [], columns: {}, headerFound: false, problem: null, totalRows: 0, truncated: false };
  if (!records.length) return { ...empty, problem: "The file is empty. Add one student per row." };
  const header = records[0].cells.map(headerField);
  let columns: Partial<Record<RosterField, number>> = {};
  // A first row holding an email address is a student, not a header (a name such as "Nomvula" contains "nom").
  const headerFound = header.some((f) => f != null) && !records[0].cells.some((c) => isEmail(cleanEmail(c)));
  if (headerFound) {
    header.forEach((f, i) => {
      if (f && columns[f] == null) columns[f] = i;
    });
  } else columns = guessColumns(records.map((r) => r.cells));
  if (columns.email == null) {
    return {
      ...empty, headerFound, columns,
      problem: headerFound
        ? "We couldn't find an email column. Name the columns name, email, birth year and course (or nom, courriel, année de naissance, cours)."
        : "We couldn't find email addresses. Put one student per row with their email, or start from the template.",
    };
  }
  const body = headerFound ? records.slice(1) : records;
  const cell = (cells: string[], f: RosterField) => (columns[f] == null ? "" : (cells[columns[f]!] ?? "").trim());
  const rows = body.slice(0, maxRows).map(({ line, cells }) => {
    let name = cleanName(cell(cells, "name"));
    if (!name) name = cleanName(`${cell(cells, "firstName")} ${cell(cells, "lastName")}`);
    return { line, name, email: cell(cells, "email"), birthYear: cell(cells, "birthYear"), course: cell(cells, "course").slice(0, 160) };
  });
  return { rows, columns, headerFound, problem: rows.length ? null : "There are no student rows under the header.", totalRows: body.length, truncated: body.length > maxRows };
}

// ------------------------------------------------------------------ sorting the rows

export type RowStatus = "ready" | "member" | "invited" | "duplicate" | "bad_email" | "bad_birth_year" | "unknown_course";

export const STATUS_LABELS: Record<RowStatus, string> = {
  ready: "Ready",
  member: "Already a member",
  invited: "Already invited",
  duplicate: "Twice in the file",
  bad_email: "Check the email",
  bad_birth_year: "Check the birth year",
  unknown_course: "Unknown course",
};

/** Rows that can't be sent until the file is fixed (members and invited people are fine, just skipped). */
export const PROBLEM_STATUSES: RowStatus[] = ["duplicate", "bad_email", "bad_birth_year", "unknown_course"];

export interface CourseRef { id: string; name: string; code: string | null; archived?: boolean }

export interface CheckedRow {
  line: number;
  status: RowStatus;
  email: string;
  birthYear: number | null;
  courseId: string | null;
  /** Under the guardian-consent age, going by the birth year in the file. */
  minor: boolean;
  note?: string;
}

export interface RosterContext {
  /** Emails (lower case) of people who are already active or suspended members. */
  members: Set<string>;
  /** Emails (lower case) with a pending, unexpired invitation. */
  invited: Set<string>;
  courses: CourseRef[];
  /** When set, every row goes to this course and the course column is ignored. */
  fixedCourseId?: string | null;
  /** Every row needs a course (a head of department adds students only to their department's courses). */
  courseRequired?: boolean;
  minor: (birthYear: number) => boolean;
  now?: Date;
}

/** Finds a course by its code or its name. Ambiguous names (two courses with the same name) don't match. */
export function matchCourse(raw: string, courses: CourseRef[]): { id: string } | { note: string } {
  const k = courseKey(raw);
  const byCode = courses.filter((c) => c.code && courseKey(c.code) === k);
  const hits = byCode.length ? byCode : courses.filter((c) => courseKey(c.name) === k);
  if (hits.length === 1) {
    return hits[0].archived ? { note: `${hits[0].name} is archived. Restore it first, or leave the course empty.` } : { id: hits[0].id };
  }
  if (hits.length > 1) return { note: "More than one course has this name. Use the course code instead." };
  return { note: "No course with this name or code. Check the Courses page." };
}

/** Sorts each row. A row with a problem gets the first problem found; the order below is the order shown. */
export function checkRoster(rows: RosterRow[], ctx: RosterContext): CheckedRow[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const email = cleanEmail(r.email);
    const by = parseBirthYear(r.birthYear, ctx.now);
    const birthYear = typeof by === "number" ? by : null;
    const base = { line: r.line, email, birthYear, courseId: null as string | null, minor: birthYear != null && ctx.minor(birthYear) };
    if (!isEmail(email)) return { ...base, status: "bad_email" as const, note: email ? undefined : "No email in this row." };
    const first = seen.get(email);
    if (first != null) return { ...base, status: "duplicate" as const, note: `Same email as line ${first}.` };
    seen.set(email, r.line);
    if (by === "invalid") return { ...base, status: "bad_birth_year" as const, note: "Use a year such as 2008, or leave it empty." };
    if (ctx.fixedCourseId) base.courseId = ctx.fixedCourseId;
    else if (r.course.trim()) {
      const hit = matchCourse(r.course, ctx.courses);
      if ("note" in hit) return { ...base, status: "unknown_course" as const, note: hit.note };
      base.courseId = hit.id;
    } else if (ctx.courseRequired) {
      return { ...base, status: "unknown_course" as const, note: "Add one of your department's courses to this row." };
    }
    if (ctx.members.has(email)) return { ...base, status: "member" as const };
    if (ctx.invited.has(email)) return { ...base, status: "invited" as const };
    return { ...base, status: "ready" as const };
  });
}

export function countStatuses(rows: { status: RowStatus }[]): Record<RowStatus, number> {
  const out = { ready: 0, member: 0, invited: 0, duplicate: 0, bad_email: 0, bad_birth_year: 0, unknown_course: 0 };
  for (const r of rows) out[r.status]++;
  return out;
}

// ------------------------------------------------------------------ CSV out

/** CSV text from rows of cells, every cell guarded against formula injection (see csvCell). CRLF, as Excel writes. */
export function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/**
 * The class-list template: a BOM so Excel reads accents, and the four column names. No example people: a template
 * row left in by mistake would send a real invitation to a made-up address.
 */
export function templateCsv(): string {
  return "\ufeff" + toCsv([["name", "email", "birth_year", "course"]]);
}
