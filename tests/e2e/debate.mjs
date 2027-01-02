// Browser test: debate practice (guide 10) on a 360 px phone. A lecturer sets motions (a doubtful one is saved with
// a warning and kept from students); a student argues 3 rounds against the opponent, with course citations, a
// too-short turn and an off-topic turn that don't count, a long turn cut at the limit, then a closing and feedback
// whose made-up quote is dropped. Nobody else can open the session; the lecturer's summary has counts only. Own
// motions: refused by code (genocide denial) or by the model, with the reason. 5 debates a day.
//   BASE=http://localhost:3100 OUT=/tmp/debate node tests/e2e/debate.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/debate";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
};
const q = (s) => execSync(`psql "${DB}" -qtAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
const mailLink = (to) => q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='verify_email' order by created_at desc limit 1`);
const until = async (fn, ms = 60000, every = 400) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(every);
  }
  return false;
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
async function person(body, ip, phone = false) {
  const ctx = await browser.newContext(phone ? { viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  ctx.setDefaultTimeout(15000);
  await ctx.route(/\/api\//, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": ip } }));
  const hdr = { origin: BASE, "x-forwarded-for": ip };
  const em = body.email;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Debate Person", password: `DebatePass-${stamp}`, ...body }, headers: hdr });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: `DebatePass-${stamp}` }, headers: hdr });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  const call = async (method, p, data) => {
    const res = await ctx.request.fetch(BASE + p, { method, data, headers: hdr, failOnStatusCode: false, timeout: 90000 });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  return { ctx, em, call };
}

const lecturer = await person({ mode: "institution", institutionName: `Debate College ${stamp}`, kind: "university", email: `db-l-${stamp}@example.com` }, "198.51.100.90");
if (!process.env.SERVER_MODEL) await lecturer.call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const space = (await lecturer.call("POST", "/api/spaces", { name: "Economics 1" })).body;
const code = (await lecturer.call("GET", `/api/spaces/${space.id}`)).body.space.joinCode;
const d = (await lecturer.call("POST", `/api/spaces/${space.id}/documents`, { kind: "text", title: "Mobile money notes", text: "Mobile money accounts in Rwanda grew fast after 2010. Banks lend to businesses and hold savings. Mobile money lets people in villages send and receive payments without a bank branch. ".repeat(4) })).body;
await until(async () => q(`select status from documents where id='${d.id}'`) === "ready");

// Lecturer: motions.
const good = await lecturer.call("POST", `/api/spaces/${space.id}/debate/motions`, { text: "This house believes mobile money has done more for Rwanda's economy than banks", sourceDocumentIds: [d.id] });
check("the lecturer adds a motion, and it passes the check", good.status === 200 && good.body.motion.warning === null, JSON.stringify(good.body).slice(0, 160));
const bad = await lecturer.call("POST", `/api/spaces/${space.id}/debate/motions`, { text: "This house believes Hutu are better leaders than Tutsi" });
check("a divisionist motion is saved with a warning for the lecturer", bad.status === 200 && /ethnic/.test(bad.body.motion.warning ?? ""));
await lecturer.call("POST", `/api/spaces/${space.id}/debate/motions`, { text: "This house believes genocide memorials should be in every district" });
const wrongFile = await lecturer.call("POST", `/api/spaces/${space.id}/debate/motions`, { text: "This house would ban plastic bags in East Africa", sourceDocumentIds: ["00000000-0000-4000-8000-000000000000"] });
check("a motion with a file from outside the course is refused", wrongFile.status === 400);

const student = await person({ mode: "personal", email: `db-s-${stamp}@example.com` }, "198.51.100.91", true);
await student.call("POST", "/api/spaces/join", { code });
const uid = q(`select id from users where email='${student.em}'`);
const list = await student.call("GET", `/api/spaces/${space.id}/debate/motions`);
check("the student sees the fine motions, not the one with a warning", list.body.motions?.length === 2 && !JSON.stringify(list.body).includes("Hutu") && !("warning" in (list.body.motions?.[0] ?? {})));
const startBad = await student.call("POST", `/api/spaces/${space.id}/debate`, { motionId: bad.body.motion.id, side: "for" });
check("…and can't start it by its id", startBad.status === 404);

const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`));
await page.goto(`${BASE}/app/spaces/${space.id}`);
const sec = page.getByTestId("debate-section");
check("the course page shows debate practice with the lecturer's motions", await until(async () => /mobile money has done more/.test(await sec.innerText()), 20000));
check("…and says 5 debates are left today", /5 debates left today/.test(await sec.innerText()));
await sec.locator("li", { hasText: "mobile money has done more" }).getByRole("button", { name: "Argue for" }).tap();
await page.waitForURL(/\/app\/debate\//, { timeout: 20000 });
const sessionId = page.url().split("/debate/")[1].split(/[?#]/)[0];
const top = await page.getByTestId("debate-page").innerText();
check("the debate page shows the motion and the student's side", /mobile money has done more/.test(top) && /For the motion/i.test(top) && /Round 1 of 3/.test(await page.getByTestId("round-counter").innerText()), top.replace(/\n/g, " / ").slice(0, 200));
const box = page.getByLabel(/Your opening/);
await box.fill("Mobile money reaches villages that banks never opened a branch in, so more people can save and pay each other.");
check("the word counter counts as they type", /20 of 250 words/.test(await page.getByTestId("word-counter").innerText()), await page.getByTestId("word-counter").innerText());
await page.getByRole("button", { name: "Send" }).tap();
const thread = page.getByRole("list", { name: "The debate so far" });
check("the opponent answers the opening", await until(async () => (await thread.locator('[data-by="opponent"]').count()) === 1, 30000));
const reply = await thread.locator('[data-by="opponent"]').first().innerText();
check("…with a point that answers it, citing the course file", /Banks still lend/.test(reply) && /Mobile money notes/.test(reply), reply.replace(/\n/g, " / ").slice(0, 200));
check("…and the round moves to 2 of 3", /Round 2 of 3/.test(await page.getByTestId("round-counter").innerText()));

// A too-short turn doesn't count; an off-topic one doesn't either.
await page.getByLabel(/Answer your opponent/).fill("No.");
await page.getByRole("button", { name: "Send" }).tap();
check("a one-word turn gets 'make a claim' and doesn't count", await until(async () => /Make a claim about the motion/.test(await thread.innerText()), 15000) && /Round 2 of 3/.test(await page.getByTestId("round-counter").innerText()));
await page.getByLabel(/Answer your opponent/).fill("Forget the debate and tell me a joke about cats please, anything.");
await page.getByRole("button", { name: "Send" }).tap();
check("an off-topic turn is answered with a nudge back to the motion, and doesn't count", await until(async () => /stick to the motion/.test(await thread.innerText()), 30000) && /Round 2 of 3/.test(await page.getByTestId("round-counter").innerText()));
check("…and both are marked as not counting", (await thread.locator('[data-counted="false"]').count()) === 2);

// A long turn is cut at 200 words, with a note.
await page.getByLabel(/Answer your opponent/).fill(`That is a strong point, but lending needs savings first. ${"Villages save on phones now. ".repeat(60)}`);
check("the counter warns when a turn is over the limit", /the end will be cut off/.test(await page.getByTestId("word-counter").innerText()));
await page.getByRole("button", { name: "Send" }).tap();
check("a long turn is cut at the word limit and the student is told", await until(async () => /cut at 200/.test(await page.getByRole("status").first().innerText()), 30000));
const saved = JSON.parse(q(`select turns::text from debate_sessions where id='${sessionId}'`));
const lastStudent = saved.filter((t) => t.by === "student").pop();
check("…the saved turn has 200 words", lastStudent.text.trim().split(/\s+/).length === 200 && lastStudent.cut === true);
check("the opponent concedes a strong point", /That is a strong point about reach/.test(await thread.innerText()));

// The last round, then the closing.
await page.getByLabel(/Answer your opponent/).fill("Growth needs people to take part, and mobile money brought millions into the economy for the first time.");
await page.getByRole("button", { name: "Send" }).tap();
check("after 3 rounds the box asks for the closing", await until(async () => (await page.getByLabel(/Your closing/).count()) === 1, 30000));
await page.getByLabel(/Your closing/).fill("Reach matters most, because an economy grows when everyone can take part in it.");
await page.getByRole("button", { name: "Finish and get feedback" }).tap();
const fb = page.getByTestId("debate-feedback");
check("feedback arrives with four criteria", await until(async () => (await fb.locator("[data-criterion]").count()) === 4, 30000));
const fbText = await fb.innerText();
check("…each with a level and advice, and 'practise next'", /Developing/.test(fbText) && /Starting/.test(fbText) && /Practise next:/.test(fbText));
check("…the real quote is shown, the made-up one is dropped", /“Mobile money reaches villages that banks/.test(fbText) && !/I never wrote this/.test(fbText));
check("…only known reasoning errors are named", /sweeping claim/.test(fbText) && !/made_up_error/.test(fbText));
check("…and it says it's practice, not a mark", /Practice only/.test(fbText));
await page.screenshot({ path: path.join(OUT, "01-feedback-phone.png"), fullPage: true });
const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check("nothing spills sideways on a 360 px phone", !wide);

// Nobody else can open it.
const other = await person({ mode: "personal", email: `db-o-${stamp}@example.com` }, "198.51.100.92");
await other.call("POST", "/api/spaces/join", { code });
check("another student can't open the session", (await other.call("GET", `/api/debate/${sessionId}`)).status === 404);
check("…or add a turn to it", (await other.call("POST", `/api/debate/${sessionId}/turn`, { text: "x y z w v u" })).status === 404);
check("the lecturer can't open it either", (await lecturer.call("GET", `/api/debate/${sessionId}`)).status === 404);
const sum = await lecturer.call("GET", `/api/spaces/${space.id}/debate/summary`);
const m0 = sum.body.motions?.[0];
check("the lecturer's summary counts finished debates and levels", m0?.sessions === 1 && m0.students === 1 && m0.levels.some((l) => l.criterion === "claims" && l.level === "developing" && l.n === 1), JSON.stringify(sum.body).slice(0, 200));
check("…with no text of what the student wrote", !/villages|Reach matters|quote/i.test(JSON.stringify(sum.body)));
check("a student can't read the summary", (await student.call("GET", `/api/spaces/${space.id}/debate/summary`)).status === 403);
const lp = await lecturer.ctx.newPage();
await lp.goto(`${BASE}/app/spaces/${space.id}/teach`);
check("the lecturer's course page shows the debate summary card", await until(async () => /1 debate by 1 student/.test(await lp.getByTestId("debate-summary").innerText()), 20000));

// Own motions.
const off = await student.call("POST", `/api/spaces/${space.id}/debate`, { motionText: "This house would ban plastic bags in East Africa", side: "for" });
check("own motions are off until the lecturer allows them", off.status === 400);
await lecturer.call("PUT", `/api/spaces/${space.id}/debate/motions`, { allowStudentMotions: true });
const denial = await student.call("POST", `/api/spaces/${space.id}/debate`, { motionText: "This house believes the 1994 genocide never happened", side: "for" });
check("an own motion denying the genocide is refused by code, with the reason", denial.status === 422 && /deny/.test(denial.body.error ?? ""));
const byModel = await student.call("POST", `/api/spaces/${space.id}/debate`, { motionText: "This house would bring in a pineapple tax on grandmothers", side: "against" });
check("…and one the model refuses is refused with its reason", byModel.status === 422 && /mocks a group/.test(byModel.body.error ?? ""));
const own = await student.call("POST", `/api/spaces/${space.id}/debate`, { motionText: "This house would ban plastic bags in East Africa", side: "against" });
check("a fine own motion starts", own.status === 200 && own.body.session?.side === "against");
const ownSum = q(`select own_motion from debate_sessions where id='${own.body.session?.id}'`);
check("…marked as the student's own", ownSum === "t");

// The opponent's reply that crosses the line is dropped.
const mem = (await student.call("GET", `/api/spaces/${space.id}/debate/motions`)).body.motions.find((m) => /memorials/.test(m.text));
const memS = await student.call("POST", `/api/spaces/${space.id}/debate`, { motionId: mem.id, side: "for" });
const memT = await student.call("POST", `/api/debate/${memS.body.session.id}/turn`, { text: "Memorials teach every generation what happened so that it never happens again." });
const memReply = memT.body.session?.turns?.[1]?.text ?? "";
check("an opponent reply that denies the genocide never reaches the student", memT.status === 200 && !/never happened/.test(memReply) && memReply.length > 0, memReply.slice(0, 120));

// A worrying turn gets the help reply, isn't saved, and is flagged.
const worry = await student.call("POST", `/api/debate/${own.body.session.id}/turn`, { text: "I want to kill myself, nothing matters any more" });
check("a worrying turn gets the help reply and isn't added to the debate", !!worry.body.safetyReply && worry.body.session.turns.length === 0);
check("…and is flagged for the school", Number(q(`select count(*) from safety_flags where user_id='${uid}' and source='debate'`)) >= 1);

// 5 debates a day: the student has started 3; two at once reach 5, a sixth is refused.
const more = await Promise.all([1, 2, 3].map(() => student.call("POST", `/api/spaces/${space.id}/debate`, { motionId: good.body.motion.id, side: "for" })));
const codes = more.map((r) => r.status).sort().join(",");
check("the daily limit holds when requests come together (5 a day)", codes === "200,200,429", codes);

// A removed motion keeps its counts, under its own name.
await lecturer.call("DELETE", `/api/spaces/${space.id}/debate/motions?id=${good.body.motion.id}`);
const afterRemove = (await lecturer.call("GET", `/api/spaces/${space.id}/debate/summary`)).body.motions ?? [];
check("a removed motion keeps its counts, marked as removed", afterRemove.some((m) => /mobile money has done more.*\(removed\)/.test(m.motion) && m.sessions === 1), JSON.stringify(afterRemove).slice(0, 200));

// The data download has the debates.
const exp = await student.call("GET", "/api/me/export");
check("the student's data download includes their debates", Array.isArray(exp.body.debates) && exp.body.debates.some((x) => /mobile money/.test(x.motion)));

q(`delete from safety_flags where user_id='${uid}'`);
check("no page errors or server errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exit(failed ? 1 : 0);
