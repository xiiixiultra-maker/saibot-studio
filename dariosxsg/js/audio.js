// Audio: the song (intro loops in the city, the drop lands on a bar line once you hit the bridge),
// real Porsche engine recordings (CC0 Freesound) pitched by rpm, and a spectrum for the visualizer.
// The scored game runs on track 1 (every run gets the same song). ?track2 adds the second song for free driving.
export const SONGS = [
  { file: 'song_rugah_a.m4a', title: 'RUGAH RAHJ', sub: 'track 1', beat: 60 / 125, bar: 4, drop: 15.37, end: 61.45, sections: [15.37, 30.73, 46.09] },
];
if (new URLSearchParams(location.search).has('track2'))
  SONGS.push({ file: 'song_rugah_b.m4a', title: 'TRACK 2', sub: 'track 2', beat: 0.3743, bar: 4, drop: 11.953, end: 83.80, sections: [11.953, 23.93, 35.9, 47.88, 59.86, 71.83] });

export class Audio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.songIdx = 0;
    this.musicOn = true;
  }

  // create + resume the context inside a tap (iPhone), before init: the shop's "Drive it" calls this
  unlock() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  async init(base) {
    const ctx = this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
    this.master.connect(comp).connect(ctx.destination);
    // music chain: source -> filter (muffled in the city) -> gain -> master, tapped by the analyser
    this.musicFilter = ctx.createBiquadFilter(); this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 700; this.musicFilter.Q.value = 0.8;
    this.musicGain = ctx.createGain(); this.musicGain.gain.value = 0.0;
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.72;
    this.musicFilter.connect(this.musicGain).connect(this.master);
    this.musicTap = ctx.createGain();
    this.musicTap.connect(this.analyser);
    const sink = ctx.createGain(); sink.gain.value = 0;      // keeps the analyser pulled in every browser
    this.analyser.connect(sink).connect(ctx.destination);
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    // engine chain
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 2400;
    this.engineFilter.connect(this.engineGain).connect(this.master);
    const load = async f => ctx.decodeAudioData(await (await fetch(base + f)).arrayBuffer());
    const names = ['ignite', 'idle', 'high', 'rev', 'off'];
    const bufs = await Promise.all(names.map(n => load(n + '.wav')));
    this.buf = Object.fromEntries(names.map((n, i) => [n, bufs[i]]));
    this.songBufs = await Promise.all(SONGS.map(s => load(s.file)));
    const fx = ['whoosh', 'click', 'thud'];
    const fxb = await Promise.all(fx.map(n => load(n + '.mp3').catch(() => null)));
    this.fx = Object.fromEntries(fx.map((n, i) => [n, fxb[i]]));
    this.ready = true;
  }

  // one-shot effects (boost whoosh, mango pickup click, landing thud)
  sfx(name, gain = 0.8, rate = 1) {
    const b = this.fx && this.fx[name];
    if (!b || !this.ctx) return;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = gain;
    s.connect(g).connect(this.master); s.start();
  }

  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume(); }

  // ---------------- engine
  startEngine() {
    const ctx = this.ctx, t = ctx.currentTime;
    const ig = ctx.createBufferSource(); ig.buffer = this.buf.ignite;
    const igG = ctx.createGain(); igG.gain.value = 0.9;
    ig.connect(igG).connect(this.master); ig.start(t);
    const mk = (b) => { const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; const g = ctx.createGain(); g.gain.value = 0; s.connect(g).connect(this.engineFilter); s.start(t + 1.5); return { s, g }; };
    this.idle = mk(this.buf.idle);
    this.high = mk(this.buf.high);
    this.engineGain.gain.setValueAtTime(0, t);
    this.engineGain.gain.linearRampToValueAtTime(0.75, t + 2.0);
    this.engineOn = true;
  }

  rev(level = 0.8) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = this.buf.rev;
    const g = ctx.createGain(); g.gain.value = level;
    s.playbackRate.value = 0.95 + Math.random() * 0.1;
    s.connect(g).connect(this.master); s.start();
  }

  updateEngine(rpm, thr, shifting, muted) {
    if (!this.engineOn) return;
    const t = this.ctx.currentTime;
    const x = Math.min(1, Math.max(0, (rpm - 2600) / 3800));
    const idleRate = Math.min(3.2, Math.max(0.8, Math.pow(rpm / 950, 0.72)));
    const highRate = Math.min(1.9, Math.max(0.55, Math.pow(rpm / 6800, 0.9)));
    this.idle.s.playbackRate.setTargetAtTime(idleRate, t, 0.03);
    this.high.s.playbackRate.setTargetAtTime(highRate, t, 0.03);
    const load = 0.45 + 0.55 * thr;
    const cut = shifting ? 0.35 : 1;
    const v = muted ? 0 : 1;
    this.idle.g.gain.setTargetAtTime(v * (1 - x) * (0.55 + 0.45 * thr) * cut, t, 0.04);
    this.high.g.gain.setTargetAtTime(v * x * load * 0.9 * cut, t, 0.04);
    this.engineFilter.frequency.setTargetAtTime(1400 + 5200 * thr + 1600 * x, t, 0.05);
  }

  // ---------------- music
  get song() { return SONGS[this.songIdx]; }

  startMusic(fromDrop = false) {
    this.stopMusic();
    const ctx = this.ctx, s = this.song, buf = this.songBufs[this.songIdx];
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.connect(this.musicFilter); src.connect(this.musicTap);
    const t = ctx.currentTime + 0.05;
    if (fromDrop) { src.loop = true; src.loopStart = s.drop; src.loopEnd = s.end; src.start(t, s.drop); this.phase = 'drop'; }
    else { src.loop = true; src.loopStart = 0; src.loopEnd = s.drop; src.start(t, 0); this.phase = 'intro'; }
    this.src = src; this.srcT0 = t; this.srcOff = fromDrop ? s.drop : 0;
    this.dropAt = null;
  }

  stopMusic() { if (this.src) { try { this.src.stop(); } catch (e) {} this.src.disconnect(); this.src = null; } }

  // song position (seconds into the file)
  songTime() {
    if (!this.src) return 0;
    const s = this.song, el = this.ctx.currentTime - this.srcT0;
    if (this.phase === 'intro') return el < 0 ? 0 : el % s.drop;
    const len = s.end - s.drop;
    return s.drop + ((Math.max(0, el)) % len);
  }

  // schedule the drop on the next bar line of the intro; returns the context time it lands
  scheduleDrop() {
    if (this.phase !== 'intro' || this.dropAt) return this.dropAt;
    const s = this.song, ctx = this.ctx;
    const barLen = s.beat * s.bar;
    const pos = this.songTime();
    let next = Math.ceil((pos + 0.12) / barLen) * barLen;
    if (next >= s.drop - 0.05) next = s.drop;
    const wait = next - pos;
    const T = ctx.currentTime + wait;
    const buf = this.songBufs[this.songIdx];
    const src2 = ctx.createBufferSource(); src2.buffer = buf;
    src2.loop = true; src2.loopStart = s.drop; src2.loopEnd = s.end;
    src2.connect(this.musicFilter); src2.connect(this.musicTap);
    src2.start(T, s.drop);
    this.src.stop(T);
    const old = this.src;
    setTimeout(() => { try { old.disconnect(); } catch (e) {} }, (wait + 0.5) * 1000);
    this.src = src2;
    this.dropAt = T;
    setTimeout(() => { this.phase = 'drop'; this.srcT0 = T; }, Math.max(0, wait * 1000 - 5));
    return T;
  }

  setMusicMix(level, cutoff) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(this.musicOn ? level : 0, t, 0.15);
    this.musicFilter.frequency.setTargetAtTime(cutoff, t, 0.12);
  }

  // beat clock from the known grid (beat 0 on the file start)
  beatInfo() {
    const s = this.song, tt = this.songTime();
    const b = tt / s.beat;
    return { t: tt, beat: Math.floor(b), frac: b - Math.floor(b), bar: Math.floor(b / s.bar), beatLen: s.beat };
  }

  // spectrum bands 0..1 + a bass onset flag
  analyse() {
    if (!this.ready) return { bass: 0, mid: 0, high: 0, kick: false, bins: this.freq };
    this.analyser.getByteFrequencyData(this.freq);
    const f = this.freq, n = f.length, hz = this.ctx.sampleRate / 2 / n;
    const band = (a, b) => { let s = 0, c = 0; for (let i = Math.floor(a / hz); i <= Math.min(n - 1, Math.ceil(b / hz)); i++) { s += f[i]; c++; } return c ? s / c / 255 : 0; };
    const bass = band(30, 120), mid = band(400, 2500), high = band(5000, 12000);
    this.bassAvg = (this.bassAvg ?? bass) * 0.92 + bass * 0.08;
    const kick = bass > this.bassAvg * 1.18 && bass > 0.45 && (performance.now() - (this.lastKick || 0)) > 160;
    if (kick) this.lastKick = performance.now();
    return { bass, mid, high, kick, bins: f };
  }
}
