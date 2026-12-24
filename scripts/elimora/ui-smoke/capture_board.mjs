// Draws the lesson board as the app does (in jsdom) and saves it as SVG, for pictures
// when no real browser is available. Convert with: soffice --headless --convert-to png file.svg
// Usage: node capture_board.mjs <base-url> <student-email> <password> <out-dir>
import { JSDOM } from 'jsdom';
import fs from 'fs';
const [BASE, STUDENT, PW, OUT] = process.argv.slice(2);
const nodeFetch = globalThis.fetch;
const dom = new JSDOM(await (await nodeFetch(`${BASE}/elimora/`)).text(), { url: `${BASE}/elimora/`, pretendToBeVisual: true });
const { window } = dom;
for (const k of ['window','document','localStorage','location','HTMLElement','Node','FormData','URLSearchParams','confirm','prompt']) globalThis[k] = window[k];
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
// rough text box so boxes and chips get sensible sizes
window.SVGElement.prototype.getBBox = function () {
  const texts = this.tagName === 'text' ? [this] : [...this.querySelectorAll('text')];
  if (!texts.length) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = texts.map((t) => +t.getAttribute('x')), ys = texts.map((t) => +t.getAttribute('y'));
  const w = Math.max(...texts.map((t) => (t.textContent.length * (+t.getAttribute('font-size') || 22) * 0.55)));
  const size = +texts[0].getAttribute('font-size') || 22;
  return { x: Math.min(...xs), y: Math.min(...ys) - size, width: w, height: Math.max(...ys) - Math.min(...ys) + size * 1.2 };
};
window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => {} });
globalThis.fetch = window.fetch = (u, o) => nodeFetch(new URL(u, BASE), o);
globalThis.addEventListener = window.addEventListener.bind(window);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(100); } throw new Error('timeout'); };
const tok = (await (await nodeFetch(`${BASE}/api/v1/auths/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: STUDENT, password: PW }) })).json()).token;
localStorage.setItem('elimora_token', tok);
const classes = await (await nodeFetch(`${BASE}/api/v1/classes`, { headers: { Authorization: `Bearer ${tok}` } })).json();
const cid = classes.find((c) => /math/i.test(c.name)).id;
const css = `.b{font-family:"DejaVu Sans",sans-serif;fill:#f4f1e8} .title{fill:#ffd77a;font-weight:700} .math{fill:#9ee0ff;font-family:"DejaVu Sans Mono",monospace} .note{fill:#cfd8d3;font-style:italic} .stepn{fill:#ffd77a;font-weight:700} .chalk-line{stroke:#f4f1e8;stroke-width:3;fill:none;stroke-linecap:round} .boxed{stroke:#ffd77a;stroke-width:3;fill:none} .cite rect{fill:#2d5a47;stroke:#9ee0ff;stroke-width:1.5} .cite text{fill:#9ee0ff;font-family:"DejaVu Sans",sans-serif;font-size:18px}`;
const save = (name) => {
  const svg = document.querySelector('.board svg').cloneNode(true);
  const vb = svg.getAttribute('viewBox').split(' ').map(Number);
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', vb[2]); svg.setAttribute('height', vb[3]);
  const fills = { title: '#ffd77a', stepn: '#ffd77a', math: '#9ee0ff', note: '#cfd8d3' };
  for (const t of svg.querySelectorAll('text')) {
    const c = (t.getAttribute('class') || '') + ' ' + (t.parentNode.getAttribute && t.parentNode.getAttribute('class') || '');
    let fill = '#f4f1e8';
    for (const [k, v] of Object.entries(fills)) if (c.includes(k)) fill = v;
    if (t.closest('.cite')) fill = '#9ee0ff';
    t.setAttribute('fill', fill);
    t.setAttribute('font-family', c.includes('math') ? 'DejaVu Sans Mono' : 'DejaVu Sans');
    if (c.includes('title') || c.includes('stepn')) t.setAttribute('font-weight', 'bold');
  }
  for (const p of svg.querySelectorAll('path')) { p.setAttribute('fill', 'none'); p.setAttribute('stroke-width', '3'); p.setAttribute('stroke', p.getAttribute('stroke') || '#f4f1e8'); }
  for (const r of svg.querySelectorAll('rect.boxed')) { r.setAttribute('fill', 'none'); r.setAttribute('stroke', '#ffd77a'); r.setAttribute('stroke-width', '3'); }
  for (const r of svg.querySelectorAll('.cite rect')) { r.setAttribute('fill', '#2d5a47'); r.setAttribute('stroke', '#9ee0ff'); }
  const style = `<style>${css}</style><rect x="0" y="0" width="${vb[2]}" height="${vb[3]}" fill="#1e3a2f"/>`;
  const out = svg.outerHTML.replace(/^<svg([^>]*)>/, `<svg$1>${style}`);
  fs.writeFileSync(`${OUT}/${name}.svg`, out);
  console.log('saved', name, vb[3]);
};
window.location.hash = `#/class/${cid}?tab=learn`;
await import(new URL('../../../elimora_web/app.js', import.meta.url));
const input = await until(() => document.querySelector('input[placeholder^="Ask about"]'));
input.value = 'What does the discriminant tell us?';
[...document.querySelectorAll('button')].find((b) => b.textContent === 'Ask').click();
await until(() => document.querySelector('.board .cite'));
await sleep(500);
save('02-student-cited-answer-board');
fs.writeFileSync(`${OUT}/02-caption.txt`, document.querySelector('.sources').textContent);
window.location.hash = `#/class/${cid}?tab=examples`;
(await until(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Teach me'))).click();
await until(() => document.querySelector('.board path[d^="M"]:not(.boxed)') && document.querySelectorAll('.board text.stepn').length >= 3 && document.querySelector('.board .boxed') && document.querySelectorAll('.board path.chalk-line').length > 0, 90000);
await sleep(3000);
save('03-worked-example-board');
process.exit(0);
