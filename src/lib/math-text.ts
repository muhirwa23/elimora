const CODE_RE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g;
// $$...$$ first, then $...$ that isn't an escaped money sign (\$) and doesn't start or end with a space.
const MATH_RE = /\$\$[\s\S]+?\$\$|(?<![\\$])\$(?![\s$])[^$\n]+?(?<![\s\\])\$(?!\d)/g;
// A comma between digits that groups thousands: 100,000 or 1,250,000 (not 1,2 or 3,14).
const THOUSANDS_RE = /(\d),(?=\d{3}(?!\d))/g;

/**
 * Inside LaTeX a comma is punctuation, so KaTeX draws "100,000" as "100, 000". Writing the comma as "{,}" keeps the
 * number whole. Only commas that group thousands inside a formula are changed; code and plain text are left alone.
 */
export function keepThousandsTogether(markdown: string): string {
  return markdown
    .split(CODE_RE)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(MATH_RE, (math) => math.replace(THOUSANDS_RE, "$1{,}"))))
    .join("");
}

/** The same for a formula that is already bare LaTeX (no $ signs), as the whiteboard draws it. */
export function keepThousandsInLatex(latex: string): string {
  return latex.replace(THOUSANDS_RE, "$1{,}");
}
