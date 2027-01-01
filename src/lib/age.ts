/**
 * Age from a birth year alone (Algojua asks for the year, not the date). Rwanda's data protection law needs a parent's
 * or guardian's consent to process the personal data of a child under 16.
 *
 * Someone born in year Y is 15 until their birthday in year Y + 16, so a birth year 16 years back can still be a
 * 15-year-old for most of the year. With only the year known, that case is treated as possibly under 16: the school
 * records a guardian's consent for a few students who have just turned 16, rather than missing some who haven't.
 */
export const CONSENT_AGE = 16;

/** Whether someone born in `birthYear` may be under 16 on `now`. */
export function mayBeUnderConsentAge(birthYear: number, now: Date = new Date()): boolean {
  return now.getFullYear() - birthYear <= CONSENT_AGE;
}
