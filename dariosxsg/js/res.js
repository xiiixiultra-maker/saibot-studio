// Resolution: how sharp the 3D is drawn (canvas pixels per screen point, "dpr"), and a governor that keeps it as
// sharp as the device can hold. Phones used to be fixed at 1 (soft, stepped edges) and the old governor halved that
// again whenever frames came slow, even when resolution was not the reason (an iPhone in Low Power Mode draws 30
// frames a second whatever you do). Now, for the game (main.js) and the shop (shop.js): start from a value that
// suits the scene (2x for the race, 1.5x for the shop, which costs several times the race per pixel), climb to the
// screen's own density inside a pixel budget while frames hold, and step down only if a lower resolution really
// buys frames back. Everything is counted in time, not frames, and the further off the pace the bigger the step, so
// a slow device is answered within about a second. Where a device settles is remembered for its next visit.
// (Timing one drawn frame to pick the start was tried and dropped: gl.finish() came back in 1.3 ms for a frame that
// takes 18, and reading a pixel back added 20 ms of its own.)

// Most pixels a phone draws (every pixel costs ~37 bytes of render targets). 3.05 million = a standard iPhone's own
// screen exactly (390x844 at 3x), so its picture is not resampled at all; the big Max / Ultra screens land near 2.7x.
const PHONE_PIXELS = 3.05e6;
const FRAME_60 = 1000 / 60;

export function maxDpr(tier, w = innerWidth, h = innerHeight, dpr = window.devicePixelRatio || 1) {
  if (tier === 'high') return Math.min(dpr, 2);
  if (tier === 'mid') return Math.min(dpr, 1);
  return Math.max(1, Math.min(dpr, 3, Math.sqrt(PHONE_PIXELS / Math.max(1, w * h))));
}

// The pace one scene learned (30 fps in Low Power Mode) is handed to the next: the shop finds it out first, so the
// race does not have to test for it again in the first seconds of the run.
let learned = null;

const mem = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
};

export class Resolution {
  // apply(dpr) sets the renderer + post chain to that dpr. forced: a fixed dpr (tests, ?dpr=). frozen: never moves (?fixedres).
  // start: where a phone begins on its first visit (default 2x).
  constructor({ tier, apply, key = 'd79-dpr', forced = null, frozen = false, hint = true, start: first = 2 }) {
    this.tier = tier; this.apply = apply; this.key = key; this.frozen = frozen || forced !== null;
    this.max = maxDpr(tier);
    this.min = tier === 'low' ? Math.min(1, this.max) : this.max * 0.5;
    // phones hold 46 fps or better before giving up sharpness; computers keep the old rule (33 fps)
    this.slowK = tier === 'low' ? 1.3 : 1.8;
    let start = tier === 'low' ? Math.min(this.max, first) : this.max;
    const saved = this.frozen ? null : mem.get(key);
    this.saved = saved && saved.t === tier && saved.d > 0 ? saved.d : null;        // where this device settled last time
    if (this.saved) start = this.saved;
    this.dpr = forced !== null ? forced : Math.min(this.max, Math.max(this.min, start));
    this.pace = FRAME_60;            // ms a frame takes when nothing we control holds it back (33 in Low Power Mode)
    this.hint = hint;
    if (hint && learned && performance.now() - learned.at < 180000) this.pace = learned.pace;
    this.ceil = this.max; this.ceilAt = 0; this.ceilWait = 60;
    this.probeAt = 45; this.probeWait = 45;
    this.win = []; this.wsum = 0;                       // the last half second of frame times
    this.clock = 0; this.quietTo = 1500; this.quietN = 3;       // the first second and a half after loading says nothing
    this.spikes = 0; this.t = 0; this.slowT = 0; this.fastT = 0; this.quickT = 0;
    this.trial = null; this.up = null; this.changes = 0; this.log = [];
    this.apply(this.dpr);
  }

  get avg() { return this.win.length ? this.wsum / this.win.length : this.pace; }
  learn(pace) { this.pace = pace; if (this.hint) learned = { pace, at: performance.now() }; }
  info() { return { tier: this.tier, dpr: +this.dpr.toFixed(3), max: +this.max.toFixed(3), min: +this.min.toFixed(3), pace: +this.pace.toFixed(1), avg: +this.avg.toFixed(1), changes: this.changes, log: this.log.slice(-14) }; }
  rest(ms = 250) { this.win.length = 0; this.wsum = 0; this.quietTo = this.clock + ms; this.quietN = 2; this.slowT = this.fastT = this.quickT = 0; }

  set(dpr, why) {
    dpr = Math.min(this.max, Math.max(this.min, dpr));
    if (Math.abs(dpr - this.dpr) < 0.01) return false;
    this.dpr = dpr; this.changes++;
    this.log.push([+this.t.toFixed(1), +dpr.toFixed(2), why]);
    this.apply(dpr);
    this.rest();
    if (!this.frozen && !this.trial) mem.set(this.key, { t: this.tier, d: +dpr.toFixed(2) });
    return true;
  }

  // the window changed size or turned (the caller has already resized the renderer): the pixel budget may give a new ceiling
  resize() {
    const m = maxDpr(this.tier);
    if (Math.abs(m - this.max) < 0.01) return;
    const k = m / this.max;
    this.max = m; this.min = this.tier === 'low' ? Math.min(1, m) : m * 0.5; this.ceil = Math.min(m, this.ceil * k);
    if (this.frozen) return;
    const d = Math.min(this.max, Math.max(this.min, this.dpr));
    if (Math.abs(d - this.dpr) > 0.01) { this.dpr = d; this.apply(d); }
    this.trial = null; this.up = null; this.rest();
  }

  // call at the top of every drawn frame, before rendering, with the time since the last frame in ms
  frame(ms) {
    if (this.frozen) return;
    if (!(ms > 0) || ms > 1000) { this.rest(100); return; }        // a hidden tab or a long stall, not the GPU
    this.clock += ms;
    if (this.quietN > 0) this.quietN--;
    if (this.clock < this.quietTo || this.quietN > 0) return;
    // a lone long frame (a picture reaching the GPU, the browser tidying memory) is not the pace: only a run of them is
    if (ms > Math.max(100, this.avg * 2.5)) { if (++this.spikes < 5) return; } else this.spikes = 0;
    const dt = ms / 1000; this.t += dt;
    this.win.push(ms); this.wsum += ms;
    while (this.win.length > 3 && this.wsum - this.win[0] >= 500) this.wsum -= this.win.shift();

    // a step down is on trial: did it buy frames back?
    if (this.trial) {
      const tr = this.trial; tr.n++; tr.sum += ms;
      if (tr.n < 6 || tr.sum < 900) return;
      const after = tr.sum / tr.n;
      if (after <= tr.before * 0.9) {                       // yes: stay down here
        this.trial = null;
        if (tr.probe) { this.learn(FRAME_60); this.probeWait = 45; }
        mem.set(this.key, { t: this.tier, d: +this.dpr.toFixed(2) });
        return;
      }
      if (!tr.deep && this.dpr * 0.7 >= this.min - 0.01) {   // one test can be fooled by a busy moment: go deeper once before deciding
        tr.deep = true; tr.n = 0; tr.sum = 0;
        this.set(this.dpr * 0.7, 'down: deeper test');
        return;
      }
      // no: the pixel count is not what limits this device (Low Power Mode's 30 fps, or the processor).
      // Go back up and take this pace as normal.
      this.trial = null;
      this.learn(Math.min(36, Math.max(FRAME_60, Math.min(after, tr.before))));      // never accept worse than a 30 fps pace
      this.set(tr.from, 'back: lower res did not help');
      this.probeAt = this.t + this.probeWait; this.probeWait = Math.min(360, this.probeWait * 2);
      return;
    }
    if (this.wsum < 400 || this.win.length < 3) return;
    const avg = this.avg;
    // frames are coming faster than the pace we believed in (Low Power Mode went off): believe the faster one
    if (avg < this.pace * 0.85) { this.quickT += dt; if (this.quickT > 1.5) { this.learn(Math.max(FRAME_60, avg)); this.quickT = 0; } } else this.quickT = 0;
    const line = this.pace * this.slowK, slow = avg > line, onPace = avg < this.pace * 1.08;
    if (slow) { this.slowT += dt; this.fastT = 0; } else if (onPace) { this.fastT += dt; this.slowT = 0; } else { this.slowT = this.fastT = 0; }
    if (this.t > this.ceilAt && this.ceil < this.max) this.ceil = this.max;       // a level that was too much earlier gets another try

    const over = avg / line;                                // 1 = right at the line, 2 = half the frame rate we want
    if (this.slowT > (over > 1.5 ? 0.5 : 1.0)) {
      this.slowT = 0;
      if (this.up && this.t - this.up.t < 6) {
        // we had just stepped up and it got slow: that level is too much right now
        this.ceil = this.up.from; this.ceilAt = this.t + this.ceilWait; this.ceilWait = Math.min(480, this.ceilWait * 2);
        const from = this.up.from; this.up = null;
        this.set(from, 'back: too slow up there');
      } else if (this.dpr > this.min + 0.01) {
        // the further off the pace, the bigger the step (0.6 = about a third of the pixels)
        const from = this.dpr, before = avg, to = Math.max(this.min, this.dpr * (over > 2.2 ? 0.6 : over > 1.5 ? 0.72 : 0.85));
        // a real step goes on trial (did it help?); the last sliver down to the floor is too small to judge by
        if (to / from < 0.93) this.trial = { from, before, n: 0, sum: 0 };
        if (!this.set(to, 'down: slow')) this.trial = null;
      }
      return;
    }
    // under 50 fps at a pace we once accepted: check now and then that a lower resolution still does not help
    if (!slow && avg > FRAME_60 * 1.2 && this.pace > FRAME_60 * 1.1 && this.t > this.probeAt && this.dpr > this.min + 0.01) {
      const from = this.dpr, before = avg;
      this.probeAt = this.t + this.probeWait;
      this.trial = { from, before, n: 0, sum: 0, probe: true };
      if (!this.set(this.dpr * 0.72, 'probe')) this.trial = null;
      return;
    }
    const top = Math.min(this.max, this.ceil);
    if (this.fastT > (this.t < 25 ? 2.5 : 5) && this.dpr < top - 0.01) {
      this.fastT = 0;
      const from = this.dpr;
      if (this.set(Math.min(top, this.dpr * 1.15), 'up: on pace')) this.up = { from, t: this.t };
    }
  }
}
