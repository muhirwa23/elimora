// The privacy contact shown on /privacy. It comes only from the server setting PRIVACY_CONTACT_EMAIL, so the page
// never carries a made-up address; without a valid setting the page sends people to their school or the team.

const ADDRESS = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]{2,}$/;

/** The configured privacy contact address, or null when none (or not a plain email address) is set. */
export function privacyContact(env: Record<string, string | undefined> = process.env): string | null {
  const value = env.PRIVACY_CONTACT_EMAIL?.trim() ?? "";
  return value.length <= 160 && ADDRESS.test(value) ? value : null;
}
