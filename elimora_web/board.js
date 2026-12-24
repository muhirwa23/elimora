// Elimora lesson board: draws a lesson turn step by step while the avatar speaks.
// One lesson turn drives everything: step.board ops are drawn, step.say is spoken.
// No dependencies; SVG keeps it sharp and small on phones.

const NS = 'http://www.w3.org/2000/svg';
const W = 800;
const PAD = 28;

function el(name, attrs = {}, parent) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

// Wrap text to lines that fit the board width (approximate char width).
function wrap(text, size, width) {
  const per = Math.max(10, Math.floor(width / (size * 0.52)));
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > per) {
      if (cur) lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

// ── Safe maths parser for graph ops: numbers, x, + - * / ^ ( ), implicit 2x ──
export function compileFn(src) {
  const s = String(src).replace(/\s+/g, '');
  if (!/^[0-9x+\-*/^().]*$/.test(s) || !s) throw new Error('bad function');
  let i = 0;
  const peek = () => s[i];
  function primary() {
    if (peek() === '(') { i++; const v = expr(); if (s[i] !== ')') throw new Error(')'); i++; return v; }
    if (peek() === 'x') { i++; return (x) => x; }
    if (peek() === '-') { i++; const v = power(); return (x) => -v(x); }
    const m = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    const c = parseFloat(m[0]);
    return () => c;
  }
  function power() { // right-associative ^ binds tighter than implicit multiplication
    const base = primary();
    if (peek() === '^') { i++; const e = power(); return (x) => Math.pow(base(x), e(x)); }
    return base;
  }
  function term() {
    let v = power();
    for (;;) {
      if (peek() === '*' || peek() === '/') {
        const op = s[i++]; const a = v, b = power();
        v = op === '*' ? (x) => a(x) * b(x) : (x) => a(x) / b(x);
      } else if (peek() === 'x' || peek() === '(') { // implicit: 2x, 3(x+1)
        const a = v, b = power(); v = (x) => a(x) * b(x);
      } else return v;
    }
  }
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++]; const a = v, b = term();
      v = op === '+' ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
    }
    return v;
  }
  const f = expr();
  if (i !== s.length) throw new Error('trailing');
  return f;
}

// Pick an x window that shows the interesting part of a curve: centred on the
// turning point nearest x = 0 (if any), keeping the y axis in view when close.
export function graphWindow(fnSrc, xmin = -5, xmax = 5) {
  const isDefault = xmin === -5 && xmax === 5;
  if (!isDefault) return [xmin, xmax];
  const f = compileFn(fnSrc);
  let best = null, prev = null, prevSlope = null;
  for (let k = 0; k <= 800; k++) {
    const x = -20 + k * 0.05, y = f(x);
    if (!Number.isFinite(y)) { prev = null; prevSlope = null; continue; }
    if (prev !== null) {
      const slope = y - prev;
      if (prevSlope !== null && Math.sign(slope) !== Math.sign(prevSlope) && slope !== 0) {
        const tx = x - 0.05;
        if (best === null || Math.abs(tx) < Math.abs(best)) best = tx;
      }
      prevSlope = slope;
    }
    prev = y;
  }
  if (best === null) return [-5, 5];
  const c = Math.round(best * 2) / 2;
  let lo = c - 4, hi = c + 4;
  if (Math.abs(c) <= 6) { lo = Math.min(lo, -1); hi = Math.max(hi, 1); }
  return [lo, hi];
}

export function plot(g, fnSrc, xmin, xmax, box, colors = {}) {
  const f = compileFn(fnSrc);
  const xs = [], ys = [];
  for (let k = 0; k <= 120; k++) {
    const x = xmin + (xmax - xmin) * k / 120;
    const y = f(x);
    if (Number.isFinite(y)) { xs.push(x); ys.push(y); }
  }
  let ymin = Math.min(...ys, 0), ymax = Math.max(...ys, 0);
  if (ymax - ymin < 1e-6) { ymax += 1; ymin -= 1; }
  const sx = (x) => box.x + (x - xmin) / (xmax - xmin) * box.w;
  const sy = (y) => box.y + box.h - (y - ymin) / (ymax - ymin) * box.h;
  const axis = colors.axis || 'rgba(244,241,232,.6)';
  el('line', { x1: sx(xmin), y1: sy(0), x2: sx(xmax), y2: sy(0), stroke: axis, 'stroke-width': 1.5 }, g);
  if (xmin < 0 && xmax > 0) el('line', { x1: sx(0), y1: box.y, x2: sx(0), y2: box.y + box.h, stroke: axis, 'stroke-width': 1.5 }, g);
  const d = xs.map((x, k) => `${k ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(ys[k]).toFixed(1)}`).join('');
  const path = el('path', { d, class: 'chalk-line', stroke: colors.curve || '#ffd77a' }, g);
  path.setAttribute('style', `stroke:${colors.curve || '#ffd77a'}`);
  const lblText = `y = ${fnSrc}`;
  const lblW = lblText.length * 8.6 + 12;
  // Backing plate so the label stays readable where the curve passes under it.
  el('rect', { x: box.x + box.w - lblW, y: box.y + 2, width: lblW, height: 22, rx: 4, fill: colors.plate || '#1e3a2f', opacity: 0.9 }, g);
  const lbl = el('text', { x: box.x + box.w - 6, y: box.y + 18, 'font-size': 16, 'text-anchor': 'end' }, g);
  lbl.textContent = lblText;
  if (colors.text) lbl.setAttribute('style', `fill:${colors.text}`);
  return { sx, sy, f, ymin, ymax, path };
}

export class Board {
  constructor(host, { onCite } = {}) {
    this.host = host;
    this.onCite = onCite || (() => {});
    this.svg = el('svg', { viewBox: `0 0 ${W} 420`, role: 'img', 'aria-label': 'Lesson board' });
    host.appendChild(this.svg);
    this.reset();
  }

  reset() {
    this.svg.innerHTML = '';
    this.y = PAD + 8;
    this.items = []; // every drawn op, by its index in the turn (for underline)
    this.resize();
  }

  resize() {
    const h = Math.max(420, this.y + PAD);
    this.svg.setAttribute('viewBox', `0 0 ${W} ${h}`);
  }

  // Reveal text a few characters at a time, like writing on the board.
  async _write(text, { x = PAD, size = 24, cls = '', speed = 1, instant = false } = {}) {
    const lines = wrap(text, size, W - x - PAD);
    const g = el('g', {}, this.svg);
    for (const line of lines) {
      this.y += size * 1.35;
      const t = el('text', { x, y: this.y, 'font-size': size, class: cls }, g);
      if (instant) { t.textContent = line; continue; }
      for (let k = 1; k <= line.length; k += 2) {
        t.textContent = line.slice(0, k);
        await sleep(14 / speed);
      }
      t.textContent = line;
    }
    this.y += size * 0.35;
    this.resize();
    return g;
  }

  async draw(op, { speed = 1, instant = false } = {}) {
    let node = null;
    switch (op.op) {
      case 'clear':
        this.reset();
        break;
      case 'title':
        node = await this._write(op.text, { size: 30, cls: 'title', speed, instant });
        break;
      case 'write':
        node = await this._write(op.text, { size: op.style === 'math' ? 24 : 22, cls: op.style === 'body' ? '' : op.style, speed, instant });
        break;
      case 'step': {
        const g = el('g', {}, this.svg);
        const top = this.y;
        const n = el('text', { x: PAD, y: top + 30, 'font-size': 24, class: 'stepn' }, g);
        n.textContent = `${op.n}.`;
        const inner = await this._write(op.text, { x: PAD + 40, size: 24, cls: 'math', speed, instant });
        g.appendChild(inner);
        node = g;
        break;
      }
      case 'box': {
        const g = await this._write(op.text, { x: PAD + 14, size: 28, cls: 'title', speed, instant });
        const bb = g.getBBox();
        el('rect', { x: bb.x - 12, y: bb.y - 8, width: bb.width + 24, height: bb.height + 16, rx: 8, class: 'boxed' }, g);
        this.y += 10;
        node = g;
        break;
      }
      case 'arrow': {
        const g = el('g', {}, this.svg);
        const yy = this.y + 22;
        el('path', { d: `M${PAD},${yy} L${PAD + 40},${yy} M${PAD + 30},${yy - 8} L${PAD + 40},${yy} L${PAD + 30},${yy + 8}`, class: 'chalk-line' }, g);
        g.appendChild(await this._write(op.text, { x: PAD + 54, size: 22, speed, instant }));
        node = g;
        break;
      }
      case 'underline': {
        const target = this.items[op.target];
        if (target) {
          const bb = target.getBBox();
          el('path', { d: `M${bb.x},${bb.y + bb.height + 4} q${bb.width / 2},6 ${bb.width},0`, class: 'chalk-line', style: 'stroke:#ffd77a' }, this.svg);
        }
        break;
      }
      case 'graph': {
        const g = el('g', {}, this.svg);
        const box = { x: PAD + 10, y: this.y + 14, w: W - 2 * PAD - 20, h: 220 };
        try { const [x0, x1] = graphWindow(op.fn, op.xmin ?? -5, op.xmax ?? 5); plot(g, op.fn, x0, x1, box); } catch { el('text', { x: PAD, y: this.y + 30 }, g).textContent = `y = ${op.fn}`; }
        this.y += 250;
        this.resize();
        node = g;
        break;
      }
      case 'cite': {
        const c = (this.citations || []).find((c) => c.passage_id === op.passage_id);
        const g = el('g', { class: 'cite', tabindex: 0, role: 'button' }, this.svg);
        const label = c ? `Source: ${c.material_title}, page ${c.page}` : 'Source';
        const yy = this.y + 10;
        const t = el('text', { x: PAD + 14, y: yy + 24 }, g);
        t.textContent = label;
        const w = label.length * 9.5 + 28;
        const r = el('rect', { x: PAD, y: yy, width: w, height: 34, rx: 17 }, g);
        g.insertBefore(r, t);
        g.addEventListener('click', () => c && this.onCite(c));
        g.addEventListener('keydown', (e) => { if (e.key === 'Enter' && c) this.onCite(c); });
        this.y += 50;
        this.resize();
        node = g;
        break;
      }
    }
    this.items.push(node);
    return node;
  }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ── Avatar: a light 2D face (about 2 KB) whose mouth moves while it speaks ──
export class Avatar {
  constructor(host) {
    const svg = el('svg', { viewBox: '0 0 120 120', class: 'avatar', 'aria-hidden': 'true' });
    el('circle', { cx: 60, cy: 60, r: 56, fill: '#1d7fc4' }, svg);
    el('circle', { cx: 60, cy: 64, r: 40, fill: '#8d5a3b' }, svg);
    el('path', { d: 'M22,52 q38,-42 76,0 q-6,-26 -38,-28 q-32,2 -38,28z', fill: '#241712' }, svg);
    this.eyes = [el('ellipse', { cx: 46, cy: 60, rx: 4, ry: 5, fill: '#1a1a1a' }, svg), el('ellipse', { cx: 74, cy: 60, rx: 4, ry: 5, fill: '#1a1a1a' }, svg)];
    this.mouth = el('ellipse', { cx: 60, cy: 82, rx: 10, ry: 2, fill: '#5a1f1f' }, svg);
    host.appendChild(svg);
    this._blink();
  }
  _blink() {
    setInterval(() => {
      this.eyes.forEach((e) => e.setAttribute('ry', 0.6));
      setTimeout(() => this.eyes.forEach((e) => e.setAttribute('ry', 5)), 130);
    }, 3800);
  }
  talk(on) {
    clearInterval(this._t);
    if (!on) { this.mouth.setAttribute('ry', 2); return; }
    this._t = setInterval(() => this.mouth.setAttribute('ry', 2 + Math.random() * 7), 110);
  }
  pulse() { // a mouth movement on each spoken word (speech boundary event)
    this.mouth.setAttribute('ry', 7 + Math.random() * 3);
    setTimeout(() => this.mouth.setAttribute('ry', 3), 90);
  }
}

// ── Player: runs a lesson turn step by step, keeping speech and board in step ──
export class LessonPlayer {
  constructor({ board, avatar, caption, onDone }) {
    Object.assign(this, { board, avatar, caption, onDone });
    this.voice = 'speechSynthesis' in window;
    this.muted = !this.voice;
    this.speed = 1;
    this._run = 0;
  }

  speak(text) {
    return new Promise((resolve) => {
      this.caption.textContent = text;
      if (this.muted || !this.voice) {
        this.avatar.talk(true);
        const ms = Math.min(9000, 380 * text.split(/\s+/).length / this.speed + 400);
        setTimeout(() => { this.avatar.talk(false); resolve(); }, ms);
        return;
      }
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.95 * this.speed;
      u.lang = 'en-GB';
      // Some phones and browsers never fire onstart/onend (no voice installed,
      // speech blocked): never let the lesson hang waiting for them.
      const est = Math.min(9000, 380 * text.split(/\s+/).length / this.speed + 400);
      let done = false, started = false;
      const finish = () => { if (done) return; done = true; clearTimeout(guard); this.avatar.talk(false); resolve(); };
      const guard = setTimeout(finish, est * 2.5 + 3000);
      setTimeout(() => { if (!started && !done) { this.avatar.talk(true); setTimeout(finish, est); } }, 1500);
      let fallback = false;
      u.onstart = () => { started = true; this.avatar.talk(true); };
      u.onboundary = () => { if (!fallback) { this.avatar.talk(false); fallback = true; } this.avatar.pulse(); };
      u.onend = u.onerror = finish;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    });
  }

  stop() { this._run++; if (this.voice) speechSynthesis.cancel(); this.avatar.talk(false); }

  async play(turn) {
    const run = ++this._run;
    this.board.reset();
    this.board.citations = turn.citations;
    for (const step of turn.steps) {
      if (run !== this._run) return;
      const speaking = this.speak(step.say);
      for (const op of step.board) {
        if (run !== this._run) return;
        await this.board.draw(op, { speed: this.speed });
      }
      await speaking;
      await sleep(250);
    }
    if (run === this._run && this.onDone) this.onDone(turn);
  }

  async showAll(turn) { // no animation: draw everything at once
    this.stop();
    this.board.reset();
    this.board.citations = turn.citations;
    for (const step of turn.steps) for (const op of step.board) await this.board.draw(op, { instant: true });
    this.caption.textContent = turn.steps.map((s) => s.say).join(' ');
  }
}
