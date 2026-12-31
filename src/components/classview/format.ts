/** Small display helpers for the "This week" views. Browser-safe: no server imports. */

/** "Tue 29 Dec" for a "YYYY-MM-DD" day. The day is already in the app's time zone, so it is read as a plain date. */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

/** "+4 on the week before", "2 fewer than the week before", "same as the week before", or "new this week". */
export function changeText(change: number, isNew: boolean): string {
  if (isNew) return "new this week";
  if (change > 0) return `${change} more than the week before`;
  if (change < 0) return `${-change} fewer than the week before`;
  return "same as the week before";
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Downloads a CSV from our own API, showing the server's message when it refuses (for example too many downloads). */
export async function downloadCsv(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path, { credentials: "same-origin" });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `The download didn't work (${res.status}).`);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
