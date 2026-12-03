// Phone controls: steer on the left thumb, gas / brake / nitro on the right, camera up top.
// Brake + gas at a standstill = launch control (the handbrake on a keyboard).
export class Touch {
  constructor(keys, onCam) {
    this.keys = keys;
    this.held = { left: false, right: false, gas: false, brake: false, nitro: false };
    this.on = false;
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
      b.addEventListener('contextmenu', e => e.preventDefault());
    }
    const enable = () => { if (!this.on) { this.on = true; document.body.classList.add('touch'); } };
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch')) enable();
    addEventListener('touchstart', enable, { passive: true, once: true });
  }

  show(v) { this.el.classList.toggle('hidden', !v || !this.on); }

  // called every frame before physics; only writes keys while a finger is down so the keyboard still works
  update(speed) {
    if (!this.on) return;
    const h = this.held, k = this.keys;
    const any = h.left || h.right || h.gas || h.brake || h.nitro;
    if (!any && !this.was) return;
    this.was = any;
    k.left = h.left; k.right = h.right; k.up = h.gas; k.nitro = h.nitro;
    const launch = h.brake && h.gas && speed < 1;
    k.hb = launch;
    k.down = h.brake && !launch;
  }
}
