/**
 * Person and institution names appear in emails sent to other people, so they must not carry links or markup
 * (a name like "Click https://..." would put a phishing link inside an Elimora invitation).
 */
export function nameProblem(raw: string, min = 2, max = 80): string | null {
  const name = raw.trim();
  if (name.length < min || name.length > max) return `Names are ${min} to ${max} characters.`;
  if (/:\/\/|www\.|[<>{}\\]|\.(com|net|org|io|xyz|ru|top|link)\b/i.test(name)) return "Names can't contain web addresses or special characters.";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return "Names can't contain control characters.";
  return null;
}
