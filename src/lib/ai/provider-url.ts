import { assertPublicUrl, providerUrlMustBePublic } from "../web/url";
import { badRequest } from "../http";

/**
 * Checks an institution's custom AI provider address before it is saved or called.
 * In production it must be a public http(s) address (no loopback, private networks or cloud metadata);
 * outside production the local demo model on localhost is allowed.
 */
export async function checkProviderBaseUrl(baseUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw badRequest("That doesn't look like a web address.");
  }
  if (!/^https?:$/.test(url.protocol)) throw badRequest("Only http and https addresses are supported.");
  if (url.username || url.password) throw badRequest("Don't put a user name or password in the provider address.");
  if (!providerUrlMustBePublic()) return;
  try {
    await assertPublicUrl(url.toString());
  } catch (err) {
    throw badRequest(err instanceof Error && /couldn't be found/.test(err.message) ? "That provider address couldn't be found." : "The provider address must be a public internet address.");
  }
}
