// Online scores: run tickets, the name card, the end card and the leaderboard overlay.
// Server = the drop79-scores Worker (Cloudflare). Every finished run is saved; runs with a name go on the board.
const params = new URLSearchParams(location.search);
export const API = params.get('api') ||
  (/(^|\.)saibot\.studio$/.test(location.hostname) ? 'https://drop79-scores.saibot-studio.workers.dev' : 'http://127.0.0.1:8792');
export const PLAY_URL = 'https://saibot.studio/dariosxsg/';
const SALT = '79d-mango-7Qx2-causeway';
const $ = id => document.getElementById(id);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } },
};

function deviceId() {
  let d = store.get('d79-device');
  if (!d || !/^[a-z0-9]{8,40}$/.test(d)) {
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789', b = crypto.getRandomValues(new Uint8Array(20));
    d = [...b].map(x => abc[x % abc.length]).join('');
    store.set('d79-device', d);
  }
  return d;
}

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function post(path, body, ms = 8000) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    return await r.json();
  } finally { clearTimeout(to); }
}

// the marketing-email consent shown on the name card; the exact line is saved with each sign-up
export const CONSENT = "I agree to get marketing emails from Shoe Gallery and Dario's Auto Paint & Body Shop. I can unsubscribe anytime.";
const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
export const validEmail = s => EMAIL_RE.test(s) && s.length <= 100;
const NAME_RE = /^[A-Za-zÀ-ÿ0-9 ._'!&-]{2,14}$/;
export const validName = s => NAME_RE.test(s) && /[A-Za-zÀ-ÿ0-9]/.test(s);
const cleanIg = s => String(s || '').trim().toLowerCase().replace(/^@/, '').replace(/^(https?:\/\/)?(www\.)?instagram\.com\//, '').replace(/[/?#].*$/, '');

export class Scores {
  constructor() {
    this.device = deviceId();
    this.name = store.get('d79-name') || '';
    this.ig = store.get('d79-ig') || '';
    this.email = store.get('d79-email') || '';
    this.agree = store.get('d79-agree') === CONSENT;    // agreed to this exact line before
    if (!this.email || !this.agree) this.name = '';     // players named before email was required sign up again
    this.skipped = false;           // "Skip" lasts the visit
    this.run = null;
    this.last = null;               // the last finished run (for "Put me on the board" and retries)
  }

  get needsName() { return !this.name && !this.skipped; }
  get player() { return this.name ? { name: this.name, ig: this.ig, email: this.email, agree: this.agree, consent: CONSENT } : { name: '', ig: '' }; }

  setPlayer(name, ig, email) {
    this.name = name; this.ig = cleanIg(ig); this.email = String(email || '').trim().toLowerCase(); this.agree = true;
    store.set('d79-name', name); store.set('d79-ig', this.ig); store.set('d79-email', this.email); store.set('d79-agree', CONSENT);
  }
  forget() { this.name = ''; this.ig = ''; this.email = ''; this.agree = false; ['d79-name', 'd79-ig', 'd79-email', 'd79-agree'].forEach(k => store.del(k)); this.skipped = false; }

  // a run starts at "Start engine" or a restart; the ticket comes back while you drive
  startRun() {
    const run = this.run = { ticket: null, cp: false, done: false };
    run.ready = post('/api/start', { device: this.device })
      .then(r => { if (r && r.ok) run.ticket = r.ticket; else run.err = (r && r.error) || 'start'; })
      .catch(() => { run.err = 'offline'; });
    return run;
  }

  // the drop landed: the scored window starts
  async checkpoint() {
    const run = this.run;
    if (!run || run.cp) return;
    run.cp = true;
    await run.ready;
    if (run.ticket) post('/api/cp', { ticket: run.ticket }).catch(() => { });
  }

  async finish(score, stats) {
    const run = this.run;
    if (!run || run.done) return null;
    run.done = true;
    await run.ready;
    const st = { ...stats, air: Math.round(stats.air * 10) / 10 };
    this.last = { run, score, stats: st, res: null };
    if (!run.ticket) return (this.last.res = { ok: false, offline: true });
    const sig = await sha([run.ticket, score, st.mangoes | 0, st.boosts | 0, Math.round(st.air * 10), st.spins | 0, SALT].join('|'));
    const body = { ticket: run.ticket, device: this.device, ...this.player, score, stats: st, sig };
    this.last.body = body;
    return (this.last.res = await this.send('/api/score', body));
  }

  async send(path, body) {
    for (let i = 0; i < 3; i++) {
      try { return await post(path, body); } catch (e) { await new Promise(r => setTimeout(r, 800 * (i + 1))); }
    }
    return { ok: false, offline: true };
  }

  async retry() {
    const l = this.last;
    if (!l || !l.body) return null;
    return (l.res = await this.send('/api/score', l.body));
  }

  // name a run that was saved without one
  async claim() {
    const l = this.last;
    if (!l || !l.run.ticket || !this.name) return { ok: false };
    return (l.res = await this.send('/api/claim', { ticket: l.run.ticket, device: this.device, ...this.player }));
  }

  async board(n = 10) {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(API + '/api/board?n=' + n + '&me=' + this.device, { signal: ctl.signal });
      return await r.json();
    } catch (e) { return { ok: false }; } finally { clearTimeout(to); }
  }
}

// ------------------------------------------------------------------ UI helpers
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const fmt = n => Number(n || 0).toLocaleString('en-US');

// the name card: resolves with true (named) or false (skipped)
export function askName(scores, { title = 'Put your name on the board', go = "Let's drive", skip = 'Skip' } = {}) {
  return new Promise(resolve => {
    const card = $('namecard');
    $('nc-title').textContent = title;
    $('nc-go').textContent = go;
    $('nc-skip').textContent = skip;
    $('nc-name').value = scores.name; $('nc-ig').value = scores.ig ? '@' + scores.ig : '';
    $('nc-email').value = scores.email || '';
    $('nc-consent').textContent = CONSENT;
    $('nc-agree').checked = !!(scores.agree && scores.name);
    $('nc-agree').onchange = () => { if ($('nc-agree').checked) $('nc-err').textContent = ''; };
    $('nc-err').textContent = '';
    card.classList.remove('hidden');
    setTimeout(() => { try { $('nc-name').focus({ preventScroll: true }); } catch (e) { } }, 60);
    const done = v => { card.classList.add('hidden'); $('nc-go').onclick = $('nc-skip').onclick = $('nc-form').onsubmit = null; resolve(v); };
    $('nc-form').onsubmit = e => {
      e.preventDefault();
      const n = $('nc-name').value.trim().replace(/\s+/g, ' ');
      if (!validName(n)) { $('nc-err').textContent = '2 to 14 letters or numbers.'; return; }
      const em = $('nc-email').value.trim().toLowerCase();
      if (!validEmail(em)) { $('nc-err').textContent = 'Add your email to get on the board.'; return; }
      const ig = cleanIg($('nc-ig').value);
      if (ig && !/^[a-z0-9._]{1,30}$/.test(ig)) { $('nc-err').textContent = 'That IG handle looks off.'; return; }
      if (!$('nc-agree').checked) { $('nc-err').textContent = 'Tick the box to sign up.'; return; }
      scores.setPlayer(n, ig, em);
      done(true);
    };
    $('nc-go').onclick = () => $('nc-form').requestSubmit ? $('nc-form').requestSubmit() : $('nc-form').onsubmit(new Event('submit'));
    $('nc-skip').onclick = () => { scores.skipped = true; done(false); };
  });
}

export function renderBoard(el, b, emptyText = 'No scores yet. Be the first.') {
  if (!b || !b.ok) { el.innerHTML = '<div class="b-empty">The board is offline right now.</div>'; return; }
  if (!b.top.length) { el.innerHTML = '<div class="b-empty">' + emptyText + '</div>'; return; }
  el.innerHTML = b.top.map(r => '<div class="b-row' + (r.me ? ' me' : '') + '"><span class="b-rank">' + r.rank + '</span><span class="b-name">' + esc(r.name) +
    '</span><span class="b-score">' + fmt(r.score) + '</span></div>').join('') +
    (b.me && !b.top.some(r => r.me) ? '<div class="b-row me"><span class="b-rank">' + b.me.rank + '</span><span class="b-name">You</span><span class="b-score">' + fmt(b.me.best) + '</span></div>' : '');
}

// the end card's status line from the server's answer
export function resultLine(res, scores) {
  if (!res) return '';
  if (res.offline || !res.ok) return 'Couldn’t reach the board. <button class="link" data-act="retry">Try again</button>';
  if (res.held) return 'Saved. Big runs get a quick check before they show on the board.';
  if (!res.named) return '';
  const me = res.me;
  let s = 'Saved as <b>' + esc(scores.name) + '</b>.';
  if (me) s += ' <b>#' + me.rank + '</b> on the board' + (me.best > res.score ? ' (your best: ' + fmt(me.best) + ')' : '') + '.';
  if (res.players > 1) s += ' Out of ' + fmt(res.players) + ' drivers.';
  if (me && me.rank > 1 && res.top) s += ' ' + fmt(res.top) + ' is the score to beat.';
  if (me && me.rank === 1) s += ' You’re the one to beat.';
  return s;
}
