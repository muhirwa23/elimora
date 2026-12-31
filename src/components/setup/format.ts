/** A time to ready in plain words: "40 s", "4 min", "1 h 5 min". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "–";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${Math.max(1, s)} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** "2 of 3 materials", "1 material". */
export function ofMaterials(ready: number, total: number): string {
  return total === 1 ? (ready === 1 ? "1 material" : "0 of 1 material") : `${ready} of ${total} materials`;
}
