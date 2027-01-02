// "Continue with Microsoft" end to end, against a stand-in Microsoft sign-in service (tests/e2e/mock-oidc.mjs).
// Google uses the same code path in the app; only its endpoints differ, so it is checked by its settings here.
// Run: node tests/e2e/mock-oidc.mjs & then start a production build with
//   MICROSOFT_CLIENT_ID=test-client MICROSOFT_CLIENT_SECRET=test-secret MICROSOFT_AUTHORITY=http://localhost:4031
// and: BASE=http://localhost:3300 NO_SSO_BASE=http://localhost:3100 node tests/e2e/social-signin.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3300";
const NO_SSO_BASE = process.env.NO_SSO_BASE || "";
const MOCK = process.env.MOCK || "http://localhost:4031";
const OUT = process.env.OUT || "/tmp/social-signin";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
fs.mkdirSync(OUT, { recursive: true });
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const stamp = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
let pass = 0, fail = 0;
const check = (what, ok, detail = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok || !detail ? "" : ` (${detail})`}`); };
const visible = (loc, ms = 15000) => loc.waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
const nextPerson = (p) => fetch(`${MOCK}/__next`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p) }).then((r) => r.json());
let ip = 40;
const fresh = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${ip++}` } });
  ctx.setDefaultTimeout(30000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, errors };
};
async function microsoft(page, from = "/login") {
  await page.goto(BASE + from);
  const btn = page.getByRole("button", { name: "Continue with Microsoft" });
  if (!(await visible(btn))) return false;
  await btn.click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login") || u.searchParams.has("error"), { timeout: 30000 }).catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
  return true;
}

// ---------------------------------------------------------------- the buttons show only where the keys are set
{
  const { ctx, page } = await fresh();
  await page.goto(BASE + "/login");
  check("sign-in shows Continue with Microsoft when its keys are set", await visible(page.getByRole("button", { name: "Continue with Microsoft" })));
  check("…and no Google button without Google's keys", (await page.getByRole("button", { name: "Continue with Google" }).count()) === 0);
  await page.goto(BASE + "/signup");
  check("sign-up shows it too", await visible(page.getByRole("button", { name: "Continue with Microsoft" })));
  await page.goto(BASE + "/institution/login");
  check("the organisation portal's sign-in shows it too", await visible(page.getByRole("button", { name: "Continue with Microsoft" })));
  await page.screenshot({ path: path.join(OUT, "login-buttons.png") });
  if (NO_SSO_BASE) {
    await page.goto(NO_SSO_BASE + "/login");
    await page.getByRole("button", { name: "Sign in" }).waitFor();
    check("a server without the keys shows no sign-in buttons", (await page.getByTestId("social-sign-in").count()) === 0);
  }
  await ctx.close();
}

// ---------------------------------------------------------------- a new person with a verified email
{
  const email = `ms-new-${stamp}@school.example`;
  await nextPerson({ email, name: "Keza Uwimana", verified: true });
  const { ctx, page, errors } = await fresh();
  await microsoft(page);
  check("a new person lands on the welcome page, signed in", /\/app\/welcome/.test(page.url()), page.url());
  const u = q(`select email_verified || ',' || coalesce(image, 'none') || ',' || name from users where email = '${email}'`);
  check("their account is made with the verified email, their name and no photo", u === "true,none,Keza Uwimana", u);
  check("…with one library of their own", q(`select count(*) from spaces s join users u on u.id = s.owner_id where u.email = '${email}' and s.kind = 'personal'`) === "1");
  const tok = q(`select coalesce(access_token, '') from accounts a join users u on u.id = a.user_id where u.email = '${email}' and a.provider_id = 'microsoft'`);
  check("Microsoft's token isn't kept readable", tok !== "" && !tok.includes("mock-access-token-PLAIN"), tok.slice(0, 20));
  const log = await fetch(`${MOCK}/__log`).then((r) => r.json());
  const auth = log.filter((l) => l.at === "authorize").at(-1);
  check("only the name and email are asked for (no mail or files)", auth?.scope === "openid profile email", auth?.scope);
  check("the person is asked which account to use", auth?.prompt === "select_account", auth?.prompt);
  check("the code is exchanged with a code verifier and the app's secret", log.filter((l) => l.at === "token").at(-1)?.hasVerifier === true);
  await page.screenshot({ path: path.join(OUT, "welcome.png") });
  // Signing in again goes to the same account.
  await ctx.clearCookies();
  await microsoft(page);
  check("signing in again opens the same account", q(`select count(*) from users where email = '${email}'`) === "1" && /\/app/.test(page.url()), page.url());
  check("no page errors (new person)", errors.length === 0, errors.join(" | "));
  await ctx.close();
}

// ---------------------------------------------------------------- an unverified Microsoft email must be confirmed first
{
  const email = `ms-unverified-${stamp}@example.com`;
  await nextPerson({ email, name: "Eric Habimana", verified: false });
  const { ctx, page } = await fresh();
  await microsoft(page);
  check("with an email Microsoft hasn't verified, no one is signed in", (await ctx.cookies()).every((c) => !c.name.includes("session_token")) && /\/login/.test(page.url()), page.url());
  check("…the sign-in page says to confirm the email", await visible(page.getByText("Confirm your email first")));
  await sleep(500);
  const link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email = '${email}' and kind = 'verify_email' order by created_at desc limit 1`);
  check("…and Algojua's own confirmation email is sent", !!link);
  if (link) {
    await page.goto(BASE + link.replace(/^https?:\/\/[^/]+/, ""));
    await page.waitForLoadState("networkidle").catch(() => {});
    check("after confirming, the account opens", q(`select email_verified from users where email = '${email}'`) === "t");
  }
  await ctx.close();
}

// ---------------------------------------------------------------- an existing password account
{
  const email = `ms-existing-${stamp}@example.com`;
  const { ctx, page } = await fresh();
  const hdr = { origin: BASE, "x-forwarded-for": "198.51.100.250" };
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Aline Existing", password: `Existing-${stamp}`, mode: "personal", email }, headers: hdr });
  check("a password account is made", r.ok());
  await sleep(400);
  const vlink = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email = '${email}' and kind = 'verify_email' order by created_at desc limit 1`);
  await ctx.request.get(BASE + vlink.replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
  await ctx.clearCookies();
  const userId = q(`select id from users where email = '${email}'`);
  // Microsoft says the same address but hasn't verified it: not joined, no second account.
  await nextPerson({ email, name: "Someone Else", verified: false });
  await microsoft(page);
  check("an unverified Microsoft email doesn't open someone's password account", (await ctx.cookies()).every((c) => !c.name.includes("session_token")));
  check("…it says to use the password", await visible(page.getByText("You already have an Algojua account with this email")));
  check("…and makes no second account", q(`select count(*) from users where lower(email) = '${email}'`) === "1" && q(`select count(*) from accounts where user_id = '${userId}' and provider_id = 'microsoft'`) === "0");
  // Verified on both sides: joined to the same account.
  await nextPerson({ email, name: "Aline Existing", verified: true });
  await microsoft(page);
  check("a verified Microsoft email with the same address opens the same account", q(`select count(*) from accounts where user_id = '${userId}' and provider_id = 'microsoft'`) === "1" && q(`select count(*) from users where lower(email) = '${email}'`) === "1");
  check("…and keeps the person's own name", q(`select name from users where id = '${userId}'`) === "Aline Existing");
  await ctx.close();
}

// ---------------------------------------------------------------- an invitation from a school, accepted with Microsoft
{
  const seed = JSON.parse(fs.readFileSync("/tmp/sample-class.json", "utf8"));
  const admin = await fresh();
  const s = await admin.ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: seed.accounts.admin.email, password: seed.password }, headers: { origin: BASE } });
  const email = `ms-invited-${stamp}@school.example`;
  const inv = await admin.ctx.request.post(`${BASE}/api/institution/members`, { data: { emails: [email], role: "teacher" }, headers: { origin: BASE } });
  const invId = q(`select id from invitations where email = '${email}' order by created_at desc limit 1`);
  check("the school invites a new teacher by email", s.ok() && inv.ok() && !!invId, `${s.status()} ${inv.status()}`);
  await admin.ctx.close();
  await nextPerson({ email, name: "Patrick Invited", verified: true });
  const { ctx, page, errors } = await fresh();
  await page.goto(`${BASE}/invite/${invId}`);
  await page.getByRole("button", { name: /I already have one/ }).click();
  await page.waitForURL(/\/login/);
  await page.getByRole("button", { name: "Continue with Microsoft" }).click();
  await page.waitForURL(new RegExp(`/invite/${invId}`), { timeout: 30000 }).catch(() => {});
  check("after Microsoft, a new person comes back to the invitation", page.url().includes(`/invite/${invId}`), page.url());
  const accept = page.getByRole("button", { name: "Accept invitation" });
  check("…which they can accept", await visible(accept));
  await accept.click();
  await page.waitForURL(/\/institution/, { timeout: 30000 }).catch(() => {});
  check("…and they join the school as a teacher", q(`select m.role from memberships m join users u on u.id = m.user_id where u.email = '${email}' and m.institution_id = '${seed.institution.id}'`) === "teacher");
  check("no page errors (invitation)", errors.length === 0, errors.join(" | "));
  await ctx.close();
}

// ---------------------------------------------------------------- names, cancelling, suspended accounts
{
  const email = `ms-name-${stamp}@example.com`;
  await nextPerson({ email, name: "Visit http://evil.example now", verified: true });
  const { ctx, page } = await fresh();
  await microsoft(page);
  check("a name with a web address is replaced, not refused", q(`select name from users where email = '${email}'`) === `ms name ${stamp}`, q(`select name from users where email = '${email}'`));
  await ctx.clearCookies();
  await nextPerson({ email, deny: true });
  await microsoft(page);
  check("cancelling at Microsoft comes back with a plain message", await visible(page.getByText("Sign-in was cancelled")));
  q(`update users set banned = true where email = '${email}'`);
  await nextPerson({ email, name: "x", verified: true });
  await microsoft(page);
  check("a suspended account can't sign in with Microsoft", (await ctx.cookies()).every((c) => !c.name.includes("session_token")));
  q(`update users set banned = false where email = '${email}'`);
  await ctx.close();
}

console.log(`${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
