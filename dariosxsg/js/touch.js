// Phone controls: a steering wheel on the left thumb (turn it like a wheel: the further you turn, the harder
// it steers; it springs back to centre when you let go), GAS and BRAKE pedals on the right (each finger
// presses the pedal it is over and can slide from one to the other), N2O above the pedals, camera up top.
// Brake + gas at a standstill = launch control (the handbrake on a keyboard).
const LOCK = 110;          // degrees of wheel turn for full lock

export class Touch {
  constructor(keys, onCam) {
    this.keys = keys;
    this.held = { gas: false, brake: false, nitro: false };
    this.on = false;
    this.was = false;
    const el = document.getElementById('touch');
    this.el = el;
    for (const b of el.querySelectorAll('[data-k]')) {
      const k = b.dataset.k;
      const down = e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_) { } this.held[k] = true; b.classList.add('down'); if (k === 'cam') onCam(); };
      const up = e => { e.preventDefault(); this.held[k] = false; b.classList.remove('down'); };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
    }

    // pedals: one pointer per finger, each pressing the nearest pedal (so a thumb can roll gas -> brake)
    this.pedals = [...el.querySelectorAll('[data-p]')];
    this.fingers = new Map();
    const box = el.querySelector('[data-pedals]');
    const pick = (x, y) => {
      let best = null, bd = 1e9;
      for (const p of this.pedals) {
        const r = p.getBoundingClientRect();
        const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
        const d = Math.hypot(dx, dy);
        if (d < bd) { bd = d; best = p.dataset.p; }
      }
      return bd < 46 ? best : null;          // slid well off the pedals = lifted
    };
    box.addEventListener('pointerdown', e => {
      e.preventDefault();
      try { box.setPointerCapture(e.pointerId); } catch (_) { }
      this.fingers.set(e.pointerId, pick(e.clientX, e.clientY)); this.syncPedals();
    });
    box.addEventListener('pointermove', e => {
      if (!this.fingers.has(e.pointerId)) return;
      const p = pick(e.clientX, e.clientY);
      if (p !== this.fingers.get(e.pointerId)) { this.fingers.set(e.pointerId, p); this.syncPedals(); }
    });
    const lift = e => { if (this.fingers.delete(e.pointerId)) this.syncPedals(); };
    box.addEventListener('pointerup', lift);
    box.addEventListener('pointercancel', lift);
    box.addEventListener('lostpointercapture', lift);

    // steering wheel: follow the finger's angle around the hub
    const wh = el.querySelector('[data-wheel]');
    this.wheelEl = wh;
    this.rot = wh.querySelector('.wheel-rot');
    this.ang = 0; this.drawn = null; this.wheelId = null; this.lastA = null;
    wh.addEventListener('pointerdown', e => {
      e.preventDefault();
      if (this.wheelId !== null) return;
      try { wh.setPointerCapture(e.pointerId); } catch (_) { }
      this.wheelId = e.pointerId; this.lastA = this.angleAt(e); wh.classList.add('down');
    });
    wh.addEventListener('pointermove', e => {
      if (e.pointerId !== this.wheelId) return;
      const a = this.angleAt(e);
      if (a === null || this.lastA === null) { this.lastA = a; return; }
      let d = a - this.lastA;
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      this.lastA = a;
      this.ang = Math.max(-LOCK, Math.min(LOCK, this.ang + d));
    });
    const letGo = e => { if (e.pointerId !== this.wheelId) return; this.wheelId = null; this.lastA = null; wh.classList.remove('down'); };
    wh.addEventListener('pointerup', letGo);
    wh.addEventListener('pointercancel', letGo);
    wh.addEventListener('lostpointercapture', letGo);
    for (const n of [el, ...el.querySelectorAll('*')]) n.addEventListener('contextmenu', e => e.preventDefault());

    // No page zoom mid-run. iOS Safari ignores user-scalable=no and doesn't always honour touch-action: none, and on an
    // iPhone the whole page zoomed in mid-race with the pedals off screen. The controls and the 3D view (all pointer
    // events) keep their touches from the browser, and two-finger gestures never become a pinch. If the page is
    // zoomed anyway, a pinch out still gets through.
    const vv = window.visualViewport;
    const zoomed = () => !!vv && vv.scale > 1.01;
    const keep = e => { if (e.cancelable && !zoomed()) e.preventDefault(); };
    document.addEventListener('touchstart', e => { if (el.contains(e.target) || e.target instanceof HTMLCanvasElement) keep(e); }, { passive: false });
    document.addEventListener('touchmove', e => { if (e.touches.length > 1) keep(e); }, { passive: false });
    for (const g of ['gesturestart', 'gesturechange']) document.addEventListener(g, keep, { passive: false });
    // still zoomed (an older iPhone, or Zoom on in Accessibility): pin the controls to what's on screen so the wheel
    // and pedals stay under the thumbs, with a note on how to get back
    if (vv) {
      el.style.transformOrigin = '0 0';
      const pin = () => {
        const z = zoomed();
        el.style.transform = z ? `translate(${vv.offsetLeft}px, ${vv.offsetTop}px) scale(${1 / vv.scale})` : '';
        el.classList.toggle('zoomed', z);
      };
      vv.addEventListener('resize', pin);
      vv.addEventListener('scroll', pin);
    }

    const enable = () => { if (!this.on) { this.on = true; document.body.classList.add('touch'); } };
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch')) enable();
    addEventListener('touchstart', enable, { passive: true, once: true });
  }

  // finger angle around the wheel's hub in degrees (clockwise on screen = positive); null near the hub
  angleAt(e) {
    const r = this.wheelEl.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.12) return null;
    return Math.atan2(dy, dx) * 180 / Math.PI;
  }

  syncPedals() {
    const on = new Set(this.fingers.values());
    for (const p of this.pedals) {
      const d = on.has(p.dataset.p);
      p.classList.toggle('down', d);
      this.held[p.dataset.p] = d;
    }
  }

  show(v) { this.el.classList.toggle('hidden', !v || !this.on); }

  // called every frame before physics; only writes keys while a finger is down (or the wheel is still
  // returning to centre) so the keyboard still works
  update(speed, dt = 1 / 60) {
    if (!this.on) return;
    if (this.wheelId === null && this.ang !== 0) {
      this.ang *= Math.exp(-dt * 11);
      if (Math.abs(this.ang) < 0.4) this.ang = 0;
    }
    if (this.ang !== this.drawn) { this.rot.style.transform = 'rotate(' + this.ang.toFixed(1) + 'deg)'; this.drawn = this.ang; }
    const h = this.held, k = this.keys;
    const steering = this.wheelId !== null || this.ang !== 0;
    const any = h.gas || h.brake || h.nitro || steering;
    if (!any && !this.was) return;
    this.was = any;
    const x = Math.max(-1, Math.min(1, this.ang / LOCK));
    // car steer: + = left; a slight curve gives finer control near centre
    k.steerAxis = steering ? -Math.sign(x) * Math.pow(Math.abs(x), 1.25) : undefined;
    k.up = h.gas; k.nitro = h.nitro;
    const launch = h.brake && h.gas && speed < 1;
    k.hb = launch;
    k.down = h.brake && !launch;
  }
}
