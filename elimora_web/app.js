// Elimora web client: no build step, no dependencies. Talks to /api/v1.
import { Board, Avatar, LessonPlayer, compileFn, graphWindow } from './board.js';

const app = document.getElementById('app');
const nav = document.getElementById('nav');
const modal = document.getElementById('modal');
const API = '/api/v1';
const MAX_UPLOAD_MB = 4; // the host refuses request bodies over 4.5 MB
let me = null;
// Defaults match the hosted setup so the first paint is right before /config answers.
let config = { self_serve: true, persistent: true };

// ── helpers ──────────────────────────────────────────────────────────────────
const h = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v; // only ever used with our own static SVG
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : String(kid));
  return n;
};
const token = () => localStorage.getItem('elimora_token');
const signedIn = (r) => { localStorage.setItem('elimora_token', r.token); location.hash = '#/home'; route(); };

async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (token()) headers.Authorization = `Bearer ${token()}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch((path.startsWith('/auths') ? '' : API) + path, { method, headers, body: form || (body && JSON.stringify(body)) });
  if (res.status === 401 && token()) { localStorage.removeItem('elimora_token'); if (path !== '/me') route(); throw new Error('Please sign in again.'); }
  if (res.status === 413) throw new Error(`That file is too big. Upload files under ${MAX_UPLOAD_MB} MB.`);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const d = data?.detail;
    throw new Error(Array.isArray(d) ? d.map((e) => e.msg).join('; ') : d || `Something went wrong (${res.status}). Try again.`);
  }
  return data;
}

function errorBox() { return h('div', { class: 'error', role: 'alert' }); }
async function guard(box, fn) { box.textContent = ''; try { return await fn(); } catch (e) { box.textContent = e.message; } }
function openModal(...content) { const b = modal.querySelector('.modal-body'); b.replaceChildren(...content); modal.classList.remove('hidden'); }
modal.querySelector('.close').onclick = () => modal.classList.add('hidden');
modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
const inviteLink = (inv) => `${location.origin}/elimora/#/join?invite=${encodeURIComponent(inv.invite)}`;
const statusPill = (s) => h('span', { class: `pill ${s === 'ready' || s === 'approved' ? 'ok' : s === 'failed' || s === 'rejected' ? 'bad' : 'warn'}` }, s);
const initials = (s) => (s || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const icon = (path) => h('span', { html: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>` });
const ICONS = {
  quote: '<path d="M7 7h4v4H8a1 1 0 0 0-1 1v5"/><path d="M15 7h4v4h-3a1 1 0 0 0-1 1v5"/>',
  board: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 20a6 6 0 0 0-2.5-4.9"/>',
};

function setNav() {
  if (token() && me) {
    nav.className = 'nav-public';
    nav.replaceChildren(
      h('span', { class: 'who' }, h('b', {}, me.name), me.school ? ` · ${me.school.name}` : ''),
      h('button', { class: 'link', type: 'button', onclick: () => { localStorage.removeItem('elimora_token'); me = null; location.hash = '#/'; route(); } }, 'Sign out'));
  } else {
    nav.className = 'nav-public';
    nav.replaceChildren(
      h('a', { class: 'navlink opt', href: '#/how' }, 'How it works'),
      h('a', { class: 'navlink', href: '#/signin' }, 'Sign in'),
      ...(config.self_serve ? [h('a', { class: 'btn small', href: '#/signup' }, 'Get started')] : []));
  }
}

// ── routing ──────────────────────────────────────────────────────────────────
window.addEventListener('hashchange', route);
async function route() {
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query || '');
  window.scrollTo(0, 0);
  if (path === '/join') { me = null; setNav(); return viewJoin(params.get('invite') || ''); }
  if (!token()) {
    me = null; setNav();
    if (path === '/signin') return viewSignIn();
    if (path === '/signup') return viewSignUp();
    return viewLanding(path === '/how');
  }
  try { me = await api('/me'); } catch { me = null; setNav(); return path === '/signin' ? viewSignIn() : viewLanding(false); }
  setNav();
  const m = path.match(/^\/class\/([\w-]+)/);
  if (m) return viewClass(m[1], params.get('tab'));
  return viewHome();
}

// ── public pages ─────────────────────────────────────────────────────────────
function viewLanding(scrollToHow) {
  const start = config.self_serve ? h('a', { class: 'btn', href: '#/signup' }, 'Create your school') : h('a', { class: 'btn', href: '#/signin' }, 'Sign in');
  const how = h('section', { class: 'section', id: 'how' },
    h('h2', {}, 'How it works'),
    h('p', { class: 'lead' }, 'Set up a class in minutes. Students learn from the material you already teach with.'),
    h('div', { class: 'steps' },
      h('div', { class: 'step' }, h('h3', {}, 'Create a class'), h('p', {}, 'Make your school workspace, then a class for each course or subject you teach.')),
      h('div', { class: 'step' }, h('h3', {}, 'Upload your materials'), h('p', {}, 'Add lecture notes, slides or a textbook chapter as PDF, Word or PowerPoint.')),
      h('div', { class: 'step' }, h('h3', {}, 'Invite your students'), h('p', {}, 'Share a link. Students ask questions, practise, and you see where they struggle.'))));
  app.replaceChildren(
    h('section', { class: 'hero' },
      h('div', {},
        h('span', { class: 'eyebrow' }, 'AI tutor for universities and secondary schools'),
        h('h1', {}, 'A tutor that teaches from ', h('em', {}, 'your own class notes')),
        h('p', { class: 'lead' }, 'Lecturers upload their course materials. Students ask anything and Elimora explains it step by step on a live board, showing the page every answer comes from.'),
        h('div', { class: 'actions' }, start, h('a', { class: 'btn secondary', href: '#/how' }, 'See how it works'))),
      h('div', { class: 'hero-art', 'aria-hidden': 'true' },
        h('div', { class: 'mini-q' }, h('span', { class: 'dot' }), 'How do I find the vertex of y = x² − 4x + 3?'),
        h('div', { class: 'mini-board' },
          h('div', { class: 't' }, 'Vertex of a parabola'),
          h('div', { class: 'm' }, '1.  a = 1,  b = −4,  c = 3'),
          h('div', { class: 'm' }, '2.  x = −b ÷ 2a = 2'),
          h('div', { class: 'm' }, '3.  y = 2² − 4(2) + 3 = −1'),
          h('div', { class: 'm', style: 'color:#ffd77a' }, '→  Vertex (2, −1)'),
          h('span', { class: 'c' }, 'Source: your notes, page 4')),
        h('div', { class: 'mini-tags' }, h('span', { class: 'pill brand' }, 'Cited answers'), h('span', { class: 'pill ok' }, 'Live board'), h('span', { class: 'pill warn' }, 'Practice')))),
    h('section', { class: 'section' },
      h('h2', {}, 'Built for how students really learn'),
      h('p', { class: 'lead' }, 'Not a chatbot that guesses. A patient teacher that stays inside your course.'),
      h('div', { class: 'grid four' },
        h('div', { class: 'feature f1' }, h('div', { class: 'ic' }, icon(ICONS.quote)), h('h3', {}, 'Answers you can check'), h('p', {}, 'Every answer quotes your materials and names the page. If the notes don’t cover it, Elimora says so.')),
        h('div', { class: 'feature f2' }, h('div', { class: 'ic' }, icon(ICONS.board)), h('h3', {}, 'Taught on a live board'), h('p', {}, 'Worked examples appear step by step, with a voice and a graph students can explore.')),
        h('div', { class: 'feature f3' }, h('div', { class: 'ic' }, icon(ICONS.check)), h('h3', {}, 'Practice that sticks'), h('p', {}, 'Short daily quizzes from your materials, spaced so weak topics come back sooner.')),
        h('div', { class: 'feature f4' }, h('div', { class: 'ic' }, icon(ICONS.chart)), h('h3', {}, 'See where they struggle'), h('p', {}, 'A weekly view of what students ask, which topics are weak, and answers they flag.')))),
    how,
    h('section', { class: 'section' },
      h('h2', {}, 'Made for phones and real classrooms'),
      h('div', { class: 'grid two' },
        h('div', { class: 'feature' }, h('h3', {}, 'Light on data'), h('p', {}, 'Runs in any phone browser. No app to install and no video to stream.')),
        h('div', { class: 'feature' }, h('h3', {}, 'Safe for younger students'), h('p', {}, 'Invite-only classes, and parent or guardian consent for students under 16.')))),
    h('section', { class: 'cta' },
      h('h2', {}, 'Bring Elimora to your school'),
      h('p', {}, 'Set up your first class today. It takes about five minutes.'),
      config.self_serve ? h('a', { class: 'btn', href: '#/signup' }, 'Get started') : h('a', { class: 'btn', href: '#/signin' }, 'Sign in')));
  if (scrollToHow) setTimeout(() => how.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}

function storageNote() {
  return config.persistent ? null : h('div', { class: 'note' }, 'We are finishing our storage set-up. Accounts made right now may be cleared. Please check back soon.');
}

function viewSignIn() {
  const err = errorBox();
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, placeholder: 'you@school.ac.rw' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'card' },
    h('h1', {}, 'Welcome back'),
    h('p', { class: 'muted' }, 'Sign in to your Elimora account.'),
    h('form', { onsubmit: (e) => { e.preventDefault(); guard(err, async () => signedIn(await api('/auths/signin', { method: 'POST', body: { email: email.value, password: pw.value } }))); } },
      h('label', {}, 'Email'), email, h('label', {}, 'Password'), pw, err,
      h('div', { class: 'actions' }, h('button', { class: 'btn block', type: 'submit' }, 'Sign in')))),
    h('p', { class: 'switch' }, config.self_serve ? ['New to Elimora? ', h('a', { href: '#/signup' }, 'Create your school')] : 'Students: open the invite link your teacher sent you.')));
}

function viewSignUp() {
  if (!config.self_serve) return viewSignIn();
  const err = errorBox();
  const name = h('input', { required: true, autocomplete: 'name', placeholder: 'Your full name' });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', placeholder: 'you@school.ac.rw' });
  const pw = h('input', { type: 'password', minlength: 8, required: true, autocomplete: 'new-password' });
  const school = h('input', { required: true, placeholder: 'e.g. Kigali Hills Academy' });
  const kind = (v, label, checked) => h('label', {}, h('input', { type: 'radio', name: 'kind', value: v, checked }), label);
  const seg = h('div', { class: 'seg' }, kind('secondary', 'Secondary school', true), kind('university', 'University'));
  app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'card' },
    h('h1', {}, 'Create your school'),
    h('p', { class: 'muted' }, 'You’ll be the admin. Add classes and invite teachers and students next.'),
    h('form', { onsubmit: (e) => { e.preventDefault(); guard(err, async () => signedIn(await api('/auths/signup-school', { method: 'POST', body: { name: name.value, email: email.value, password: pw.value, school_name: school.value, school_kind: seg.querySelector('input:checked').value } }))); } },
      h('label', {}, 'Your name'), name, h('label', {}, 'Work email'), email,
      h('label', {}, 'Password'), pw, h('div', { class: 'hint' }, 'At least 8 characters.'),
      h('label', {}, 'School or university'), school, h('label', {}, 'Type'), seg, err, storageNote(),
      h('div', { class: 'actions' }, h('button', { class: 'btn block', type: 'submit' }, 'Create school')))),
    h('p', { class: 'switch' }, 'Already have an account? ', h('a', { href: '#/signin' }, 'Sign in'))));
}

function viewJoin(invite) {
  const err = errorBox();
  const name = h('input', { required: true, autocomplete: 'name' });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const pw = h('input', { type: 'password', minlength: 8, required: true, autocomplete: 'new-password' });
  app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'card' },
    h('h1', {}, 'Join your class'),
    invite ? h('p', { class: 'muted' }, 'Create your account to start learning with Elimora.') : h('p', { class: 'error' }, 'This link has no invite code. Ask your teacher for a new link.'),
    h('form', { onsubmit: (e) => { e.preventDefault(); guard(err, async () => signedIn(await api('/auths/signup', { method: 'POST', body: { name: name.value, email: email.value, password: pw.value, invite } }))); } },
      h('label', {}, 'Your name'), name, h('label', {}, 'Email'), email, h('label', {}, 'Password'), pw, h('div', { class: 'hint' }, 'At least 8 characters.'), err, storageNote(),
      h('div', { class: 'actions' }, h('button', { class: 'btn block', type: 'submit', disabled: !invite }, 'Create my account')))),
    h('p', { class: 'switch' }, 'Already have an account? ', h('a', { href: '#/signin' }, 'Sign in'))));
}

// ── home ─────────────────────────────────────────────────────────────────────
function greeting() { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'; }

async function viewHome() {
  const staff = ['school_admin', 'teacher'].includes(me.role);
  const classes = me.role === 'platform_admin' ? [] : await api('/classes');
  const first = (me.name || '').split(/\s+/)[0];
  const head = h('div', { class: 'page-head' },
    h('div', { class: 'grow' }, h('div', { class: 'muted' }, greeting() + ','), h('h1', {}, first || 'Welcome')),
    staff && classes.length ? h('button', { class: 'btn', onclick: () => newClassModal() }, '+ New class') : null);
  const parts = [head];
  if (me.needs_consent && !me.consent_ok) parts.push(h('div', { class: 'card' }, h('h2', {}, 'Waiting for consent'), h('p', { class: 'muted' }, 'Your school needs a parent or guardian to agree before you can use the tutor. Your teacher will let you know when it’s done.')));
  if (me.role === 'platform_admin') parts.push(adminCard());
  if (classes.length) {
    parts.push(h('div', { class: 'classes' }, classes.map((c) => h('a', { class: 'class-card', href: `#/class/${c.id}` },
      h('div', { class: 'badge' }, initials(c.subject || c.name)),
      h('h3', {}, c.name), h('div', { class: 'muted small' }, [c.subject, c.level].filter(Boolean).join(' · ') || 'Class'),
      h('div', { style: 'margin-top:12px' }, h('span', { class: 'pill' }, c.my_role === 'student' ? 'Student' : 'Teacher'))))));
  } else if (staff) {
    parts.push(onboarding());
  } else if (me.role !== 'platform_admin') {
    parts.push(h('div', { class: 'card empty' }, h('div', { class: 'art' }, icon(ICONS.book)), h('h2', {}, 'No classes yet'), h('p', {}, 'Open the invite link your teacher sent you to join a class.')));
  }
  if (me.role === 'school_admin') parts.push(schoolAdminCard());
  app.replaceChildren(...parts);
}

function onboarding() {
  return h('div', { class: 'card' },
    h('h2', {}, 'Let’s set up your first class'),
    h('p', { class: 'muted', style: 'margin-top:-4px' }, 'Three steps and your students can start learning.'),
    h('ol', { class: 'checklist' },
      h('li', { class: 'done' }, h('span', { class: 'n' }, '✓'), h('div', {}, h('b', {}, 'Create your school'), h('span', { class: 'muted small' }, me.school ? me.school.name : 'Done'))),
      h('li', { class: 'now' }, h('span', { class: 'n' }, '2'), h('div', { class: 'grow' }, h('b', {}, 'Create a class'), h('span', { class: 'muted small' }, 'One class per course or subject you teach.')), h('button', { class: 'btn small', onclick: () => newClassModal() }, 'Create class')),
      h('li', {}, h('span', { class: 'n' }, '3'), h('div', {}, h('b', {}, 'Upload materials and invite students'), h('span', { class: 'muted small' }, 'Add your notes, then share a link with your class.')))));
}

function adminCard() {
  const err = errorBox(); const out = h('div');
  const name = h('input', { placeholder: 'School name' });
  const kind = h('select', {}, h('option', { value: 'secondary' }, 'Secondary school'), h('option', { value: 'university' }, 'University'));
  const email = h('input', { type: 'email', placeholder: 'First school admin email' });
  return h('div', { class: 'card' }, h('h2', {}, 'Add a school'), name, h('label', {}, 'Type'), kind, h('label', {}, 'School admin'), email, err,
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => guard(err, async () => {
      const s = await api('/schools', { method: 'POST', body: { name: name.value, kind: kind.value } });
      const inv = await api(`/schools/${s.id}/admin-invites`, { method: 'POST', body: { email: email.value } });
      out.replaceChildren(h('p', {}, `Send this sign-up link to ${inv.email}. It works once and expires in 14 days.`), h('div', { class: 'codebox' }, inviteLink(inv)));
    }) }, 'Create school and invite link')), out);
}

function schoolAdminCard() {
  const err = errorBox(); const out = h('div');
  const email = h('input', { type: 'email', placeholder: 'Teacher’s email (optional)' });
  return h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', { class: 'badge' }, icon(ICONS.users)), h('div', { class: 'grow' }, h('h2', {}, 'Invite a teacher'), h('div', { class: 'muted small' }, 'Teachers can create their own classes and upload materials.'))),
    h('div', { class: 'row' }, email, h('button', { class: 'btn secondary', onclick: () => guard(err, async () => {
      const inv = await api('/invites', { method: 'POST', body: { role: 'teacher', email: email.value || null } });
      out.replaceChildren(h('p', { class: 'small' }, 'Send this sign-up link to the teacher. It works once and expires in 14 days.'), copyBox(inviteLink(inv)));
    }) }, 'Create link')), err, out);
}

function copyBox(text) {
  const btn = h('button', { class: 'btn small secondary', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; } catch { btn.textContent = 'Select and copy'; } } }, 'Copy link');
  return h('div', { class: 'row', style: 'margin-top:8px' }, h('div', { class: 'codebox grow' }, text), btn);
}

function newClassModal() {
  const err = errorBox();
  const name = h('input', { required: true, placeholder: 'e.g. S5 B Mathematics or BIO 201' });
  const subject = h('input', { placeholder: 'e.g. Mathematics' });
  const level = h('input', { placeholder: 'e.g. S5 or Year 2' });
  openModal(h('h2', {}, 'New class'),
    h('form', { onsubmit: (e) => { e.preventDefault(); guard(err, async () => {
      const c = await api('/classes', { method: 'POST', body: { name: name.value, subject: subject.value, level: level.value } });
      modal.classList.add('hidden'); location.hash = `#/class/${c.id}?tab=materials`;
    }); } },
      h('label', {}, 'Class name'), name, h('div', { class: 'grid two' }, h('div', {}, h('label', {}, 'Subject'), subject), h('div', {}, h('label', {}, 'Level'), level)), err,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'submit' }, 'Create class'))));
  setTimeout(() => name.focus(), 50);
}

// ── class page ───────────────────────────────────────────────────────────────
async function viewClass(id, tab) {
  const cls = await api(`/classes/${id}`);
  const teacher = cls.my_role !== 'student';
  const tabs = teacher
    ? [['materials', 'Materials'], ['learn', 'Try the tutor'], ['examples', 'Worked examples'], ['questions', 'Questions'], ['students', 'Students'], ['dashboard', 'Insights']]
    : [['learn', 'Ask'], ['examples', 'Worked examples'], ['practice', 'Practice'], ['progress', 'Progress']];
  tab = tab || tabs[0][0];
  const body = h('div');
  app.replaceChildren(
    h('a', { class: 'back', href: '#/home' }, '← All classes'),
    h('div', { class: 'class-head' }, h('div', { class: 'badge' }, initials(cls.subject || cls.name)), h('div', { class: 'grow' }, h('h1', {}, cls.name), h('div', { class: 'muted small' }, [cls.subject, cls.level].filter(Boolean).join(' · ')))),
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
  const q = h('input', { placeholder: 'e.g. What does the discriminant tell us?', maxlength: 500, 'aria-label': 'Your question' });
  const ask = async () => {
    if (!q.value.trim()) return;
    lesson.stop();
    const r = await guard(err, () => api(`/classes/${cls.id}/tutor/ask`, { method: 'POST', body: { question: q.value } }));
    if (r) lesson.run(r.turn, r.event_id);
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') ask(); });
  const intro = cls.my_role === 'student' ? 'Ask anything about your class materials.' : 'Ask a question the way a student would, to see how the tutor answers from your materials.';
  body.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'muted small', style: 'margin-bottom:10px' }, intro), h('div', { class: 'askbar' }, q, h('button', { class: 'btn', onclick: ask }, 'Ask')), err), lesson.root);
}

async function tabExamples(body, cls, teacher) {
  const keys = await api(`/classes/${cls.id}/answer-keys`);
  const lesson = lessonArea();
  const err = errorBox();
  const list = h('ul', { class: 'list' }, keys.length ? keys.map((k) => h('li', {}, h('div', { class: 'grow' }, h('b', {}, k.topic), h('div', { class: 'small muted' }, k.problem)),
    h('button', { class: 'btn', onclick: async () => { lesson.stop(); const r = await guard(err, () => api(`/classes/${cls.id}/tutor/examples/${k.id}`, { method: 'POST' })); if (r) lesson.run(r.turn); } }, 'Teach me'))) : h('li', { class: 'muted' }, teacher ? 'No worked examples yet. Add one below and the tutor will teach it step by step.' : 'Your teacher hasn’t added worked examples yet.'));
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
  const file = h('input', { type: 'file', accept: '.pdf,.docx,.pptx,.txt,.md', 'aria-label': 'Choose a file' });
  const send = async (f) => {
    if (!f) throw new Error('Choose a file first');
    if (f.size > MAX_UPLOAD_MB * 1024 * 1024) throw new Error(`That file is ${(f.size / 1048576).toFixed(1)} MB. Upload files under ${MAX_UPLOAD_MB} MB, or split a long book into chapters.`);
    btn.disabled = true; btn.textContent = 'Reading the file…';
    const form = new FormData(); form.append('file', f);
    try { await api(`/classes/${cls.id}/materials`, { method: 'POST', form }); } finally { btn.disabled = false; btn.textContent = 'Upload'; }
    tabMaterials(body, cls);
  };
  const btn = h('button', { class: 'btn', onclick: () => guard(err, () => send(file.files[0])) }, 'Upload');
  const sample = h('a', { href: '#', onclick: (e) => { e.preventDefault(); guard(err, async () => {
    const name = /busi|entre|econ|account/i.test(`${cls.subject} ${cls.name}`) ? 'business.pdf' : 'quadratics.pdf';
    const r = await fetch(`samples/${name}`); if (!r.ok) throw new Error('The sample chapter is not available right now.');
    await send(new File([await r.blob()], name === 'business.pdf' ? 'Sample chapter - Business basics.pdf' : 'Sample chapter - Quadratic equations.pdf', { type: 'application/pdf' }));
  }); } }, 'try a sample chapter');
  const drop = h('div', { class: 'drop' },
    h('div', { class: 'badge', style: 'margin:0 auto 10px' }, icon(ICONS.upload)),
    h('b', {}, 'Add your course materials'),
    h('div', { class: 'muted small', style: 'margin:4px 0 10px' }, `PDF, Word or PowerPoint with selectable text, up to ${MAX_UPLOAD_MB} MB each. Students only get answers from these files.`),
    h('div', { class: 'row', style: 'justify-content:center' }, file, btn), err,
    h('div', { class: 'small muted', style: 'margin-top:8px' }, 'No notes to hand? You can ', sample, '.'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); guard(err, () => send(e.dataTransfer.files[0])); });
  const parts = [h('div', { class: 'card' }, drop)];
  if (mats.length) {
    parts.push(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'grow' }, 'Materials'), h('span', { class: 'pill' }, `${mats.length} file${mats.length === 1 ? '' : 's'}`)),
      h('ul', { class: 'list' }, mats.map((m) => h('li', {},
        h('div', { class: 'badge', style: 'width:36px;height:36px;border-radius:10px' }, icon(ICONS.book)),
        h('div', { class: 'grow' }, h('b', {}, m.title), h('div', { class: 'small muted' }, m.status === 'ready' ? `${m.pages} pages` : m.error || 'Reading…')),
        statusPill(m.status),
        h('button', { class: 'btn small danger', onclick: () => guard(err, async () => { if (confirm(`Delete ${m.title}? Students will no longer get answers from it.`)) { await api(`/materials/${m.id}`, { method: 'DELETE' }); tabMaterials(body, cls); } }) }, 'Delete'))))));
    parts.push(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', { class: 'badge' }, icon(ICONS.users)), h('div', { class: 'grow' }, h('h2', {}, 'Next: invite your students'), h('div', { class: 'muted small' }, 'Share a link so they can start asking questions.'))),
      h('a', { class: 'btn secondary', href: `#/class/${cls.id}?tab=students` }, 'Invite students')));
  }
  body.replaceChildren(...parts);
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
        out.replaceChildren(h('p', { class: 'small' }, 'Send this link to one student. It works once and expires in 14 days.'), copyBox(inviteLink(inv)));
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

// Draw at once; redraw public pages when the server says what is switched on.
route();
fetch(`${API}/elimora/config`).then((r) => (r.ok ? r.json() : null)).then((c) => {
  if (!c) return;
  const changed = c.self_serve !== config.self_serve || c.persistent !== config.persistent;
  config = c;
  if (changed && !token()) route();
}).catch(() => {});
