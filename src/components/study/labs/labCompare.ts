// How a code lab's test result is compared with what the lesson expects. These run inside the locked-off box (their
// source is copied into the worker), so each one is self-contained: no imports, no outside names.

/**
 * Is the value a call gave the one the test expects? `shown` is the value as JSON where it has one (a string comes
 * with its quotes), `text` as the language prints it (Python's str(), JavaScript's String()). Accepts the forms a
 * lesson may write the same value in: JSON or not, spacing in lists, quotes round a string, 2 and 2.0, and float
 * noise (0.1 + 0.2 for 0.3). An expected value in quotes is a string: the number 5 is not the string "5".
 */
export function labValuesMatch(shown: string, text: string, expect: string): boolean {
  const e = String(expect).trim();
  const t = String(text).trim();
  const s = String(shown).trim();
  const canon = (v: string) => {
    try {
      return JSON.stringify(JSON.parse(v));
    } catch {
      return null;
    }
  };
  // The text of a string literal written with either quote ('hi' or "hi"), or null when v isn't one.
  const stringOf = (v: string): string | null => {
    const m = /^(['"])([\s\S]*)\1$/.exec(v);
    if (!m) return null;
    if (m[1] === '"') {
      try {
        const x = JSON.parse(v);
        if (typeof x === "string") return x;
      } catch {
        /* not JSON: read as written */
      }
    }
    return m[2].replace(/\\(['"\\])/g, "$1");
  };
  const wanted = stringOf(e);
  if (wanted !== null) {
    // A string is expected: the call must give a string (its JSON has quotes), with exactly that text.
    if (!/^"[\s\S]*"$/.test(s)) return false;
    let got: unknown;
    try {
      got = JSON.parse(s);
    } catch {
      return false;
    }
    return typeof got === "string" && got === wanted;
  }
  if (s === e || t === e) return true;
  const ce = canon(e);
  const cs = canon(s);
  if (ce !== null && cs !== null && ce === cs) return true;
  const unquoted = stringOf(s);
  if (unquoted !== null && unquoted === e) return true;
  const plainNumber = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
  if (plainNumber.test(e) && plainNumber.test(t)) {
    const a = Number(e);
    const b = Number(t);
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  // Python's True/False/None against JSON's true/false/null.
  const words: Record<string, string> = { True: "true", False: "false", None: "null" };
  if ((words[e] ?? e) === (words[t] ?? t)) return true;
  // Lists, tuples and dicts written with other spacing or quotes: [1,2] / (1, 2) / {'a': 1}. Only what lies outside
  // the quotes is tidied: spaces inside a string are part of it ('hello world' is not 'helloworld').
  if (/^[[({]/.test(e)) {
    const squash = (v: string) => {
      let out = "";
      let q: string | null = null;
      const isWord = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);
      for (let i = 0; i < v.length; i++) {
        const ch = v[i];
        if (q) {
          if (ch === "\\" && i + 1 < v.length) {
            const nx = v[i + 1];
            out += nx === "'" ? "'" : ch + nx;
            i++;
          } else if (ch === q) {
            q = null;
            out += '"';
          } else if (ch === '"') out += '\\"';
          else out += ch;
          continue;
        }
        if (ch === "'" || ch === '"') {
          q = ch;
          out += '"';
          continue;
        }
        if (/\s/.test(ch)) continue;
        if (ch === "(") {
          out += "[";
          continue;
        }
        if (ch === ")") {
          out += "]";
          continue;
        }
        const word = ["True", "False", "None"].find((w) => v.startsWith(w, i) && !isWord(v[i - 1]) && !isWord(v[i + w.length]));
        if (word) {
          out += words[word];
          i += word.length - 1;
          continue;
        }
        out += ch;
      }
      return out;
    };
    const se = squash(e);
    if (se === squash(t) || se === squash(s)) return true;
    const a = canon(se);
    const b = canon(squash(s)) ?? canon(squash(t));
    if (a !== null && a === b) return true;
  }
  return false;
}

/**
 * Does what the program printed match a test on printed output? The whole output must match: line ends, spaces at
 * the ends of lines and blank lines before or after don't matter, and one line before it is allowed (a program may
 * print a heading first). Anything else printed makes it wrong: printing 1 to 1000 is not printing 42.
 */
export function labOutputMatches(output: string, expect: string): boolean {
  const lines = (v: string) =>
    String(v)
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.trim())
      .join("\n")
      .trim();
  const o = lines(output);
  const e = lines(expect);
  if (!e) return o === "";
  if (o === e) return true;
  const ol = o.split("\n");
  const el = e.split("\n");
  const same = (a: string[]) => a.length === el.length && el.every((l, j) => l === a[j]);
  if (ol.length === el.length + 1 && same(ol.slice(1))) return true;
  // A single number printed with other rounding: 3.14159 for 3.14159000 (with at most a heading line before it).
  if (el.length === 1 && ol.length <= 2) {
    const plainNumber = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
    const last = ol[ol.length - 1];
    if (plainNumber.test(el[0]) && plainNumber.test(last)) {
      const a = Number(el[0]);
      const b = Number(last);
      return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
    }
  }
  return false;
}
