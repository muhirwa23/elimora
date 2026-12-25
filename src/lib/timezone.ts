/**
 * The time zone that days and weeks are counted in (streaks, activity, reports, dates in the portals).
 * Set NEXT_PUBLIC_APP_TIME_ZONE to an IANA name such as "Africa/Nairobi"; Rwanda's is the default.
 * NEXT_PUBLIC_ so the browser formats dates in the same zone as the server counts them.
 */
const DEFAULT_TIME_ZONE = "Africa/Kigali";

function valid(tz: string | undefined): tz is string {
  if (!tz || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const APP_TIME_ZONE: string = valid(process.env.NEXT_PUBLIC_APP_TIME_ZONE) ? process.env.NEXT_PUBLIC_APP_TIME_ZONE! : DEFAULT_TIME_ZONE;
