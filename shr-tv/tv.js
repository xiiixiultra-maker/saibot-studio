/* Steven Shaw, vintage TV version: draws the CRT tube over the page and runs the channel changes.
   Additive only. It watches the page's own classes (home-on, home-dive, in) and never reaches into its code,
   so index.html and tv.html stay the same site. Styles are in tv.css. */
(() => {
'use strict';
const root = document.documentElement, body = document.body;
if (!root.classList.contains('tv')) return;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const q = new URLSearchParams(location.search);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/* how strong the look is: tv.css sets --tv (1 = the first cut, 0 = a plain screen); tv.html?tv=.8 tries another */
const qtv = parseFloat(q.get('tv'));
if (Number.isFinite(qtv)) root.style.setProperty('--tv', String(clamp(qtv, 0, 1)));
const strength = () => { const v = parseFloat(getComputedStyle(root).getPropertyValue('--tv')); return Number.isFinite(v) ? clamp(v, 0, 1) : 1; };

/* ---------- button look: "osd" (glitchy on-screen display) or "keys" (old push buttons) ----------
   tv.html?btn=keys picks one; the B key flips between them while reviewing. */
const LOOKS = ['osd', 'keys'];
let look = q.get('btn');
if (!LOOKS.includes(look)) { try { look = sessionStorage.getItem('shr_tv_btn'); } catch (e) { /* private mode */ } }
if (!LOOKS.includes(look)) look = 'osd';
root.dataset.btn = look;
addEventListener('keydown', (e) => {
  if ((e.key !== 'b' && e.key !== 'B') || e.metaKey || e.ctrlKey || e.altKey) return;
  look = LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length];
  root.dataset.btn = look;
  try { sessionStorage.setItem('shr_tv_btn', look); } catch (err) { /* private mode */ }
});

/* ---------- the overlay ---------- */
const tv = document.createElement('div');
tv.id = 'tv';
tv.setAttribute('aria-hidden', 'true');
tv.innerHTML = '<div class="tv-osd"><b></b><span></span></div><i class="tv-burst"></i>' +
  (reduce ? '' : '<div class="tv-on"><i></i><i></i><i></i></div>') +
  '<i class="tv-noise"></i><i class="tv-roll"></i><canvas class="tv-glass"></canvas>';
body.appendChild(tv);
const glass = tv.querySelector('.tv-glass'), osdEl = tv.querySelector('.tv-osd');

/* Keep the glass in front of everything, the project card included: the card is a <dialog> in the browser's
   top layer, so the tube joins the top layer too and steps back in front each time the card opens. */
const canPop = typeof tv.showPopover === 'function';
function restack() {
  if (!canPop) return;
  try { if (tv.matches(':popover-open')) tv.hidePopover(); tv.showPopover(); } catch (e) { /* stays a plain fixed layer */ }
}
if (canPop) { tv.setAttribute('popover', 'manual'); restack(); }
const card = document.getElementById('card');
if (card) new MutationObserver(() => { if (card.open) restack(); }).observe(card, { attributes: true, attributeFilter: ['open'] });

/* grain and snow: small random tiles, made once */
function noiseURL(size, alphaLo, alphaHi) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), im = g.createImageData(size, size), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i + 1] = d[i + 2] = Math.random() * 256 | 0;
    d[i + 3] = alphaLo + Math.random() * (alphaHi - alphaLo) | 0;
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL('image/png');
}
tv.querySelector('.tv-noise').style.backgroundImage = `url(${noiseURL(128, 255, 255)})`;
tv.querySelector('.tv-burst').style.backgroundImage =
  `repeating-linear-gradient(0deg,rgba(255,255,255,0) 0 9px,rgba(255,255,255,.16) 9px 12px,rgba(0,0,0,.3) 12px 15px),url(${noiseURL(128, 120, 255)})`;

/* ---------- the glass: drawn once per size ----------
   The tube bulges, so a straight line on the picture shows up bowed on the glass. The same bend draws the
   edge of the picture (pulled in at the corners) and every scan line, which is what reads as curved glass. */
let poly = [];
function inPoly(x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function draw() {
  const W = innerWidth, H = innerHeight;
  if (!W || !H) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(6e6 / (W * H)));
  glass.width = Math.round(W * dpr); glass.height = Math.round(H * dpr);
  const g = glass.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const lo = Math.min(W, H), k = strength();                           // k scales what lies on the picture, never the set
  const m = clamp(lo * 0.016, 5, 14);                                    // the bezel at its thinnest
  const cx = W / 2, cy = H / 2, hw = cx - m, hh = cy - m;
  const pinX = clamp(W * 0.026, 10, 44), pinY = clamp(H * 0.026, 10, 34);  // how far each edge pulls in by the corners
  const kx = 1 / (1 - pinX / hw) - 1, ky = 1 / (1 - pinY / hh) - 1;
  // picture point (-1..1 each way) -> where it lands on the glass, in px
  const map = (sx, sy) => {
    let px = sx, py = sy;
    for (let i = 0; i < 7; i++) { const nx = sx / (1 + kx * py * py), ny = sy / (1 + ky * px * px); px = nx; py = ny; }
    return [cx + px * hw, cy + py * hh];
  };
  // the picture's edge: a rounded rectangle, bent by the glass
  const rad = clamp(lo * 0.055, 16, 46), rx = rad / hw, ry = rad / hh;
  const outline = (k) => {                      // k = 1 is the picture's edge, a little less sits just inside it
    const pts = [];
    const arc = (ox, oy, a0) => { for (let i = 0; i <= 10; i++) { const a = a0 + i / 10 * Math.PI / 2; pts.push(map(k * (ox + Math.cos(a) * rx), k * (oy + Math.sin(a) * ry))); } };
    const edge = (x0, y0, x1, y1) => { for (let i = 1; i < 24; i++) { const t = i / 24; pts.push(map(k * (x0 + (x1 - x0) * t), k * (y0 + (y1 - y0) * t))); } };
    arc(-(1 - rx), -(1 - ry), Math.PI);          edge(-(1 - rx), -1, 1 - rx, -1);
    arc(1 - rx, -(1 - ry), -Math.PI / 2);        edge(1, -(1 - ry), 1, 1 - ry);
    arc(1 - rx, 1 - ry, 0);                      edge(1 - rx, 1, -(1 - rx), 1);
    arc(-(1 - rx), 1 - ry, Math.PI / 2);         edge(-1, 1 - ry, -1, -(1 - ry));
    return pts;
  };
  poly = outline(1);
  const tube = new Path2D(), bezel = new Path2D();
  bezel.rect(0, 0, W, H);
  poly.forEach(([x, y], i) => { if (i) { tube.lineTo(x, y); bezel.lineTo(x, y); } else { tube.moveTo(x, y); bezel.moveTo(x, y); } });
  tube.closePath(); bezel.closePath();

  g.clearRect(0, 0, W, H);
  g.save();
  g.clip(tube);
  // scan lines, each one bowed
  const pitch = clamp(Math.round(H / 270), 3, 5), rows = Math.ceil(2 * hh / pitch) + 2;
  g.beginPath();
  for (let j = -1; j <= rows; j++) {
    const sy = -1 + j * pitch / hh;
    for (let i = 0; i <= 18; i++) { const p = map(-1.04 + 2.08 * i / 18, sy); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }
  }
  g.lineWidth = pitch * 0.46; g.strokeStyle = `rgba(0,0,0,${.3 * k})`; g.stroke();
  // the phosphor stripes, barely there
  const stripe = document.createElement('canvas'); stripe.width = 3; stripe.height = 1;
  const sg = stripe.getContext('2d');
  [['255,40,40', .055], ['40,255,70', .045], ['60,90,255', .06]].forEach(([c, a], i) => { sg.fillStyle = `rgba(${c},${a * k})`; sg.fillRect(i, 0, 1, 1); });
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = g.createPattern(stripe, 'repeat'); g.fillRect(0, 0, glass.width, glass.height); g.restore();
  // the picture falls off toward the corners
  g.save(); g.translate(cx, cy); g.scale(hw, hh);
  const vg = g.createRadialGradient(0, 0, 0.5, 0, 0, 1.42);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(0.62, `rgba(0,0,0,${.16 * k})`); vg.addColorStop(1, `rgba(0,0,0,${.66 * k})`);
  g.fillStyle = vg; g.fillRect(-1.2, -1.2, 2.4, 2.4);
  g.restore();
  // the middle of the bulge catches the most light
  g.save(); g.translate(cx, cy); g.scale(hw, hh);
  const hot = g.createRadialGradient(0, -0.08, 0, 0, -0.08, 0.95);
  hot.addColorStop(0, `rgba(255,255,255,${.05 * k})`); hot.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hot; g.fillRect(-1.2, -1.2, 2.4, 2.4);
  g.restore();
  // thick glass: a faint second edge just inside the first
  const inner = new Path2D();
  outline(1 - clamp(11 / lo, 0.008, 0.03)).forEach(([x, y], i) => { if (i) inner.lineTo(x, y); else inner.moveTo(x, y); });
  inner.closePath();
  g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,255,255,.055)'; g.stroke(inner);
  // the deep shadow where the glass meets the mask
  g.save(); g.shadowColor = 'rgba(0,0,0,.9)'; g.shadowBlur = clamp(lo * 0.035, 12, 34) * dpr;
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,.95)'; g.stroke(tube); g.stroke(tube);
  g.restore();
  // color drifts apart at the edges: red on the left rim, cyan on the right
  [[0, '255,40,70'], [cx, '0,215,255']].forEach(([x0, c]) => {
    g.save(); g.beginPath(); g.rect(x0, 0, cx, H); g.clip();
    g.shadowColor = `rgba(${c},.55)`; g.shadowBlur = 10 * dpr; g.lineWidth = 3; g.strokeStyle = `rgba(${c},.2)`; g.stroke(tube);
    g.restore();
  });
  // a window somewhere in the room, on the glass
  g.save(); g.translate(cx - hw * 0.4, cy - hh * 0.56); g.rotate(-0.36 * Math.min(1, W / H)); g.scale(hw * 0.66, hh * 0.2);
  const gl = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gl.addColorStop(0, `rgba(255,255,255,${.085 * k})`); gl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gl; g.fillRect(-1, -1, 2, 2);
  g.restore();
  g.restore();

  // the set's plastic, around the glass
  const pl = g.createLinearGradient(0, 0, 0, H);
  pl.addColorStop(0, '#1b1b1d'); pl.addColorStop(0.5, '#0e0e0f'); pl.addColorStop(1, '#070708');
  g.fillStyle = pl; g.fill(bezel, 'evenodd');
  g.lineWidth = 2.5; g.strokeStyle = 'rgba(0,0,0,.95)'; g.stroke(tube);
  const lip = g.createLinearGradient(0, 0, W, H);
  lip.addColorStop(0, 'rgba(255,255,255,.3)'); lip.addColorStop(0.45, 'rgba(255,255,255,.05)'); lip.addColorStop(1, 'rgba(255,255,255,.12)');
  g.lineWidth = 1; g.strokeStyle = lip; g.stroke(tube);

  // tell the page how far in the corners are, so no button sits under the mask
  const ax = m + pinX * 0.85, ay = m + pinY * 0.85;
  let t = 0;
  while (t < 90 && !inPoly(ax + t - 6, ay + t - 6)) t++;
  root.style.setProperty('--tvx', Math.round(ax + t) + 'px');
  root.style.setProperty('--tvy', Math.round(ay + t) + 'px');
}
draw();
let rz = 0;
addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(draw, 140); });

/* ---------- TV sounds: real recordings (a radio's mode wheel, its power button, radio static) ----------
   Cut by _sound_source/build_tv_sfx.py. They play through the page's own sound output (SHR.audio, opened by
   make_tv.py), so the Sound button and its volume rule them too. Decoded up front so the first tap is in sync. */
const SFX = { ch: 'tv_channel.mp3', key: 'tv_key.mp3', zap: 'tv_zap.mp3' }, sfxBuf = {}, sfxLog = [];
(() => {
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OC || !window.fetch) return;
  const dec = new OC(1, 1, 44100);
  Object.entries(SFX).forEach(([k, f]) => fetch('sound/' + f).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
    .then((b) => new Promise((res, rej) => dec.decodeAudioData(b, res, rej))).then((d) => { sfxBuf[k] = d; }).catch(() => {}));
})();
function sfx(name, vol = 1, rate = 1) {
  const a = window.SHR && window.SHR.audio;                 // null while sound is off or has not been started by a tap
  if (!a || !sfxBuf[name]) return;
  try {
    const s = a.ctx.createBufferSource(); s.buffer = sfxBuf[name]; s.playbackRate.value = rate;
    const g = a.ctx.createGain(); g.gain.value = vol;
    s.connect(g).connect(a.out); s.start();                 // on the very first tap the output is still waking: this waits for it
    sfxLog.push(name);
  } catch (e) { /* no sound is fine */ }
}
/* the buttons: a key click for the push buttons, a tick of static for the on-screen ones */
const BTN = '#homeBtn,#soundBtn,#skip,.home-cta button,.links a:not(.soon),.links button,.card-actions a,.card-actions button';
document.addEventListener('click', (e) => {
  if (!e.target.closest || !e.target.closest(BTN)) return;
  if (look === 'keys') sfx('key', 0.7, 0.96 + Math.random() * 0.08); else sfx('zap', 0.45, 0.92 + Math.random() * 0.16);
}, true);

/* ---------- channels: each part of the site is one ---------- */
const CH = { home: ['CH 02', 'Arena cam'], court: ['CH 03', 'The shot'], work: ['CH 04', 'The rafters'] };
const view = () => (body.classList.contains('home-on') && !body.classList.contains('home-dive')) ? 'home'
  : body.classList.contains('in') ? 'work' : 'court';
let cur = view(), live = false, t1 = 0, t2 = 0, t3 = 0;
function osd(v) {
  osdEl.firstChild.textContent = CH[v][0]; osdEl.lastChild.textContent = CH[v][1];
  clearTimeout(t1); clearTimeout(t2);
  tv.classList.remove('osd-out'); tv.classList.add('osd-on');
  t1 = setTimeout(() => tv.classList.add('osd-out'), 2600);
  t2 = setTimeout(() => tv.classList.remove('osd-on', 'osd-out'), 3200);
}
function burst() {
  if (reduce) return;
  sfx('ch', 0.5, 0.95 + Math.random() * 0.1);             // knob clunk + snow, stepped like the picture
  clearTimeout(t3);
  tv.classList.remove('burst'); root.classList.remove('tv-jolt');
  void tv.offsetWidth;                                   // restart the animations
  tv.classList.add('burst'); root.classList.add('tv-jolt');
  t3 = setTimeout(() => { tv.classList.remove('burst'); root.classList.remove('tv-jolt'); }, 420);
}
new MutationObserver(() => {
  const v = view();
  if (v === cur) return;
  cur = v;
  if (!live) return;
  burst(); osd(v);
}).observe(body, { attributes: true, attributeFilter: ['class'] });
setTimeout(() => {                                       // once the set has warmed up
  live = true; osd(cur);
  const on = tv.querySelector('.tv-on'); if (on) on.remove();
}, reduce ? 0 : 1300);

window.SHRTV = { get look() { return look; }, get view() { return cur; }, get strength() { return strength(); }, draw, burst,
  get sfx() { return { loaded: Object.keys(sfxBuf).sort(), secs: Object.values(sfxBuf).map((b) => +b.duration.toFixed(2)), log: sfxLog.slice(-12) }; } };   // for the checks
})();
