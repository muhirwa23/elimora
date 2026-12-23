// UI smoke test for elimora_web with jsdom (no real browser available here).
// Usage: node smoke.mjs <base-url> <student-email> <teacher-email> <password>
// Needs `npm install jsdom@24` in this folder or a parent. What it can't check:
// real layout, fonts, speech output and touch input; those need a phone test.
import { JSDOM } from 'jsdom';

const [BASE, STUDENT, TEACHER, PW] = process.argv.slice(2);
const dom = new JSDOM(await (await globalThis.fetch(`${BASE}/elimora/`)).text(), { url: `${BASE}/elimora/`, pretendToBeVisual: true });
const { window } = dom;
for (const k of ['window', 'document', 'localStorage', 'location', 'HTMLElement', 'Node', 'FormData', 'URLSearchParams', 'confirm', 'prompt']) globalThis[k] = window[k];
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
window.SVGElement.prototype.getBBox = function () { return { x: 20, y: 20, width: 200, height: 30 }; };
window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => {} });
const nodeFetch = globalThis.fetch;
globalThis.fetch = window.fetch = (u, o) => nodeFetch(new URL(u, BASE), o);
globalThis.addEventListener = window.addEventListener.bind(window);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(100); } throw new Error('timeout waiting'); };
const token = async (email) => (await (await fetch(`${BASE}/api/v1/auths/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) })).json()).token;
const results = [];
const check = (name, ok) => { results.push([ok ? 'ok' : 'FAIL', name]); };

// Student
localStorage.setItem('elimora_token', await token(STUDENT));
const classes = await (await fetch(`${BASE}/api/v1/classes`, { headers: { Authorization: `Bearer ${localStorage.getItem('elimora_token')}` } })).json();
const cid = (classes.find((c) => /math/i.test(c.name)) || classes[0]).id;
window.location.hash = `#/class/${cid}?tab=learn`;
await import(new URL('../../../elimora_web/app.js', import.meta.url));
const input = await until(() => document.querySelector('input[placeholder^="Ask about"]'));
check('student sees the ask box', !!input);
input.value = 'What does the discriminant tell us?';
[...document.querySelectorAll('button')].find((b) => b.textContent === 'Ask').click();
await until(() => document.querySelector('.sources a'));
check('citation link shows the page', /page 7/.test(document.querySelector('.sources a').textContent));
await until(() => document.querySelectorAll('.board text').length >= 4, 30000);
check('board draws the lesson', document.querySelector('.board text.title')?.textContent.length > 5);
check('board shows a source chip', !!(await until(() => document.querySelector('.board .cite'), 60000)));
check('caption carries the spoken words', document.querySelector('.caption').textContent.length > 10);
document.querySelector('.sources a').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await until(() => !document.getElementById('modal').classList.contains('hidden'));
check('source opens the page text with the quote marked', /page 7 of 8/.test(document.querySelector('.modal-body h2').textContent) && !!document.querySelector('.modal-body mark'));

window.location.hash = `#/class/${cid}?tab=examples`;
const teach = await until(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Teach me'));
teach.click();
await until(() => [...document.querySelectorAll('.board text.stepn')].length >= 3, 40000);
check('worked example writes steps 1-3', [...document.querySelectorAll('.board text.stepn')].map((t) => t.textContent).join(' ') === '1. 2. 3.');
check('graph tool card appears', !!document.querySelector('.toolcard canvas'));

window.location.hash = `#/class/${cid}?tab=progress`;
await until(() => document.querySelector('.card h2')?.textContent === 'My progress by topic');
check('progress page lists topics', document.querySelectorAll('.list li').length >= 1);

// Teacher
localStorage.setItem('elimora_token', await token(TEACHER));
window.location.hash = `#/class/${cid}?tab=materials`;
await until(() => [...document.querySelectorAll('.pill')].some((p) => p.textContent === 'ready'));
check('teacher sees the material as ready', true);
window.location.hash = `#/class/${cid}?tab=dashboard`;
await until(() => document.querySelector('.stats'));
check('teacher dashboard renders numbers', document.querySelectorAll('.stat').length === 5);

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] !== 'ok').length;
console.log(failed ? `${failed} FAILED` : `all ${results.length} UI checks passed`);
process.exit(failed ? 1 : 0);
