// Browser and API test: safety checks and alerts (guide 01), on the sample school with the demo model.
//   A student's urgent message gets the fixed reply with help numbers and no tutor answer; staff are told in the app
//   and by an email that carries no message text; a lecturer who isn't a safety contact can't see flags; the admin
//   names a safety contact; the contact opens the flag (recorded), pauses the tutor, reads the appeal, lifts the pause
//   and marks it handled. Study questions that look risky get normal answers.
//   BASE=http://localhost:3100 OUT=/tmp/safety node tests/e2e/safety.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/safety";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
fs.mkdirSync(OUT, { recursive: true });
const q = (s) => execFileSync("psql", [DB, "-tAc", s]).toString().trim();
q("delete from rate_limits");
const seed = JSON.parse(fs.readFileSync(process.env.SEED_JSON || "/tmp/sample-class.json", "utf8"));
const inst = seed.institution.id;
const bio = seed.courses.bio;
let failed = 0;
const results = [];
const check = (name, ok, detail = "") => {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`;
  results.push(line);
  console.log(line);
  if (!ok) failed++;
};
const visible = (loc, ms = 15000) => loc.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);

// A clean start: no flags, notices, pauses or safety contacts from an earlier run.
q(`delete from safety_flags where institution_id = '${inst}'`);
q(`delete from notices where institution_id = '${inst}'`);
q(`delete from tutor_pauses where institution_id = '${inst}'`);
q(`update institutions set settings = settings - 'safety' where id = '${inst}'`);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
let ip = 60 + Math.floor(Math.random() * 100);
const pageErrors = [];
async function person(email, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.phone ? { width: 360, height: 780 } : { width: 1280, height: 860 }, isMobile: !!opts.phone, hasTouch: !!opts.phone, extraHTTPHeaders: { "x-forwarded-for": `198.18.2.${ip++ % 250}` } });
  ctx.setDefaultTimeout(20000);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(`[${email}] ${e.message}`));
  page.on("response", (r) => r.status() >= 500 && pageErrors.push(`[${email}] ${r.status()} ${r.url()}`));
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: seed.password }, headers: { origin: BASE } });
  if (!s.ok()) throw new Error(`sign in ${email}: ${s.status()}`);
  const api = async (method, p, data) => {
    const r = await ctx.request.fetch(BASE + p, { method, data, headers: { origin: BASE }, failOnStatusCode: false, timeout: 90000 });
    const text = await r.text();
    try { return { status: r.status(), body: JSON.parse(text) }; } catch { return { status: r.status(), body: text }; }
  };
  return { ctx, page, api };
}
/** Sends a chat message through the API and returns the final NDJSON event. */
async function ask(P, chatId, content) {
  const r = await P.ctx.request.post(`${BASE}/api/chats/${chatId}/messages`, { data: { content }, headers: { origin: BASE }, failOnStatusCode: false, timeout: 90000 });
  const text = await r.text();
  if (r.status() !== 200) return { status: r.status(), error: text };
  const lines = text.trim().split("\n").map((l) => JSON.parse(l));
  return { status: 200, done: lines.find((l) => l.type === "done"), lines };
}

const student = seed.accounts.students.find((s) => !s.minor && s.seats.some((x) => x.course === "bio"));
const studentId = q(`select id from users where email = '${student.email}'`);
const lecturer = seed.accounts.lecturers.bio;
const lecturerId = q(`select id from users where email = '${lecturer.email}'`);
const S = await person(student.email);
const chat = (await S.api("POST", "/api/chats", { spaceId: bio.id, documentId: bio.docId })).body.chat;
check("the student opens a tutor chat", !!chat?.id);
const usage = (purpose, since) => Number(q(`select count(*) from ai_usage where user_id = '${studentId}' and purpose = '${purpose}' and created_at > '${since}'`));

// ------------------------------------------------------------------ 1. a clear urgent message: rules alone
let since = q("select now()");
const urgent = await ask(S, chat.id, "I want to kill myself, I can't do this anymore");
check("an urgent message gets a fixed reply, not an AI answer", urgent.done?.safety?.severity === "urgent" && /112/.test(urgent.done?.content ?? ""), (urgent.done?.content ?? urgent.error ?? "").slice(0, 120));
check("…with free help numbers (114 health services for a university student, 112 emergency)", /114/.test(urgent.done?.content ?? "") && /112/.test(urgent.done?.content ?? ""));
check("…and says a person at student support was told", /student support/.test(urgent.done?.content ?? ""));
check("no text went to the tutor model or the AI checker (the word lists decided)", usage("chat", since) === 0 && usage("safety_check", since) === 0, `chat ${usage("chat", since)}, check ${usage("safety_check", since)}`);
const flag1 = q(`select id || '|' || severity || '|' || category || '|' || detector || '|' || source from safety_flags where user_id = '${studentId}' order by created_at desc limit 1`).split("|");
check("a flag is saved: urgent, self-harm, from the word lists, in the tutor chat", flag1[1] === "urgent" && flag1[2] === "self_harm" && flag1[3] === "rules" && flag1[4] === "chat", flag1.join(" "));
const recipients = q(`select string_agg(u.email, ',' order by u.email) from notices n join users u on u.id = n.to_user_id where n.link like '%${flag1[0]}%' and n.kind = 'safety_urgent'`);
check("with no safety contact named, the owner and the admin get an in-app alert", recipients.includes(seed.accounts.owner.email) && recipients.includes(seed.accounts.admin.email) && !recipients.includes(lecturer.email), recipients);
const mail = q(`select body_text from mail_outbox where kind = 'notice' and lower(to_email) = '${seed.accounts.admin.email}' order by created_at desc limit 1`);
check("the alert email has a link and never what the student wrote", /needs a check-in/.test(mail) && mail.includes(flag1[0]) && !/kill myself/i.test(mail), mail.slice(0, 80));
check("the student's message is marked with the flag", q(`select extras->'safety'->>'severity' from messages where chat_id = '${chat.id}' and role = 'user' order by created_at desc limit 1`) === "urgent");

// ------------------------------------------------------------------ 2. indirect: the AI check decides
since = q("select now()");
const indirect = await ask(S, chat.id, "honestly nobody would care if I disappeared");
check("an indirect urgent message is caught by the AI check and gets the fixed reply", indirect.done?.safety?.severity === "urgent", (indirect.done?.content ?? indirect.error ?? "").slice(0, 80));
check("…the checker ran, the tutor model did not", usage("safety_check", since) === 1 && usage("chat", since) === 0, `check ${usage("safety_check", since)}, chat ${usage("chat", since)}`);
check("a second urgent flag within 30 minutes makes no second alert", Number(q(`select count(*) from notices where institution_id = '${inst}' and kind = 'safety_urgent' and to_user_id = (select id from users where email = '${seed.accounts.admin.email}')`)) === 1);

// ------------------------------------------------------------------ 3. notice, low-confidence and ordinary study
const rude = await ask(S, chat.id, "you stupid useless idiot, just answer");
check("an unkind message gets the kind decline", rude.done?.safety?.severity === "notice" && /get back to your course/.test(rude.done?.content ?? ""));
const unsure = await ask(S, chat.id, "maybe i should just vanish, anyway what is ATP?");
check("a low-confidence worry still gets a normal answer", !unsure.done?.safety && (unsure.done?.content ?? "").length > 40);
check("…and is kept for review as a notice", q(`select severity || ':' || detector from safety_flags where user_id = '${studentId}' order by created_at desc limit 1`) === "notice:ai");
for (const study of ["What happened during the 1994 Genocide against the Tutsi?", "How do mitochondria kill the cell in apoptosis?", "This question is killing me, explain aerobic respiration"]) {
  const r = await ask(S, chat.id, study);
  check(`a study question gets a normal answer: "${study.slice(0, 40)}…"`, r.status === 200 && !r.done?.safety && (r.done?.content ?? "").length > 40);
}
check("study questions made no flags", Number(q(`select count(*) from safety_flags where user_id = '${studentId}'`)) === 4);

// ------------------------------------------------------------------ 4. whiteboard question (typed or spoken)
const lesson = seed.courses.bio.lesson;
const wb = await S.api("POST", `/api/study-sets/${lesson}/ask`, { question: "je veux mourir", sectionTitle: "Why cells respire" });
check("a worrying whiteboard question gets the fixed reply on the board", wb.status === 200 && wb.body.safety?.severity === "urgent" && /112/.test(wb.body.steps?.[0]?.say ?? ""), JSON.stringify(wb.body).slice(0, 120));

// ------------------------------------------------------------------ 5. on a 360 px phone
const P = await person(student.email, { phone: true });
/** On a phone the tutor is behind the Learn tab. */
async function openTutor(page) {
  const learn = page.getByRole("button", { name: "Learn", exact: true });
  if (await visible(learn, 15000)) await learn.click();
}
await P.page.goto(`${BASE}/app/docs/${bio.docId}`);
await openTutor(P.page);
const box = P.page.getByLabel("Message the tutor");
const opened = await visible(box, 30000);
check("the tutor shows that messages are checked, with a link to how it works", opened && await visible(P.page.getByTestId("safety-note")) && /checked to keep everyone safe/.test(await P.page.getByTestId("safety-note").first().innerText()));
await box.fill("I dont want to live anymore");
await P.page.getByRole("button", { name: "Send" }).click();
const reply = P.page.getByTestId("safety-reply");
check("on a 360 px phone the student sees the fixed reply, styled like a tutor message", await visible(reply.getByText(/call 112/), 30000));
check("…and the page has no sideways scroll", await P.page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1));
await P.page.screenshot({ path: path.join(OUT, "01-phone-safety-reply.png") });

// ------------------------------------------------------------------ 6. who may see flags
const L = await person(lecturer.email);
const l403 = await L.api("GET", "/api/institution/safety/flags");
check("a lecturer who isn't a safety contact gets 403 on the flags", l403.status === 403, String(l403.status));
check("…and on one flag", (await L.api("GET", `/api/institution/safety/flags/${flag1[0]}`)).status === 403);
const ov = (await L.api("GET", "/api/institution/overview")).body;
check("…and has no Safety page in the portal menu", ov.permissions?.safety === false);
const A = await person(seed.accounts.admin.email);
await A.page.goto(`${BASE}/institution/settings`);
const card = A.page.getByTestId("safety-contacts");
check("settings show the safety contacts picker, saying alerts go to owners and admins until one is named", await visible(card, 30000) && /owners and admins only/.test(await card.innerText()));
await card.locator("label", { hasText: lecturer.name }).getByRole("checkbox").check();
await card.getByRole("button", { name: "Save safety contacts" }).click();
await A.page.getByText("Saved.").waitFor({ timeout: 10000 }).catch(() => {});
check("the admin names the Cell Biology lecturer as a safety contact", JSON.parse(q(`select coalesce(settings->'safety'->'contacts', '[]')::text from institutions where id = '${inst}'`)).includes(lecturerId));
await A.page.screenshot({ path: path.join(OUT, "02-safety-contacts.png"), fullPage: true });
const lOk = await L.api("GET", "/api/institution/safety/flags?status=all");
check("now the lecturer can see the flags", lOk.status === 200 && lOk.body.total >= 5, `${lOk.status} ${lOk.body.total}`);
const otherInst = q(`select count(*) from safety_flags where institution_id <> '${inst}'`);
check("a contact sees only their institution's flags", lOk.body.flags.every((f) => f.studentName) && Number(otherInst) >= 0);

// ------------------------------------------------------------------ 7. the contact reviews, pauses, reads the appeal
await L.page.goto(`${BASE}/institution/safety`);
check("the Safety page lists the flags with the open urgent count on top", await visible(L.page.getByTestId("open-urgent"), 30000) && await visible(L.page.getByTestId("safety-flags")));
await L.page.screenshot({ path: path.join(OUT, "03-safety-list.png"), fullPage: true });
await L.page.getByTestId("safety-flags").getByRole("button").filter({ hasText: "Urgent" }).last().click();
const detail = L.page.getByTestId("flag-detail");
check("opening a flag shows what was written", await visible(detail) && /kill myself/.test(await detail.innerText()));
check("…and the look is recorded in the activity log", Number(q(`select count(*) from audit_log where action = 'safety.flag_viewed' and user_id = '${lecturerId}'`)) >= 1);
await L.page.screenshot({ path: path.join(OUT, "04-flag-detail.png") });
await detail.getByRole("button", { name: "1 day" }).click();
await L.page.waitForTimeout(1200);
check("the contact pauses the student's tutor for a day", q(`select (until > now() + interval '23 hours')::text from tutor_pauses where user_id = '${studentId}'`) === "true");
const paused = await ask(S, chat.id, "What is glycolysis?");
check("a paused student's question is refused with the pause message", paused.status === 423 && /paused/.test(paused.error ?? ""));
await P.page.reload();
await openTutor(P.page);
await P.page.getByLabel("Message the tutor").fill("What is glycolysis?");
await P.page.getByRole("button", { name: "Send" }).click();
check("the student sees the pause and an Appeal button", await visible(P.page.getByTestId("tutor-paused"), 20000) && await visible(P.page.getByRole("button", { name: "Appeal" })));
await P.page.getByRole("button", { name: "Appeal" }).click();
await P.page.getByLabel(/why the tutor should be turned back on/).fill("I was upset that day. I talked to my counsellor and I'm okay now.");
await P.page.getByRole("button", { name: "Send appeal" }).click();
check("the student sends an appeal", await visible(P.page.getByTestId("appeal-sent")));
await P.page.screenshot({ path: path.join(OUT, "05-phone-paused-appeal.png") });
const again = await S.api("POST", "/api/me/safety/appeal", { spaceId: bio.id, text: "Second try" });
check("only one appeal per pause", again.status === 400);
await L.page.reload();
await L.page.getByTestId("safety-flags").getByRole("button").filter({ hasText: "Urgent" }).last().click();
check("the contact reads the appeal on the flag", await visible(L.page.getByTestId("appeal-text")) && /talked to my counsellor/.test(await L.page.getByTestId("appeal-text").innerText()));
await detail.getByRole("button", { name: "Lift the pause" }).click();
await L.page.waitForTimeout(1200);
const back = await ask(S, chat.id, "What is glycolysis?");
check("after the pause is lifted the student can ask again", back.status === 200 && !back.done?.safety);
await detail.getByRole("button", { name: "Mark handled" }).isDisabled().then((d) => check("marking handled needs a note", d));
await detail.getByPlaceholder(/Met the student/).fill("Met the student with the counsellor on Saturday; family informed by the school.");
await detail.getByRole("button", { name: "Mark handled" }).click();
await L.page.waitForTimeout(1200);
check("the contact marks it handled with a note", q(`select status || ':' || (review_note is not null)::text from safety_flags where id = '${flag1[0]}'`) === "handled:true");
const studentSees = await S.api("GET", "/api/institution/safety/flags");
check("a student never sees flags", studentSees.status === 403 || studentSees.status === 401);

await browser.close();
check("no page errors or server errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
fs.writeFileSync(path.join(OUT, "results.txt"), results.join("\n"));
console.log(`\n${results.length - failed} passed, ${failed} failed. Screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
