// Shown on the sign-in pages; kept apart from social.ts so the browser bundle holds no server settings.
/** What the sign-in page says when Google or Microsoft sign-in comes back with an error code. */
export function socialErrorMessage(code: string | null | undefined): string {
  switch ((code ?? "").toLowerCase()) {
    case "account_not_linked":
    case "unable_to_link_account":
      return "You already have an Algojua account with this email. Sign in with your password once, and we'll keep using it. If the provider hasn't confirmed your email, it can't be joined to your account.";
    case "email_not_verified":
      return "Confirm your email first: we've sent you a link. Then sign in again.";
    case "access_denied":
      return "Sign-in was cancelled. You can try again, or use your email and password.";
    case "banned_user":
      return "This account has been suspended. Contact Algojua support.";
    case "email_not_found":
      return "Your account didn't share an email address with Algojua, so we couldn't sign you in. Use your email and password instead.";
    default:
      return "We couldn't sign you in with that account. Try again, or use your email and password.";
  }
}
