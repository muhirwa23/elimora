// Elimora web client: no build step, no dependencies. Talks to /api/v1.
import { Board, Avatar, LessonPlayer, compileFn, graphWindow } from './board.js';

const app = document.getElementById('app');
const modal = document.getElementById('modal');
const API = '/api/v1';
let me = null;

// ── helpers ──────────────────────────────────────────────────────────────────
const h = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : String(kid));
  return n;
};
const token = () => localStorage.getItem('elimora_token');

async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (token()) headers.Authorization = `Bearer ${token()}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch((path.startsWith('/auths') ? '' : API) + path, { method, headers, body: form || (body && JSON.stringify(body)) });
  if (res.status === 401) { localStorage.removeItem('elimora_token'); route(); throw new Error('Please sign in again.'); }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const d = data?.detail;
    throw new Error(Array.isArray(d) ? d.map((e) => e.msg).join('; ') : d || `Error ${res.status}`);
  }
  return data;
}

function errorBox() { return h('div', { class: 'error', role: 'alert' }); }
async function guard(box, fn) { box.textContent = ''; try { return await fn(); } catch (e) { box.textContent = e.message; } }
function openModal(...content) { const b = modal.querySelector('.modal-body'); b.replaceChildren(...content); modal.classList.remove('hidden'); }
modal.querySelector('.close').onclick = () => modal.classList.add('hidden');
modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
document.getElementById('logout').onclick = () => { localStorage.removeItem('elimora_token'); me = null; location.hash = '#/'; route(); };
const inviteLink = (inv) => `${location.origin}/elimora/#/join?invite=${encodeURIComponent(inv.invite)}`;
const statusPill = (s) => h('span', { class: `pill ${s === 'ready' || s === 'approved' ? 'ok' : s === 'failed' || s === 'rejected' ? 'bad' : 'warn'}` }, s);

// ── routing ──────────────────────────────────────────────────────────────────
window.addEventListener('hashchange', route);
async function route() {
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query || '');
  document.getElementById('logout').classList.toggle('hidden', !token());
  if (path === '/join') return viewJoin(params.get('invite') || '');
  if (!token()) return viewLogin();
  try { me = await api('/me'); } catch { return viewLogin(); }
  document.getElementById('who').textContent = `${me.name} · ${me.role.replace('_', ' ')}${me.school ? ' · ' + me.school.name : ''}`;
  const m = path.match(/^\/class\/([\w-]+)/);
  if (m) return viewClass(m[1], params.get('tab'));
  return viewHome();
}

// ── sign in / join ───────────────────────────────────────────────────────────
function viewLogin() {
  document.getElementById('who').textContent = '';
  const err = errorBox();
  const email = h('input', { type: 'email', autocomplete: 'username', required: true });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const demoBox = h('div', { class: 'demo hidden' });
  app.replaceChildren(h('div', { class: 'card' },
    h('h1', {}, 'Sign in to Elimora'),
    h('form', { onsubmit: (e) => { e.preventDefault(); guard(err, async () => {
      const r = await api('/auths/signin', { method: 'POST', body: { email: email.value, password: pw.value } });
      localStorage.setItem('elimora_token', r.token); location.hash = '#/'; route();
    }); } },
      h('label', {}, 'Email'), email, h('label', {}, 'Password'), pw, err,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Sign in'))),
    h('p', { class: 'muted small' }, 'New here? Open the invite link your school or teacher sent you.'),
    demoBox));
  // Demo deployments expose /api/v1/demo-info; elsewhere it 404s and nothing shows.
  fetch(`${API}/demo-info`).then((r) => (r.ok ? r.json() : null)).then((info) => {
    if (!info?.demo) return;
    demoBox.replaceChildren(
      h('h2', {}, 'Try the demo'),
      h('p', { class: 'small muted' }, `${info.note} Password for both: ${info.password}`),
      h('div', { class: 'row' }, ...info.accounts.map((a) => h('button', { class: 'btn', type: 'button', onclick: () => guard(err, async () => {
        const r = await api('/auths/signin', { method: 'POST', body: { email: a.email, password: info.password } });
        localStorage.setItem('elimora_token', r.token); location.hash = '#/'; route();
      }) }, `Sign in as ${a.role} (${a.name})`))));
    demoBox.classList.remove('hidden');
  }).catch(() => {});
}

function viewJoin(invite) {
  const err = errorBox();
  const name = h('input', { required: true, autocomplete: 'name' });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const pw = h('input', { type: 'password', minlength: 8, required: true, autocomplete: 'new-password' });
  app.replaceChildren(h('div', { class: 'card' },
    h('h1', {}, 'Join your class on Elimora'),
    invite ? null : h('p', { class: 'error' }, 'This link has no invite code. Ask your teacher for a new link.'),
    h('form', { onsubmit: (e) => { e.preventDefault(); guard(err, async () => {
      const r = await api('/auths/signup', { method: 'POST', body: { name: name.value, email: email.value, password: pw.value, invite } });
      localStorage.setItem('elimora_token', r.token); location.hash = '#/'; route();
    }); } },
      h('label', {}, 'Your name'), name, h('label', {}, 'Email'), email, h('label', {}, 'Password (8 characters or more)'), pw, err,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit', disabled: !invite }, 'Create my account')))));
}

// ── home ─────────────────────────────────────────────────────────────────────
async function viewHome() {
  const cards = [];
  if (me.role === 'platform_admin') cards.push(adminCard());
  if (me.role === 'school_admin') cards.push(schoolAdminCard());
  if (['school_admin', 'teacher'].includes(me.role)) cards.push(newClassCard());
  if (me.needs_consent && !me.consent_ok) cards.push(h('div', { class: 'card' }, h('h2', {}, 'Waiting for consent'), h('p', {}, 'Your school needs a parent or guardian to agree before you can use the tutor. Your teacher will let you know when it is done.')));
  const classes = me.role === 'platform_admin' ? [] : await api('/classes');
  const list = h('ul', { class: 'list' }, classes.length ? classes.map((c) => h('li', {},
    h('div', { class: 'grow' }, h('a', { href: `#/class/${c.id}` }, h('b', {}, c.name)), h('div', { class: 'muted small' }, [c.subject, c.level].filter(Boolean).join(' · '))),
    h('span', { class: 'pill' }, c.my_role.replace('_', ' ')))) : h('li', { class: 'muted' }, me.role === 'student' ? 'You are not in a class yet. Ask your teacher for an invite.' : 'No classes yet.'));
  app.replaceChildren(...(me.role === 'platform_admin' ? [] : [h('div', { class: 'card' }, h('h1', {}, 'My classes'), list)]), ...cards);
}

function adminCard() {
  const err = errorBox(); const out = h('div');
  const name = h('input', { placeholder: 'School name' });
  const kind = h('select', {}, h('option', { value: 'secondary' }, 'Secondary school'), h('option', { value: 'university' }, 'University'));
  const email = h('input', { type: 'email', placeholder: 'First school admin email' });
  return h('div', { class: 'card' }, h('h2', {}, 'Add a school'), name, h('label', {}, 'Type'), kind, h('label', {}, 'School admin'), email, err,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(err, async () => {
      const s = await api('/schools', { method: 'POST', body: { name: name.value, kind: kind.value } });
      const inv = await api(`/schools/${s.id}/admin-invites`, { method: 'POST', body: { email: email.value } });
      out.replaceChildren(h('p', {}, `Send this sign-up link to ${inv.email}. It works once and expires in 14 days.`), h('div', { class: 'codebox' }, inviteLink(inv)));
    }) }, 'Create school and invite link')), out);
}

function schoolAdminCard() {
  const err = errorBox(); const out = h('div');
  const email = h('input', { type: 'email', placeholder: 'Teacher email (optional)' });
  return h('div', { class: 'card' }, h('h2', {}, 'Invite a teacher'), email, err,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(err, async () => {
      const inv = await api('/invites', { method: 'POST', body: { role: 'teacher', email: email.value || null } });
      out.replaceChildren(h('p', {}, 'Teacher sign-up link (works once):'), h('div', { class: 'codebox' }, inviteLink(inv)));
    }) }, 'Create invite link')), out);
}

function newClassCard() {
  const err = errorBox();
  const name = h('input', { placeholder: 'e.g. S5 B Mathematics' });
  const subject = h('input', { placeholder: 'Subject' });
  const level = h('input', { placeholder: 'Level, e.g. S5 or Year 2' });
  return h('div', { class: 'card' }, h('h2', {}, 'Create a class'), h('div', { class: 'row' }, name, subject, level), err,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(err, async () => {
      const c = await api('/classes', { method: 'POST', body: { name: name.value, subject: subject.value, level: level.value } });
      location.hash = `#/class/${c.id}`;
    }) }, 'Create class')));
}

// ── class page ───────────────────────────────────────────────────────────────
async function viewClass(id, tab) {
  const cls = await api(`/classes/${id}`);
  const teacher = cls.my_role !== 'student';
  const tabs = teacher
    ? [['learn', 'Tutor'], ['materials', 'Materials'], ['examples', 'Worked examples'], ['questions', 'Questions'], ['students', 'Students'], ['dashboard', 'Dashboard']]
    : [['learn', 'Ask the tutor'], ['examples', 'Worked examples'], ['practice', 'Practice'], ['progress', 'My progress']];
  tab = tab || 'learn';
  const body = h('div');
  app.replaceChildren(
    h('div', { class: 'row' }, h('h1', {}, cls.name), h('span', { class: 'muted' }, [cls.subject, cls.level].filter(Boolean).join(' · '))),
    h('nav', { class: 'tabs' }, tabs.map(([k, label]) => h('button', { class: k === tab ? 'on' : '', onclick: () => { location.hash = `#/class/${id}?tab=${k}`; } }, label))),
    body);
  const views = { learn: tabLearn, materials: tabMaterials, examples: tabExamples, questions: tabQuestions, students: tabStudents, dashboard: tabDashboard, practice: tabPractice, progress: tabProgress };
  await (views[tab] || tabLearn)(body, cls, teacher);
}

// Lesson area: board + avatar + caption + controls + sources
function lessonArea() {
  const boardHost = h('div', { class: 'board' });
  const avHost = h('div', { class: 'avatar-wrap' });
  const caption = h('div', { class: 'caption', 'aria-live': 'polite' }, 'Ask a question and I will teach it on the board.');
  avHost.append(caption);
  const board = new Board(boardHost, { onCite: showSource });
  const avatar = new Avatar(avHost); avHost.prepend(avHost.lastChild);
  const player = new LessonPlayer({ board, avatar, caption });
  const sources = h('div');
  const tool = h('div');
  const after = h('div');
  const mute = h('button', { type: 'button', onclick: () => { player.muted = !player.muted; mute.textContent = player.muted ? 'Voice off' : 'Voice on'; if (player.muted) speechSynthesis?.cancel(); } }, player.muted ? 'Voice off' : 'Voice on');
  let last = null;
  const controls = h('div', { class: 'controls' },
    mute,
    h('button', { type: 'button', onclick: () => last && player.play(last) }, 'Replay'),
    h('button', { type: 'button', onclick: () => last && player.showAll(last) }, 'Show all'),
    h('button', { type: 'button', onclick: () => { player.speed = player.speed === 1 ? 1.5 : player.speed === 1.5 ? 0.75 : 1; } }, 'Speed'),
  );
  const root = h('div', {}, h('div', { class: 'lesson' }, avHost, h('div', {}, boardHost, controls, tool, sources, after)));
  return {
    root, after,
    async run(turn, eventId) {
      last = turn;
      sources.replaceChildren(turn.citations.length ? h('div', { class: 'card sources' }, h('h3', {}, 'From your class materials'),
        h('ul', { class: 'list' }, turn.citations.map((c) => h('li', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); showSource(c); } }, `${c.material_title}, page ${c.page}`), h('span', { class: 'quote' }, `“${c.quote}”`))))) : '');
      tool.replaceChildren(turn.suggested_tool?.tool === 'graph' ? graphTool(turn.suggested_tool.payload.fn) : '');
      after.replaceChildren(
        turn.follow_up ? h('p', { class: 'muted' }, turn.follow_up) : '',
        eventId ? h('button', { class: 'btn secondary', onclick: (e) => flagAnswer(eventId, e.target) }, 'This answer looks wrong') : '');
      await player.play(turn);
    },
    stop: () => player.stop(),
  };
}

async function showSource(c) {
  try {
    const p = await api(`/materials/${c.material_id}/pages/${c.page}`);
    const q = c.quote.replace(/…$/, '').slice(0, 60);
    openModal(h('h2', {}, `${p.title}, page ${p.page} of ${p.pages}`), ...p.passages.map((x) => {
      const div = h('p', { style: 'white-space:pre-wrap' });
      const i = x.text.indexOf(q);
      if (q && i >= 0) div.append(x.text.slice(0, i), h('mark', {}, x.text.slice(i, i + c.quote.length)), x.text.slice(i + c.quote.length));
      else div.textContent = x.text;
      return div;
    }), h('p', {}, h('a', { href: '#', onclick: async (e) => { e.preventDefault(); const r = await fetch(`${API}/materials/${c.material_id}/file`, { headers: { Authorization: `Bearer ${token()}` } }); const url = URL.createObjectURL(await r.blob()); window.open(url + (p.title ? `#page=${p.page}` : ''), '_blank'); } }, 'Open the original file')));
  } catch (e) { openModal(h('p', { class: 'error' }, e.message)); }
}

async function flagAnswer(eventId, btn) {
  const note = prompt('What looks wrong? (optional)') ?? null;
  if (note === null) return;
  await api(`/tutor/events/${eventId}/flag`, { method: 'POST', body: { note } });
  btn.textContent = 'Thanks, your teacher will see this'; btn.disabled = true;
}

// Smart Lab card: a live graph the student can change.
function graphTool(fn) {
  const canvas = h('canvas', { width: 640, height: 300 });
  const input = h('input', { value: fn, 'aria-label': 'Function' });
  let [wl, wh] = [-5, 5];
  try { [wl, wh] = graphWindow(fn); } catch { /* keep default window */ }
  const xIn = h('input', { type: 'range', min: wl, max: wh, step: 0.5, value: Math.min(Math.max(0, wl), wh), 'aria-label': 'x value' });
  const readout = h('div', { class: 'small' });
  const draw = () => {
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, 640, 300);
    let f; try { f = compileFn(input.value); readout.textContent = ''; } catch { readout.textContent = 'Use numbers, x, + - * / ^ and brackets.'; return; }
    try { [wl, wh] = graphWindow(input.value); } catch { [wl, wh] = [-5, 5]; }
    xIn.min = wl; xIn.max = wh;
    const xs = [...Array(121).keys()].map((k) => wl + (wh - wl) * k / 120); const ys = xs.map(f).filter(Number.isFinite);
    let lo = Math.min(...ys, 0), hi = Math.max(...ys, 0); if (hi - lo < 1e-6) { hi++; lo--; }
    const sx = (x) => 20 + (x - wl) / (wh - wl) * 600, sy = (y) => 280 - (y - lo) / (hi - lo) * 260;
    ctx.strokeStyle = '#9aa9b5'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(20, sy(0)); ctx.lineTo(620, sy(0));
    if (wl < 0 && wh > 0) { ctx.moveTo(sx(0), 20); ctx.lineTo(sx(0), 280); }
    ctx.stroke();
    ctx.strokeStyle = '#1d7fc4'; ctx.lineWidth = 3; ctx.beginPath(); xs.forEach((x, k) => { const y = f(x); k ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y)); }); ctx.stroke();
    const x0 = parseFloat(xIn.value), y0 = f(x0);
    ctx.fillStyle = '#b3261e'; ctx.beginPath(); ctx.arc(sx(x0), sy(y0), 6, 0, 7); ctx.fill();
    readout.textContent = `When x = ${x0}, y = ${Math.round(y0 * 1000) / 1000}`;
  };
  input.oninput = draw; xIn.oninput = draw; setTimeout(draw);
  return h('div', { class: 'toolcard' }, h('b', {}, 'Explore the graph'), h('p', { class: 'small muted' }, 'Change the function or move x to see what happens.'), input, canvas, xIn, readout);
}

async function tabLearn(body, cls) {
  const err = errorBox();
  const lesson = lessonArea();
  const q = h('input', { placeholder: 'Ask about your class notes, e.g. What is the discriminant?', maxlength: 500 });
  const ask = async () => {
    if (!q.value.trim()) return;
    lesson.stop();
    const r = await guard(err, () => api(`/classes/${cls.id}/tutor/ask`, { method: 'POST', body: { question: q.value } }));
    if (r) lesson.run(r.turn, r.event_id);
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') ask(); });
  body.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'row' }, q, h('button', { class: 'btn', onclick: ask }, 'Ask')), err), lesson.root);
}

async function tabExamples(body, cls, teacher) {
  const keys = await api(`/classes/${cls.id}/answer-keys`);
  const lesson = lessonArea();
  const err = errorBox();
  const list = h('ul', { class: 'list' }, keys.length ? keys.map((k) => h('li', {}, h('div', { class: 'grow' }, h('b', {}, k.topic), h('div', { class: 'small muted' }, k.problem)),
    h('button', { class: 'btn', onclick: async () => { lesson.stop(); const r = await guard(err, () => api(`/classes/${cls.id}/tutor/examples/${k.id}`, { method: 'POST' })); if (r) lesson.run(r.turn); } }, 'Teach me'))) : h('li', { class: 'muted' }, 'No worked examples yet.'));
  const parts = [h('div', { class: 'card' }, h('h2', {}, 'Worked examples'), list, err)];
  if (teacher) {
    const e2 = errorBox();
    const topic = h('input', { placeholder: 'Topic, e.g. Vertex of a parabola' });
    const problem = h('textarea', { placeholder: 'Problem, e.g. Find the vertex of y = x^2 - 4x + 3' });
    const steps = h('textarea', { placeholder: 'One step per line, exactly as you would write them on the board' });
    const answer = h('input', { placeholder: 'Final answer' });
    parts.push(h('div', { class: 'card' }, h('h2', {}, 'Add your worked solution'), h('p', { class: 'small muted' }, 'The tutor teaches these steps in order and never skips one.'),
      topic, h('label', {}, 'Problem'), problem, h('label', {}, 'Steps'), steps, h('label', {}, 'Answer'), answer, e2,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(e2, async () => {
        await api(`/classes/${cls.id}/answer-keys`, { method: 'POST', body: { topic: topic.value, problem: problem.value, steps: steps.value.split('\n'), final_answer: answer.value } });
        tabExamples(body, cls, teacher);
      }) }, 'Save'))));
  }
  body.replaceChildren(...parts, lesson.root);
}

async function tabMaterials(body, cls) {
  const err = errorBox();
  const mats = await api(`/classes/${cls.id}/materials`);
  const file = h('input', { type: 'file', accept: '.pdf,.docx,.pptx,.txt,.md' });
  const btn = h('button', { class: 'btn', onclick: () => guard(err, async () => {
    if (!file.files[0]) throw new Error('Choose a file first');
    btn.disabled = true; btn.textContent = 'Reading the file…';
    const form = new FormData(); form.append('file', file.files[0]);
    try { await api(`/classes/${cls.id}/materials`, { method: 'POST', form }); } finally { btn.disabled = false; btn.textContent = 'Upload'; }
    tabMaterials(body, cls);
  }) }, 'Upload');
  body.replaceChildren(
    h('div', { class: 'card' }, h('h2', {}, 'Add course materials'), h('p', { class: 'small muted' }, 'PDF, Word or PowerPoint with real text. Students get answers only from these files, with the page.'), h('div', { class: 'row' }, file, btn), err),
    h('div', { class: 'card' }, h('h2', {}, 'Materials'), h('ul', { class: 'list' }, mats.length ? mats.map((m) => h('li', {},
      h('div', { class: 'grow' }, h('b', {}, m.title), h('div', { class: 'small muted' }, m.status === 'ready' ? `${m.pages} pages, ${m.passages} passages` : m.error || 'Processing…')),
      statusPill(m.status),
      h('button', { class: 'btn danger', onclick: () => guard(err, async () => { if (confirm(`Delete ${m.title}? Students will no longer get answers from it.`)) { await api(`/materials/${m.id}`, { method: 'DELETE' }); tabMaterials(body, cls); } }) }, 'Delete'))) : h('li', { class: 'muted' }, 'Nothing uploaded yet.'))));
}

async function tabQuestions(body, cls) {
  const err = errorBox();
  const qs = await api(`/classes/${cls.id}/questions`);
  const row = (q) => h('li', { style: 'display:block' },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, q.topic || 'General'), statusPill(q.status)),
    h('p', {}, q.prompt), h('ol', {}, q.choices.map((c, i) => h('li', { style: i === q.answer_index ? 'font-weight:700' : '' }, c, i === q.answer_index ? ' (answer)' : ''))),
    h('div', { class: 'row' },
      h('button', { class: 'btn', disabled: q.status === 'approved', onclick: () => guard(err, async () => { await api(`/questions/${q.id}`, { method: 'PATCH', body: { status: 'approved' } }); tabQuestions(body, cls); }) }, 'Approve'),
      h('button', { class: 'btn secondary', disabled: q.status === 'rejected', onclick: () => guard(err, async () => { await api(`/questions/${q.id}`, { method: 'PATCH', body: { status: 'rejected' } }); tabQuestions(body, cls); }) }, 'Reject')));
  body.replaceChildren(
    h('div', { class: 'card' }, h('h2', {}, 'Practice questions'), h('p', { class: 'small muted' }, 'Elimora drafts questions from your materials. Students only see the ones you approve.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(err, async () => { const r = await api(`/classes/${cls.id}/questions/generate`, { method: 'POST' }); err.textContent = `${r.created} new drafts.`; tabQuestions(body, cls); }) }, 'Draft questions from my materials')), err),
    h('div', { class: 'card' }, h('ul', { class: 'list' }, qs.length ? qs.map(row) : h('li', { class: 'muted' }, 'No questions yet.'))));
}

async function tabStudents(body, cls) {
  const err = errorBox(); const out = h('div');
  const roster = await api(`/classes/${cls.id}/roster`);
  const consent = h('input', { type: 'checkbox', id: 'nc' });
  body.replaceChildren(
    h('div', { class: 'card' }, h('h2', {}, 'Invite students'), h('div', { class: 'row' }, h('label', { for: 'nc', style: 'flex:0 0 auto' }, consent, ' Under 16: needs parent or guardian consent first')),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(err, async () => {
        const inv = await api('/invites', { method: 'POST', body: { role: 'student', class_id: cls.id, needs_consent: consent.checked } });
        out.replaceChildren(h('p', {}, 'Send this link to one student. It works once and expires in 14 days.'), h('div', { class: 'codebox' }, inviteLink(inv)));
      }) }, 'Create a student link')), err, out),
    h('div', { class: 'card' }, h('h2', {}, `People (${roster.length})`), h('ul', { class: 'list' }, roster.map((s) => h('li', {},
      h('div', { class: 'grow' }, h('b', {}, s.name), h('div', { class: 'small muted' }, `${s.email} · ${s.role}`)),
      s.needs_consent ? (s.consent_recorded ? h('span', { class: 'pill ok' }, 'consent recorded') : h('button', { class: 'btn secondary', onclick: () => recordConsent(s, () => tabStudents(body, cls)) }, 'Record consent')) : '')))));
}

function recordConsent(s, done) {
  const err = errorBox();
  const name = h('input'); const contact = h('input'); const method = h('select', {}, ...['Paper form', 'Phone call', 'In person', 'Email'].map((m) => h('option', {}, m)));
  openModal(h('h2', {}, `Consent for ${s.name}`), h('p', { class: 'small muted' }, 'Record only what the school needs: no birth dates, ID numbers or addresses.'),
    h('label', {}, 'Parent or guardian name'), name, h('label', {}, 'Phone or email'), contact, h('label', {}, 'How consent was given'), method, err,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => guard(err, async () => {
      await api('/consents', { method: 'POST', body: { student_id: s.id, parent_name: name.value, parent_contact: contact.value, method: method.value } });
      modal.classList.add('hidden'); done();
    }) }, 'Save consent')));
}

async function tabDashboard(body, cls) {
  const d = await api(`/classes/${cls.id}/dashboard`);
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', {}, n), h('span', { class: 'small muted' }, label));
  body.replaceChildren(
    h('div', { class: 'card' }, h('h2', {}, 'This week'), h('div', { class: 'stats' },
      stat(`${d.active_students_7d}/${d.students}`, 'students active'), stat(d.questions_asked_7d, 'questions asked'),
      stat(d.not_covered_7d, 'not in your materials'), stat(d.practice_answers_7d, 'practice answers'), stat(d.drafts_waiting, 'drafts to review'))),
    h('div', { class: 'card' }, h('h2', {}, 'Weakest topics'), d.weak_topics.length ? h('ul', { class: 'list' }, d.weak_topics.map((t) => h('li', {}, h('span', { class: 'grow' }, t.topic), h('div', { class: 'bar', style: 'width:120px' }, h('span', { style: `width:${Math.round(t.average * 100)}%` })), h('span', { class: 'small muted' }, `${Math.round(t.average * 100)}% (${t.students})`)))) : h('p', { class: 'muted' }, 'No practice yet.')),
    h('div', { class: 'card' }, h('h2', {}, 'Answers students marked as wrong'), d.flagged.length ? h('ul', { class: 'list' }, d.flagged.map((f) => h('li', {}, h('div', { class: 'grow' }, h('b', {}, f.question), h('div', { class: 'small muted' }, `${f.student}: ${f.note || 'no note'}`))))) : h('p', { class: 'muted' }, 'None.')),
    h('div', { class: 'card' }, h('h2', {}, 'Recent student questions'), d.recent_questions.length ? h('ul', { class: 'list' }, d.recent_questions.map((r) => h('li', {}, h('div', { class: 'grow' }, r.question, h('div', { class: 'small muted' }, r.student)), r.grounded ? h('span', { class: 'pill ok' }, 'answered') : h('span', { class: 'pill warn' }, 'not covered')))) : h('p', { class: 'muted' }, 'None yet.')));
}

async function tabPractice(body, cls) {
  const err = errorBox();
  const qs = await guard(err, () => api(`/classes/${cls.id}/practice/today`)) || [];
  let i = 0, right = 0;
  const box = h('div', { class: 'card' });
  const show = () => {
    if (i >= qs.length) {
      box.replaceChildren(h('h2', {}, qs.length ? `Done for today: ${right} of ${qs.length} right` : 'Nothing to practise right now'), h('p', { class: 'muted' }, 'Questions you got wrong come back soon; the ones you know come back later.'), h('a', { href: `#/class/${cls.id}?tab=progress` }, 'See my progress'));
      return;
    }
    const q = qs[i];
    const feedback = h('div');
    const buttons = q.choices.map((c, k) => h('button', { class: 'choice', onclick: async () => {
      buttons.forEach((b) => (b.disabled = true));
      const r = await guard(err, () => api(`/questions/${q.id}/answer`, { method: 'POST', body: { chosen_index: k } }));
      if (!r) return;
      if (r.correct) right++;
      buttons[r.answer_index].classList.add('right'); if (!r.correct) buttons[k].classList.add('wrong');
      feedback.replaceChildren(h('p', {}, r.correct ? 'Correct.' : 'Not quite.', ' ', r.explanation || ''), h('button', { class: 'btn', onclick: () => { i++; show(); } }, 'Next'));
    } }, c));
    box.replaceChildren(h('div', { class: 'small muted' }, `Question ${i + 1} of ${qs.length} · ${q.topic}`), h('h2', {}, q.prompt), ...buttons, feedback, err);
  };
  show();
  body.replaceChildren(box);
}

async function tabProgress(body, cls) {
  const rows = await api(`/classes/${cls.id}/mastery`);
  body.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'My progress by topic'), rows.length ? h('ul', { class: 'list' }, rows.map((r) => h('li', {},
    h('span', { class: 'grow' }, r.topic), h('div', { class: 'bar', style: 'width:120px' }, h('span', { style: `width:${Math.round(r.level * 100)}%` })),
    h('span', { class: `pill ${r.state === 'mastered' ? 'ok' : r.state === 'needs work' ? 'bad' : 'warn'}` }, r.state)))) : h('p', { class: 'muted' }, 'Your teacher has not added practice questions yet.')));
}

route();
