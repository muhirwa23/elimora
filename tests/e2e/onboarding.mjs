// Browser test: signing up and getting started. The sign-up form has no "how are you joining" options; after the
// email is confirmed, a welcome step asks for an enrollment code (join the organisation) or carries on alone. An
// organisation asks for access on the website, the Algojua team sets it up, and its administrator creates their own
// login from the email and opens the organisation portal. Phone and computer.
//   BASE=http://localhost:3100 OUT=/tmp/onboarding node tests/e2e/onboarding.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium, devices } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/onboarding";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) problems.push(name);
};
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
async function mailLink(to, kind = "verify_email") {
  for (let i = 0; i < 40; i++) {
    const link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where lower(to_email)='${to}' and kind='${kind}' order by created_at desc limit 1`);
    if (link) return link.replace(/^https?:\/\/[^/]+/, BASE);
    await sleep(250);
  }
  throw new Error(`no ${kind} mail for ${to}`);
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
let ipSeq = 70;
async function context(phone) {
  const ctx = await browser.newContext({ ...(phone ? devices["Pixel 7"] : { viewport: { width: 1280, height: 860 } }), extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${ipSeq++}` } });
  ctx.setDefaultTimeout(15000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && errors.push(m.text()));
  return { ctx, page, errors };
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function signUp(page, name, em) {
  await page.goto(`${BASE}/signup`);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(em);
  await page.getByLabel("Password", { exact: false }).first().fill(`Start-${stamp}-ok`);
  await page.getByRole("button", { name: /create my account/i }).click();
  await page.waitForURL(/check-email/);
  await page.goto(await mailLink(em));
}

// An organisation with an enrollment code, as its administrator would make one.
const owner = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.69" } });
const ownerEmail = `ob-owner-${stamp}@example.com`;
await owner.request.post(`${BASE}/api/register`, { data: { mode: "institution", institutionName: `Hillside College ${stamp}`, kind: "university", name: "Ama Owner", email: ownerEmail, password: `Owner-${stamp}-ok` }, headers: { origin: BASE } });
await owner.request.get(await mailLink(ownerEmail), { maxRedirects: 0 });
await owner.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: ownerEmail, password: `Owner-${stamp}-ok` }, headers: { origin: BASE } });
const code = (await (await owner.request.post(`${BASE}/api/institution/codes`, { data: { label: "Year 1" }, headers: { origin: BASE } })).json()).code;

// 1. Phone: sign up, then join with a code.
{
  const { ctx, page, errors } = await context(true);
  await page.goto(`${BASE}/signup`);
  const text = await page.locator("main").innerText();
  check("phone: the sign-up form has no school or sponsor options", !/With my school or university|sponsored programme|How are you joining/i.test(text));
  await page.getByLabel("Password", { exact: false }).first().fill("short");
  check("phone: the password shows how strong it is", /Too short/.test(await page.locator("#password-strength").innerText()));
  await page.getByLabel("Password", { exact: false }).first().fill("Much-better-1");
  check("phone: a good password reads as strong", /Strong|Good/.test(await page.locator("#password-strength").innerText()));
  check("phone: sign-up fits the screen", await fits(page));
  await page.screenshot({ path: path.join(OUT, "01-phone-signup.png"), fullPage: true });
  const em = `ob-code-${stamp}@example.com`;
  await signUp(page, "Keza Student", em);
  const welcome = page.getByTestId("welcome");
  await welcome.waitFor({ timeout: 20000 });
  check("after confirming the email, the welcome step asks about an enrollment code", (await welcome.getAttribute("data-step")) === "choose" && /enrollment code/i.test(await welcome.innerText()));
  check("phone: the welcome step fits the screen", await fits(page));
  await page.screenshot({ path: path.join(OUT, "02-phone-welcome.png"), fullPage: true });
  await page.getByTestId("welcome-has-code").click();
  await page.getByLabel("Enrollment code").fill("NOPE9999");
  check("a wrong code says so", await page.getByText(/couldn't find that code/i).waitFor({ timeout: 8000 }).then(() => true, () => false));
  // The error is on screen by now, so this checks the button after the lookup refused the code, not before it ran.
  check("and the join button stays off", await page.getByRole("button", { name: /^Join/ }).isDisabled());
  await page.getByLabel("Enrollment code").fill("K0M");
  check("a short code keeps the button off and says why", (await page.getByRole("button", { name: /^Join/ }).isDisabled()) && (await page.getByText("Type the full code to continue.").isVisible()));
  check("a code with 0, O, 1, I or L gets a hint", await page.getByText(/Codes don't use 0, O, 1, I or L/).isVisible());
  await page.getByLabel("Enrollment code").fill(code.toLowerCase());
  await page.getByTestId("welcome-code-ok").waitFor({ timeout: 8000 });
  check("a real code shows which organisation it joins", (await page.getByTestId("welcome-code-ok").innerText()).includes(`Hillside College ${stamp}`));
  await page.screenshot({ path: path.join(OUT, "03-phone-code.png"), fullPage: true });
  await page.getByRole("button", { name: new RegExp(`Join Hillside College`) }).click();
  await page.getByTestId("welcome-joined").waitFor({ timeout: 15000 });
  check("joining shows success", /You've joined Hillside College/.test(await page.getByTestId("welcome-joined").innerText()));
  check("the student is now a member of the organisation's plan", q(`select count(*) from memberships m join users u on u.id = m.user_id where u.email='${em}' and m.role='student' and m.status='active'`) === "1");
  check("and getting started is recorded", q(`select onboarded_at is not null from users where email='${em}'`) === "t");
  await page.screenshot({ path: path.join(OUT, "04-phone-joined.png"), fullPage: true });
  check("phone: no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// 2. Computer: sign up and carry on alone.
{
  const { ctx, page, errors } = await context(false);
  const em = `ob-self-${stamp}@example.com`;
  await signUp(page, "Eric Learner", em);
  await page.getByTestId("welcome").waitFor({ timeout: 20000 });
  await page.screenshot({ path: path.join(OUT, "05-welcome.png") });
  await page.getByTestId("welcome-no-code").click();
  const selfText = await page.getByTestId("welcome").innerText();
  check("learning alone explains it in plain words, with no plan or price promised", /material you add yourself/.test(selfText) && !/plan|free/i.test(selfText));
  check("focus moves to the new step's heading", (await page.evaluate(() => document.activeElement?.tagName)) === "H1");
  await page.screenshot({ path: path.join(OUT, "06-self.png") });
  await page.getByTestId("welcome-start-alone").click();
  await page.waitForURL((u) => u.pathname === "/app");
  check("starting alone opens the home page", await page.getByRole("button", { name: /join with a code/i }).first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  check("the home page says nothing about sponsors", !/sponsor/i.test(await page.locator("main").innerText()));
  await page.getByRole("button", { name: /join with a code/i }).first().click();
  check("nor does the Join with a code box", !/sponsor/i.test(await page.getByRole("dialog").innerText()));
  await page.keyboard.press("Escape");
  check("with no organisation membership", q(`select count(*) from memberships m join users u on u.id = m.user_id where u.email='${em}'`) === "0");
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^sign in$/i }).waitFor();
  await sleep(500);
  await page.screenshot({ path: path.join(OUT, "07-login.png") });
  check("no page errors (computer)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// 3. An organisation asks for access (phone), the team sets it up, the administrator signs up and opens the portal.
const buyer = `ob-buyer-${stamp}@example.com`;
{
  const { ctx, page, errors } = await context(true);
  await page.goto(`${BASE}/organisations`);
  await page.getByLabel("Organisation name").fill(`Nyamata Academy ${stamp}`);
  check("the request form has no sponsored programme choice", !/sponsor/i.test((await page.getByLabel("Type of organisation").locator("option").allInnerTexts()).join(" ")));
  await page.getByLabel("Type of organisation").selectOption("school");
  await page.getByLabel("Your name").fill("Jeanne Head");
  await page.getByLabel("Work email").fill(buyer);
  await page.getByLabel(/Students/).fill("320");
  check("phone: the request page fits the screen", await fits(page));
  await page.screenshot({ path: path.join(OUT, "08-phone-request.png"), fullPage: true });
  await page.getByRole("button", { name: "Send request" }).click();
  await page.getByTestId("org-request-sent").waitFor();
  check("the request is received", q(`select status from organisation_requests where email='${buyer}'`) === "open");
  await page.screenshot({ path: path.join(OUT, "09-phone-request-sent.png"), fullPage: true });
  check("no page errors (request)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
{
  const { ctx, page, errors } = await context(false);
  const teamEmail = `ob-team-${stamp}@example.com`;
  await signUp(page, "Algojua Team", teamEmail);
  q(`update users set platform_role = 'platform_admin' where email = '${teamEmail}'`);
  await page.goto(`${BASE}/platform/organisations`);
  const row = page.getByTestId("org-request").filter({ hasText: `Nyamata Academy ${stamp}` });
  await row.waitFor({ timeout: 20000 });
  check("the team sees the request", /about 320 students/.test(await row.innerText()));
  await row.getByRole("button", { name: "Set up" }).click();
  await page.getByLabel("Organisation name").waitFor();
  check("the set-up form is filled from the request", (await page.getByLabel("Organisation name").inputValue()) === `Nyamata Academy ${stamp}` && (await page.getByLabel("Student places").inputValue()) === "320");
  await page.screenshot({ path: path.join(OUT, "10-team-setup.png") });
  await page.getByRole("button", { name: "Set up and invite" }).click();
  await page.getByTestId("org-setup-done").waitFor();
  check("set-up confirms the invitation went out", (await page.getByTestId("org-setup-done").innerText()).includes(buyer));
  await page.screenshot({ path: path.join(OUT, "11-team-done.png") });
  await page.getByTestId("org-setup-done").getByRole("link").click();
  await page.getByTestId("administrator-card").waitFor();
  check("the organisation page shows the administrator hasn't signed up yet", /Waiting for/.test(await page.getByTestId("administrator-card").innerText()));
  check("no page errors (team)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
{
  const { ctx, page, errors } = await context(false);
  await page.goto(await mailLink(buyer, "invitation"));
  check("the invitation leads with creating an account", (await page.getByRole("button", { name: /create an account/i }).innerText()).length > 0);
  await page.getByRole("button", { name: /create an account/i }).click();
  await page.waitForURL(/signup/);
  await page.getByLabel("Your name").fill("Jeanne Head");
  check("sign-up from the invitation reminds them which address to use, without showing all of it", /Use the address your invitation was sent to: ob•+@example\.com/.test(await page.locator("form").innerText()));
  await page.getByLabel("Email").fill(buyer);
  check("and doesn't offer the organisation request box", (await page.getByText(/Request access for your organisation/).count()) === 0);
  await page.getByLabel("Password", { exact: false }).first().fill(`Admin-${stamp}-ok`);
  await page.getByRole("button", { name: /create my account/i }).click();
  await page.waitForURL(/check-email/).catch(async (e) => {
    await page.screenshot({ path: path.join(OUT, "fail-admin-signup.png"), fullPage: true });
    console.log("admin sign-up stuck:", (await page.locator("[role=alert]").allInnerTexts()).join(" | "), page.url());
    throw e;
  });
  await page.goto(await mailLink(buyer));
  await page.waitForURL(/\/invite\//);
  await page.getByRole("button", { name: /accept invitation/i }).waitFor();
  check("the invitation says they'll administer the organisation", /as its administrator/.test(await page.locator("body").innerText()));
  await page.getByRole("button", { name: /accept invitation/i }).click();
  await page.waitForURL(/\/institution/);
  await sleep(1500);
  check("accepting opens the organisation portal", /Nyamata Academy/.test(await page.locator("body").innerText()));
  const portal = await page.locator("main").innerText();
  check("a new organisation sees its first steps and no claims about students it doesn't have", (await page.getByTestId("first-steps").isVisible()) && !/Everyone has been active|Every enrolled student/.test(portal));
  check("they are the organisation's owner", q(`select m.role from memberships m join users u on u.id = m.user_id where u.email='${buyer}'`) === "owner");
  await page.screenshot({ path: path.join(OUT, "12-admin-portal.png") });
  check("no page errors (administrator)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// 4. The team deletes a test organisation; the administrator keeps their account.
{
  const { ctx, page, errors } = await context(false);
  const teamEmail = `ob-team2-${stamp}@example.com`;
  await signUp(page, "Algojua Team Two", teamEmail);
  q(`update users set platform_role = 'platform_admin' where email = '${teamEmail}'`);
  const instId = q(`select id from institutions where name = 'Nyamata Academy ${stamp}'`);
  await page.goto(`${BASE}/platform/institutions/${instId}`);
  await page.getByTestId("delete-organisation").waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Delete organisation" }).click();
  const dialog = page.getByRole("dialog");
  check("deleting asks for the organisation's name", await dialog.getByRole("button", { name: "Delete for good" }).isDisabled());
  await dialog.getByLabel(/Type .* to confirm/).fill(`Nyamata Academy ${stamp}`);
  await page.screenshot({ path: path.join(OUT, "13-team-delete.png") });
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await page.waitForURL((u) => u.pathname === "/platform");
  check("the organisation is gone", q(`select count(*) from institutions where id = '${instId}'`) === "0");
  check("its administrator still has an account", q(`select count(*) from users where email = '${buyer}'`) === "1");
  check("no page errors (delete)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
