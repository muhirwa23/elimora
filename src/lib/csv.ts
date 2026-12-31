/**
 * One spreadsheet cell: quoted when needed. Text never starts with a formula character (spreadsheet formula
 * injection), so it gets a leading ' then. Real numbers go through as they are, so a negative number stays a
 * number (-3, not '-3); a number that isn't finite is left empty.
 */
export const csvCell = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "bigint") return String(v);
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** A count from the database as a number: a whole-number string (a bigint count, say) becomes a number; other values stay as they are. */
export const csvNumber = (v: unknown): unknown => (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
