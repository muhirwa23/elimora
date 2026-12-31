/** Smallest size an equation is shrunk to before it may scroll sideways. */
export const MIN_MATH_SCALE = 0.62;

/** Shrink factor so content `contentW` wide fits `boxW` (1 = no shrink), never below MIN_MATH_SCALE. */
export function mathFit(contentW: number, boxW: number): number {
  if (!contentW || !boxW || contentW <= boxW + 1) return 1;
  return Math.max(MIN_MATH_SCALE, Math.floor((boxW / contentW) * 100) / 100);
}
