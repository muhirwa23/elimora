// A stand-in for Microsoft's sign-in service, for local tests of "Continue with Microsoft" (never used in production).
// The app is started with MICROSOFT_AUTHORITY=http://localhost:4031; the next person to sign in is set with
// POST /__next {"email", "name", "verified", "oid"}. Authorize answers at once (as if the person picked their account),
// and the token endpoint returns an id token for that person, signed with a key served at /<tenant>/discovery/v2.0/keys.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const PORT = Number(process.env.MOCK_OIDC_PORT || 4031);
const AUTHORITY = `http://localhost:${PORT}`;
const TENANT_ID = "11111111-2222-3333-4444-555555555555";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "mock-key", alg: "RS256", use: "sig" };
let next = { email: "someone@example.com", name: "Some One", verified: true, oid: randomUUID() };
const codes = new Map();
const log = [];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, AUTHORITY);
  let body = "";
  for await (const c of req) body += c;
  const send = (status, data, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(data)); };
  if (url.pathname === "/__next" && req.method === "POST") { next = { oid: randomUUID(), verified: true, ...JSON.parse(body || "{}") }; return send(200, { ok: true, next }); }
  if (url.pathname === "/__log") return send(200, log);
  if (url.pathname.endsWith("/oauth2/v2.0/authorize")) {
    const redirect = url.searchParams.get("redirect_uri");
    const state = url.searchParams.get("state");
    log.push({ at: "authorize", scope: url.searchParams.get("scope"), prompt: url.searchParams.get("prompt"), clientId: url.searchParams.get("client_id"), redirect });
    if (next.deny) { res.writeHead(302, { location: `${redirect}?error=access_denied&state=${encodeURIComponent(state)}` }); return res.end(); }
    const code = randomUUID();
    codes.set(code, { ...next, nonce: url.searchParams.get("nonce"), clientId: url.searchParams.get("client_id") });
    res.writeHead(302, { location: `${redirect}?code=${code}&state=${encodeURIComponent(state)}` });
    return res.end();
  }
  if (url.pathname.endsWith("/oauth2/v2.0/token") && req.method === "POST") {
    const form = new URLSearchParams(body);
    const who = codes.get(form.get("code"));
    log.push({ at: "token", grant: form.get("grant_type"), hasVerifier: !!form.get("code_verifier"), hasSecret: !!form.get("client_secret") });
    if (!who) return send(400, { error: "invalid_grant" });
    codes.delete(form.get("code"));
    const claims = { oid: who.oid, tid: TENANT_ID, name: who.name, email: who.email, preferred_username: who.email, ...(who.nonce ? { nonce: who.nonce } : {}) };
    // Microsoft says an email is verified through optional claims; an unverified one carries none.
    if (who.verified) claims.verified_primary_email = [who.email];
    const idToken = await new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "mock-key" })
      .setIssuer(`${AUTHORITY}/${TENANT_ID}/v2.0`).setAudience(who.clientId).setIssuedAt().setExpirationTime("10m").sign(privateKey);
    return send(200, { token_type: "Bearer", access_token: "mock-access-token-PLAIN", id_token: idToken, expires_in: 3600, scope: "openid profile email" });
  }
  if (url.pathname.endsWith("/discovery/v2.0/keys")) return send(200, { keys: [jwk] });
  send(404, { error: "not found" });
});
server.listen(PORT, () => console.log(`mock OIDC on ${AUTHORITY}`));
