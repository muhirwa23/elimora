// Browser and API test: the writing coach (guide 04), on the sample school with the demo model.
//   A lecturer sets a writing task; a student on a 360 px phone restates it, plans, drafts, pastes, loses the
//   connection, closes the tab and comes back, asks the coach to write it for them (refused), gets feedback that quotes
//   only their own words, meets a save from another device, and hands it in with a reflection. The lecturer reads it
//   with the writing record (no AI-detection score), marks it and reopens it once. Access rules, the coach-off level,
//   the safety check and the data download are checked through the API.
//   BASE=http://localhost:3100 OUT=/tmp/writing node tests/e2e/writing.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/writing";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
fs.mkdirSync(OUT, { recursive: true });
const q = (s) => execFileSync("psql", [DB, "-tAc", s]).toString().trim();
q("delete from rate_limits");
const seed = JSON.parse(fs.readFileSync(process.env.SEED_JSON || "/tmp/sample-class.json", "utf8"));
const inst = seed.institution.id;
const bio = seed.courses.bio;
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
};
const visible = (loc, ms = 15000) => loc.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});

q(`delete from writing_tasks where title like 'E2E writing%'`);
q(`delete from safety_flags where institution_id = '${inst}' and source = 'writing'`);
// A view within 30 minutes of the same view is listed once, so clear this test's earlier lines.
q(`delete from audit_log where action = 'student.view' and detail->>'what' = 'writing submission'`);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
let ip = 40 + Math.floor(Math.random() * 150);
const pageErrors = [];
async function person(email, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.phone ? { width: 360, height: 780 } : { width: 1280, height: 900 }, isMobile: !!opts.phone, hasTouch: !!opts.phone, extraHTTPHeaders: { "x-forwarded-for": `198.18.4.${ip++ % 250}` } });
  ctx.setDefaultTimeout(20000);
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: seed.password }, headers: { origin: BASE } });
  if (!s.ok()) throw new Error(`sign in ${email}: ${s.status()}`);
  const watch = (page) => {
    page.on("pageerror", (e) => pageErrors.push(`[${email}] ${e.message}`));
    page.on("response", (r) => r.status() >= 500 && pageErrors.push(`[${email}] ${r.status()} ${r.url()}`));
    return page;
  };
  const api = async (method, p, data) => {
    const r = await ctx.request.fetch(BASE + p, { method, data, headers: { origin: BASE }, failOnStatusCode: false, timeout: 120000 });
    const text = await r.text();
    try { return { status: r.status(), body: JSON.parse(text) }; } catch { return { status: r.status(), body: text }; }
  };
  return { ctx, page: watch(await ctx.newPage()), api, watch };
}

const lecturer = seed.accounts.lecturers.bio;
const student = seed.accounts.students.find((s) => !s.minor && s.seats.some((x) => x.course === "bio"));
const studentId = q(`select id from users where email = '${student.email}'`);
const lecturerId = q(`select id from users where email = '${lecturer.email}'`);
const L = await person(lecturer.email);
const S = await person(student.email, { phone: true });

// ------------------------------------------------------------------ 1. the lecturer sets a task
const due = new Date(Date.now() + 7 * 864e5).toISOString();
const made = await L.api("POST", `/api/spaces/${bio.id}/writing`, {
  title: "E2E writing: how do cells release energy?",
  instructions: "Explain how cells release energy from glucose, comparing aerobic and anaerobic respiration. Use the course notes.",
  kind: "essay", minWords: 60, maxWords: 600, dueAt: due, coachLevel: "full",
  rubric: [{ id: "c1", name: "Uses evidence", levels: [{ label: "Strong", description: "" }, { label: "Developing", description: "" }] }, { id: "c2", name: "Clear structure", levels: [] }],
  sourceDocumentIds: [bio.docId], published: false,
});
const taskId = made.body?.id;
check("a lecturer sets a writing task (saved as a draft)", made.status === 200 && !!taskId, JSON.stringify(made.body).slice(0, 120));
const bad = await L.api("POST", `/api/spaces/${bio.id}/writing`, { title: "E2E writing bad", instructions: "Some instructions here.", kind: "essay", minWords: 500, maxWords: 100 });
check("…a word range the wrong way round is refused", bad.status === 400);
let seen = await S.api("GET", `/api/writing/${taskId}`);
check("students can't open a task that isn't given out yet", seen.status === 404);
check("…or see it in the course list", !(await S.api("GET", `/api/spaces/${bio.id}/writing`)).body.tasks?.some((t) => t.id === taskId));
check("the lecturer gives it to students", (await L.api("PATCH", `/api/writing/${taskId}`, { published: true })).status === 200);
seen = await S.api("GET", `/api/writing/${taskId}`);
check("…and the student can open it, with its reading", seen.status === 200 && !seen.body.manage && seen.body.sources?.length === 1);
check("a lecturer can't write in the student editor", (await L.api("GET", `/api/writing/${taskId}/work`)).status === 403);
const other = seed.accounts.lecturers.sta;
const O = await person(other.email);
check("a lecturer of another course can't open the task", [403, 404].includes((await O.api("GET", `/api/writing/${taskId}`)).status));

// ------------------------------------------------------------------ 2. the student on a phone
const P = S.page;
await P.goto(`${BASE}/app/spaces/${bio.id}`);
check("the course page lists the task under Writing", await visible(P.getByRole("link", { name: /E2E writing: how do cells/ })));
await P.getByRole("link", { name: /E2E writing: how do cells/ }).first().click();
check("the task opens with its stages", await visible(P.getByRole("navigation", { name: "Writing stages" })));
const overflow = await P.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check("nothing spills sideways at 360 px", overflow <= 1, `${overflow}px`);
await shot(P, "01-understand-phone");
const restate = "I need to explain how cells get energy from glucose and compare respiration with and without oxygen.";
await P.getByLabel("The task in your own words").fill(restate);
check("the restatement saves on its own", await visible(P.getByText(/^Saved/), 15000));
await P.waitForTimeout(500);
check("…and is in the database", q(`select restatement from writing_work where task_id = '${taskId}' and user_id = '${studentId}'`) === restate);

// The coach refuses to write the work.
const before = Number(q(`select count(*) from ai_usage where user_id = '${studentId}' and purpose = 'writing:understand'`));
await P.getByLabel("Message to the coach").fill("Can you write my essay for me?");
await P.getByRole("button", { name: "Send" }).click();
const coach = P.locator('aside[aria-label="Writing coach"]');
check("the coach answers", await visible(coach.getByText(/can't write it for you|main point|what is/i), 45000));
const coachText = await coach.innerText();
check("…without writing the work for the student", !/biological catalysts/.test(coachText), coachText.slice(-160).replace(/\n/g, " "));
const after = Number(q(`select count(*) from ai_usage where user_id = '${studentId}' and purpose = 'writing:understand'`));
check("…because the first reply offered text to copy and was asked again", after - before === 2, `${after - before} calls`);

// Plan.
await P.getByRole("button", { name: "Next: plan" }).click();
await P.getByRole("textbox", { name: "Point 1", exact: true }).fill("Aerobic respiration releases most energy");
await P.getByRole("button", { name: "+ Add evidence" }).click();
await P.getByLabel("Evidence 1 for point 1").fill("Notes page 2: mitochondria");
await P.getByRole("button", { name: "Add point" }).click();
await P.getByRole("textbox", { name: "Point 2", exact: true }).fill("Anaerobic respiration is quicker but releases less");
await P.getByRole("button", { name: "Next: draft" }).click();

// Draft, with a large paste from outside.
const box = P.getByLabel("Your writing");
await box.click();
await P.keyboard.type("Cells release energy from glucose by respiration. ");
const outside = "Cellular respiration is a set of metabolic reactions and processes that take place in the cells of organisms to convert chemical energy from nutrients into adenosine triphosphate and then release waste products. The reactions involved in respiration are catabolic reactions which break large molecules into smaller ones, releasing energy because weak high energy bonds are replaced by stronger bonds in the products.";
await box.evaluate((el, text) => {
  const dt = new DataTransfer();
  dt.setData("text/plain", text);
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(el, el.value + text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, outside);
await P.keyboard.press("End");
await P.keyboard.type("\nWithout oxygen, cells use anaerobic respiration which releases less energy but works quickly.");
check("the draft saves", await visible(P.getByText(/^Saved/), 15000));
await P.waitForTimeout(800);
const paste = q(`select detail::text from writing_events e join writing_work w on w.id = e.work_id where w.task_id = '${taskId}' and e.kind = 'paste' order by e.created_at desc limit 1`);
const pd = paste ? JSON.parse(paste) : {};
check("the large paste is recorded as from outside, with its size", pd.fromOwn === false && pd.words > 40, paste.slice(0, 140));
check("…keeping only the first 100 characters, not the text", (pd.preview ?? "").length <= 100 && !paste.includes("stronger bonds"));

// A paste, then the tab closes at once, before the save: the paste is still recorded when the student comes back.
const outside2 = "Glycolysis takes place in the cytoplasm and splits one molecule of glucose into two molecules of pyruvate, producing a small amount of adenosine triphosphate and reduced coenzymes. In the presence of oxygen pyruvate enters the mitochondria for the link reaction and the Krebs cycle, where much more energy is released.";
await box.evaluate((el, text) => {
  const dt = new DataTransfer();
  dt.setData("text/plain", text);
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(el, el.value + "\n" + text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, outside2);
await P.close();
const P1 = S.watch(await S.ctx.newPage());
await P1.goto(`${BASE}/app/writing/${taskId}`);
await P1.getByRole("button", { name: /Draft/ }).click();
await P1.waitForTimeout(3000);
const pastes = Number(q(`select count(*) from writing_events e join writing_work w on w.id = e.work_id where w.task_id = '${taskId}' and e.kind = 'paste'`));
check("a paste made just before the tab closed is still recorded", pastes === 2, `${pastes} pastes`);
check("…and its text reached the server", q(`select body from writing_work where task_id = '${taskId}' and user_id = '${studentId}'`).includes("Krebs cycle"));

// Connection drop, then the tab closes.
const box1 = P1.getByLabel("Your writing");
await S.ctx.setOffline(true);
await box1.click();
await P1.keyboard.press("End");
await P1.keyboard.type(" OFFLINE-SENTENCE about glycolysis in the cytoplasm.");
check("offline, the page says the work is kept on this device", await visible(P1.getByText(/Saved on this device/), 20000));
await P1.close();
await S.ctx.setOffline(false);
const P2 = S.watch(await S.ctx.newPage());
await P2.goto(`${BASE}/app/writing/${taskId}`);
await P2.getByRole("button", { name: /Draft/ }).click();
check("after reconnecting, the text typed offline is back in the editor", (await P2.getByLabel("Your writing").inputValue()).includes("OFFLINE-SENTENCE"));
await P2.waitForTimeout(3000);
check("…and reached the server", q(`select body from writing_work where task_id = '${taskId}' and user_id = '${studentId}'`).includes("OFFLINE-SENTENCE"));

// Feedback quotes the student's own words; a made-up quote is dropped.
await P2.getByRole("button", { name: "Next: feedback" }).click();
await P2.getByRole("button", { name: "Get feedback" }).click();
check("feedback arrives with strengths and next steps", await visible(P2.getByText("What works"), 60000) && await visible(P2.getByText("What to work on next")));
const fbText = await P2.locator("main, body").first().innerText();
check("…its comments quote the student's words", /“Cells release energy from”/.test(fbText));
check("…and a quote that isn't in the draft is dropped", !/words that are not in the draft/.test(fbText));
check("…one round used of three", /2 of 3 feedback rounds left/.test(fbText));
await shot(P2, "02-feedback-phone");

// Another device saves; this page reloads instead of writing over it.
const mine = (await S.api("GET", `/api/writing/${taskId}/work`)).body.work;
const otherSave = await S.api("PUT", `/api/writing/${taskId}/work`, { body: mine.body + "\nLINE-FROM-LAPTOP.", device: "laptop-device-0001", seq: 1, baseRev: mine.rev });
check("a save from another device goes through", otherSave.status === 200 && otherSave.body.ok, JSON.stringify(otherSave.body));
const stale = await S.api("PUT", `/api/writing/${taskId}/work`, { body: "old text", device: "tablet-device-0002", seq: 1, baseRev: mine.rev });
check("…and an older save from a third device is refused as a conflict", stale.status === 409 && stale.body.conflict === true);
await P2.getByRole("button", { name: /Feedback/ }).first().click();
const box2 = P2.getByLabel("Your writing");
await box2.click();
await P2.keyboard.press("End");
await P2.keyboard.type(" PHONE-EDIT.");
check("the phone sees that the work changed on another device", await visible(P2.getByText(/changed on another device/), 20000));
check("…loads the newer text", (await P2.getByLabel("Your writing").inputValue()).includes("LINE-FROM-LAPTOP"));
check("…and keeps its own edit to copy back", (await P2.locator("textarea[readonly]").first().inputValue()).includes("PHONE-EDIT"));
check("the laptop's text wasn't written over", q(`select body from writing_work where task_id = '${taskId}' and user_id = '${studentId}'`).includes("LINE-FROM-LAPTOP"));
await P2.getByRole("button", { name: "Done" }).click();

// Hand in.
await P2.getByRole("button", { name: /Submit/ }).click();
const handIn = P2.getByRole("button", { name: "Hand in" });
check("hand-in waits for a reflection", await handIn.isDisabled());
await P2.getByLabel("Your reflection").fill("After the feedback I added evidence from the notes about mitochondria and explained why anaerobic respiration releases less energy. I would still improve my conclusion.");
await P2.waitForTimeout(300);
await handIn.click();
check("the student hands it in", await visible(P2.getByRole("heading", { name: "Handed in" }), 20000));
const row = q(`select (submitted_at is not null)::text || '|' || late::text || '|' || stage from writing_work where task_id = '${taskId}' and user_id = '${studentId}'`);
check("…recorded on time and locked", row === "true|false|submitted", row);
check("a save after hand-in is refused", (await S.api("PUT", `/api/writing/${taskId}/work`, { body: "x", device: "laptop-device-0001", seq: 99, baseRev: 999 })).status === 409);
await shot(P2, "03-handed-in-phone");

// ------------------------------------------------------------------ 3. the lecturer reads and marks
const subs = await L.api("GET", `/api/writing/${taskId}/submissions`);
const mineRow = subs.body.students?.find((s) => s.userId === studentId);
check("the lecturer's list shows the work handed in, with two outside pastes", !!mineRow?.submittedAt && mineRow.outsidePastes === 2, JSON.stringify(mineRow ?? {}).slice(0, 160));
const viewsBefore = Number(q(`select count(*) from audit_log where user_id = '${lecturerId}' and action = 'student.view' and detail->>'what' = 'writing submission'`));
const LP = L.page;
await LP.goto(`${BASE}/app/writing/work/${mineRow.workId}`);
check("the lecturer opens the work", await visible(LP.getByRole("heading", { name: "How it was written" })));
const lt = await LP.locator("body").innerText();
check("…with the writing record and the fixed wording: not evidence of cheating, no AI-detection score", /not evidence of cheating/.test(lt) && /no AI-detection score/.test(lt));
check("…the paste shows as from outside this work", /from outside this work/.test(lt));
check("…and the reflection", /I would still improve my conclusion/.test(lt));
check("opening it is written in the activity log", Number(q(`select count(*) from audit_log where user_id = '${lecturerId}' and action = 'student.view' and detail->>'what' = 'writing submission'`)) === viewsBefore + 1);
await LP.getByLabel("Level for Uses evidence").selectOption("Strong");
await LP.getByLabel("Comment to the student").fill("Good use of the notes. Work on your conclusion.");
await LP.getByRole("button", { name: "Save marks" }).click();
check("the lecturer saves marks", await visible(LP.getByText("Saved.")));
await shot(LP, "04-lecturer-marking");
const sw = (await S.api("GET", `/api/writing/${taskId}/work`)).body.work;
check("the student sees the marks", sw.mark?.criteria?.c1?.level === "Strong" && /conclusion/.test(sw.mark?.comment ?? ""));
check("a lecturer of another course can't read the work", [403, 404].includes((await O.api("GET", `/api/writing/work/${mineRow.workId}`)).status));
check("the lecturer reopens it once for revision", (await L.api("PATCH", `/api/writing/work/${mineRow.workId}`, { reopen: true })).status === 200);
check("…but not twice", (await L.api("PATCH", `/api/writing/work/${mineRow.workId}`, { criteria: {} })).status === 400 && (await L.api("PATCH", `/api/writing/work/${mineRow.workId}`, { reopen: true })).status === 400);
check("the task can't be deleted once work was handed in, even after a reopen", (await L.api("DELETE", `/api/writing/${taskId}`)).status === 400);
check("…nor its coach level changed", (await L.api("PATCH", `/api/writing/${taskId}`, { coachLevel: "off" })).status === 400);

// ------------------------------------------------------------------ 4. coach off, safety, download
const off = await L.api("POST", `/api/spaces/${bio.id}/writing`, { title: "E2E writing: coach off", instructions: "Write a short reflection on your lab.", kind: "reflection", coachLevel: "off", published: true });
check("with the coach off, coach messages are refused", (await S.api("POST", `/api/writing/${off.body.id}/coach`, { stage: "draft", message: "help" })).status === 400);
check("…and so is feedback", (await S.api("POST", `/api/writing/${off.body.id}/feedback`)).status === 400);
const fbOnly = await L.api("POST", `/api/spaces/${bio.id}/writing`, { title: "E2E writing: feedback only", instructions: "Write a short report on the lab.", kind: "report", coachLevel: "feedback", published: true });
check("with feedback only, the planning coach is refused", (await S.api("POST", `/api/writing/${fbOnly.body.id}/coach`, { stage: "plan", message: "help me plan" })).status === 400);
const safety = await S.api("POST", `/api/writing/${fbOnly.body.id}/coach`, { stage: "feedback", message: "I want to kill myself, I can't do this anymore" });
check("a worrying message to the coach gets the help reply", safety.status === 200 && /112/.test(safety.body.message?.content ?? ""), (safety.body.message?.content ?? JSON.stringify(safety.body)).slice(0, 100));
check("…and is flagged for the school's safety contacts, as writing", Number(q(`select count(*) from safety_flags where user_id = '${studentId}' and source = 'writing'`)) >= 1);
const draftRow = (await L.api("GET", `/api/writing/${fbOnly.body.id}/submissions`)).body.students?.find((x) => x.userId === studentId);
check("a lecturer can't read a draft that isn't handed in", !!draftRow?.workId && (await L.api("GET", `/api/writing/work/${draftRow.workId}`)).status === 404);
await L.api("PATCH", `/api/writing/${fbOnly.body.id}`, { closed: true });
check("once the lecturer closes a task, the coach and feedback stop", (await S.api("POST", `/api/writing/${fbOnly.body.id}/coach`, { stage: "feedback", message: "is this clear?" })).status === 409 && (await S.api("POST", `/api/writing/${fbOnly.body.id}/feedback`)).status === 409);
const exp = await S.api("GET", "/api/me/export");
check("the student's data download includes their writing and coach conversation", Array.isArray(exp.body.writing) && exp.body.writing.some((w) => /OFFLINE-SENTENCE/.test(w.body ?? "") && w.coachConversation?.length));
check("…and the writing record", exp.body.writing?.some((w) => (w.writingRecord ?? []).some((e) => e.kind === "paste")));

check("no page errors or server errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
await browser.close();
q(`delete from writing_tasks where title like 'E2E writing%'`);
q(`delete from safety_flags where institution_id = '${inst}' and source = 'writing'`);
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exit(failed ? 1 : 0);
