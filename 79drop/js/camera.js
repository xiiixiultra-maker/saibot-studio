// Camera rig, car-commercial grammar: chase, CINEMA (route set-pieces + beat cuts), tracking camera car,
// telephoto, sweeping orbits, drone, car-mounted details, logo tour, hood, plus mouse orbit.
import * as THREE from 'three';
import { toThree } from './world.js';

export const CAM_MODES = ['CHASE', 'CINEMA', 'TRACKING', 'TELEPHOTO', 'ORBIT', 'DRONE', 'DETAIL', 'LOGO TOUR', 'HOOD'];
export const CINEMATIC = new Set(['CINEMA', 'TRACKING', 'TELEPHOTO', 'ORBIT', 'DRONE', 'DETAIL', 'LOGO TOUR']);

const UP = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2, D2R = Math.PI / 180;
const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const smoother = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// soft handheld drift (no randomness, so it never jitters)
const hand = (t, s) => Math.sin(t * 1.3 + s) * 0.6 + Math.sin(t * 2.7 + s * 2.1) * 0.3 + Math.sin(t * 5.1 + s * 0.7) * 0.1;
const autoFov = (d, k = 3.0, lo = 6, hi = 55) => clamp(2 * Math.atan(k / Math.max(1, d)) / D2R, lo, hi);

// logo tour marks in the car frame (x right, y up, z forward), all near car height, no top-down
const TOUR = [
  { c: [-3.1, 0.55, 3.2], l: [0, 0.55, 1.2], f: 36 },   // front 3/4 left: hood, bumper sponsors, intakes
  { c: [-3.6, 0.8, 0.2], l: [0, 0.65, 0.1], f: 34 },    // left flank: side wordmark
  { c: [-2.9, 0.95, -3.4], l: [0, 0.8, -1.4], f: 36 },  // rear 3/4 left: TURBO, wing endplate
  { c: [0.0, 0.85, -4.3], l: [0, 0.85, -1.2], f: 38 },  // dead rear: wing, MIAMI 305, diffuser
  { c: [2.9, 0.95, -3.4], l: [0, 0.8, -1.4], f: 36 },
  { c: [3.6, 0.8, 0.2], l: [0, 0.65, 0.1], f: 34 },
  { c: [3.1, 0.55, 3.2], l: [0, 0.55, 1.2], f: 36 },
  { c: [0.0, 1.25, 4.4], l: [0, 0.85, 0.6], f: 38 },    // nose-on: hood badge, windshield banner
].map(k => ({ ...k, phi: Math.atan2(k.c[0], -k.c[2]), r: Math.hypot(k.c[0], k.c[2]), h: k.c[1] }));
{ let prev = TOUR[0].phi; for (const k of TOUR) { while (k.phi < prev - 1e-6) k.phi += TAU; prev = k.phi; } }

// car-mounted detail cameras: [pos, look, fov]
const DETAILS = {
  MIRROR: [[-1.08, 1.0, 0.9], [-0.75, 0.75, -3.2], 58],    // back along the side wordmark to the wing
  WHEEL: [[-1.36, 0.32, 2.7], [-0.7, 0.5, -2.4], 60],      // front wheel, flank, road rushing
  FLANK: [[-1.32, 0.78, -1.1], [-0.72, 0.55, 9], 62],      // rear quarter looking forward along the paint
  WING: [[0.3, 2.15, -4.7], [0, 1.0, 8], 52],              // high over the ducktail wing toward the road
  NOSE: [[0.35, 0.42, 3.5], [0, 0.72, 0], 52],             // the car's face, road falling away behind
};

// route set-pieces (city coords: x east, y north, z up). Ordered along 79th St -> bridge.
const SETS = [
  // across 79th St: the car with the SG pylon and storefront behind it
  { name: 'SG LAUNCH', from: -40, to: 8, cam: [3.0, 11.5, 1.05], k: 3.4, fovMax: 42, lift: 0.4 },
  // low in the street just past the store: the car blasts by and runs at the Thinking of You billboard
  { name: 'BILLBOARD', from: 8, to: 52, cam: [4.0, -3.8, 0.7], k: 3.2, fovMax: 56, aimAt: [48, 33, 15.5], aimMix: 0.42 },
  // long lens from up the street: the car comes at you, SG pylon and the storage mural behind it
  { name: 'MURAL', from: 60, to: 122, cam: [134, 12.5, 1.1], k: 2.6 },
  { name: 'BRIDGE HELI', from: 165, to: 236, heli: [-4, -16, 5.5] },
  // low on the south railing near the top: the car climbs at the lens with the city behind it
  { name: 'CREST', from: 236, to: 334, railAt: 338, k: 2.4, fovMin: 3.5, untilDrop: true },
];

export class CamRig {
  constructor(camera, ground) {
    this.cam = camera; this.ground = ground;
    this.mode = 'CHASE';
    this.pos = new THREE.Vector3(); this.look = new THREE.Vector3(); this.fov = 60;
    this.prev = null; this.blend = 1;
    this.yawS = null; this.st = {};
    this.cine = this.newCine();
    this.free = { active: false, w: 0, hold: 0, yaw: 0, pitch: 0.2, r: 7 };
    this.zoom = 1; this.rollV = 0; this.rollX = 0; this.kickV = 0; this.lastBeat = -1;
    this.initialized = false; this.t = 0;
  }
  newCine() { return { shot: null, setIdx: -1, used: new Set(), downbeats: 0, len: 2, lastDB: -1, st: {}, dropped: false }; }

  setMode(m) {
    if (m === this.mode) return;
    this.prev = { pos: this.pos.clone(), look: this.look.clone(), fov: this.fov };
    this.blend = 0; this.mode = m; this.st = {};
    if (m === 'CINEMA') this.cine = this.newCine();
  }
  resetRun() { this.cine = this.newCine(); this.st = {}; this.yawS = null; this.initialized = false; }

  // ---------------------------------------------------------------- frames + helpers
  frame(p, yaw) {
    const fw = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    return { p, fw, rt: new THREE.Vector3(-fw.z, 0, fw.x) };
  }
  loc(fr, x, y, z, out = new THREE.Vector3()) {
    return out.copy(fr.p).addScaledVector(fr.rt, x).addScaledVector(UP, y).addScaledVector(fr.fw, z);
  }
  cyl(fr, phi, r, h) { return this.loc(fr, r * Math.sin(phi), h, -r * Math.cos(phi)); }
  wall(bx, by) { return this.ground.wallAt(bx, by); }
  unblock(center, pos) {
    if (pos.y - center.y > 12) return pos;
    const dx = pos.x - center.x, dz = pos.z - center.z, d = Math.hypot(dx, dz), n = Math.ceil(d / 0.4);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (this.wall(center.x + dx * t, -(center.z + dz * t))) {
        const tt = Math.max(0.15, (i - 1.5) / n);
        pos.x = center.x + dx * tt; pos.z = center.z + dz * tt; break;
      }
    }
    return pos;
  }
  floor(pos, min = 0.3) {
    const g = this.ground.ground(pos.x, -pos.z);
    const gz = g ? g.z : -0.6;
    if (pos.y < gz + min) pos.y = gz + min;
    return pos;
  }
  lead(c, extra = 0) { return c.center.clone().addScaledVector(c.frCar.fw, clamp(c.spd * 0.04, 0, 2.5) + extra); }

  // ---------------------------------------------------------------- shots
  shotChase(c, fr, out) {
    const st = this.st.chase || (this.st.chase = { pull: 0 });
    st.pull = lerp(st.pull, clamp(c.car.ax * 0.07, -0.5, 1.1), 1 - Math.exp(-4 * c.dt));
    const d = (5.3 + c.spd * 0.012 + st.pull + c.L * 0.8) * this.zoom;
    out.pos = this.loc(fr, 0, (1.32 + c.spd * 0.002) * Math.sqrt(this.zoom), -d);
    out.look = this.loc(c.frCar, 0, 0.82, 2.2 + c.spd * 0.03);
    out.fov = 55 + Math.min(18, c.spd * 0.18) + c.L * 3;
    out.roll = clamp(-c.car.ay * 0.0035, -0.05, 0.05);
    out.rate = 9;
  }
  shotHood(c, out) {
    out.pos = c.local(0, 1.12, -0.35); out.look = c.local(0, 1.0, 22);
    out.fov = 64 + Math.min(14, c.spd * 0.15); out.rigid = true;
  }
  shotTracking(c, fr, out, st) {
    if (st.z === undefined) { st.z = 4.4; st.side = st.side || 1; st.seed = Math.random() * 10; }
    const barLen = c.barLen;
    st.z -= c.dt * (7.6 / (4 * barLen));                // front 3/4 -> side -> rear 3/4 over 4 bars
    if (st.z < -3.4) { st.z = 4.4; st.side = -st.side; out.snap = true; }
    const lat = (4.3 + c.spd * 0.012) * this.zoom;
    out.pos = this.loc(fr, st.side * lat, 0.72 + hand(this.t, st.seed) * 0.05, st.z);
    out.pos.y += hand(this.t * 0.8, st.seed + 3) * 0.04;
    out.look = this.lead(c, 0.4);
    out.fov = 36; out.rate = 12;
  }
  routeAhead(c, D) {
    // a point D metres ahead on the eastbound route (falls back to straight ahead off the route)
    const car = c.car, f = car.fwd();
    if (f[0] > 0.5 && c.pathY) {
      const x = car.ox + D * f[0];
      return [x, c.pathY(x) + (car.oy - c.pathY(car.ox))];
    }
    return [car.ox + f[0] * D, car.oy + f[1] * D];
  }
  shotTelephoto(c, out, st) {
    const car = c.car;
    if (!st.p || (st.front ? st.D < 32 : st.D > 95) || (st.age || 0) > 4 * c.barLen) {
      st.front = st.front === undefined ? true : !st.front;
      st.D = st.front ? 78 : 42; st.side = st.side ? -st.side : 1; st.age = 0;
      out.snap = true;
      st.p = true;
    }
    st.age += c.dt;
    st.D += c.dt * (st.front ? -5.5 : 7);                // front: the car closes in; rear: it pulls away
    const [bx, by] = st.front ? this.routeAhead(c, st.D) : this.routeAhead(c, -st.D);
    const lf = car.left();
    const x = bx + lf[0] * st.side * 1.4, y = by + lf[1] * st.side * 1.4;
    const g = this.ground.ground(x, y);
    out.pos = toThree(x, y, (g ? g.z : car.baseZ) + (st.front ? 1.0 : 2.6) + hand(this.t, 7) * 0.05);
    out.look = st.front ? c.center.clone() : this.lead(c, 3);
    out.fov = autoFov(out.pos.distanceTo(out.look), st.front ? 2.6 : 3.4, 4, 40);
    out.rigid = true;
  }
  shotOrbit(c, fr, out, st) {
    const barsPer = c.L > 0.5 ? 1 : 2;
    if (st.u === undefined || st.u >= 1) {
      st.dir = st.dir ? -st.dir : 1; st.u = 0;
      st.a0 = st.dir > 0 ? 225 * D2R : 135 * D2R;       // front-left 3/4 -> rear-right, or mirrored
      st.a1 = st.dir > 0 ? 45 * D2R : 315 * D2R;
      if (st.dir > 0) { while (st.a1 > st.a0) st.a1 -= TAU; } else { while (st.a1 < st.a0) st.a1 += TAU; }
      if (st.started) out.snap = true;
      st.started = true;
    }
    st.u += c.dt / (barsPer * 4 * c.beatLen) * (1 + this.kickV * 0.5);
    const s = smoother(Math.min(1, st.u));
    const phi = lerp(st.a0, st.a1, s);
    const r = (4.9 + c.spd * 0.01) * this.zoom;
    const h = 0.55 + Math.sin(Math.PI * s) * 0.75;
    out.pos = this.cyl(fr, phi, r, h);
    out.look = this.lead(c, 0.2);
    out.fov = 48; out.rate = 20;
  }
  shotDrone(c, fr, out, st) {
    if (st.u === undefined || st.u >= 1) { st.kind = st.kind === 'reveal' ? 'chase' : 'reveal'; st.u = 0; if (st.started) out.snap = true; st.started = true; }
    st.u += c.dt / (2 * 4 * c.beatLen);
    const s = smoother(Math.min(1, st.u));
    if (st.kind === 'reveal') {
      out.pos = this.loc(fr, 0.6, lerp(1.1, 14, s), lerp(-7, 9, s));
      out.look = c.center.clone().lerp(this.loc(c.frCar, 0, 0.5, 55), smooth(s * 1.2 - 0.2));
      out.fov = 55; out.rate = 10;
    } else {
      const sway = Math.sin(st.u * Math.PI) * 4;
      out.pos = this.loc(fr, sway, 7.5 * (c.L > 0.5 ? 1.3 : 1), -15);
      out.look = this.lead(c, 14);
      out.fov = 50; out.rate = 5;
    }
  }
  shotDetail(c, out, name, st) {
    const side = st.side || 1;
    const [p, l, f] = DETAILS[name];
    out.pos = c.local(p[0] * side, p[1], p[2]);
    out.look = c.local(l[0] * side, l[1], l[2]);
    out.pos.y += hand(this.t * 3, 1) * 0.004 * Math.min(1, c.spd / 20);   // engine buzz
    out.fov = f; out.rigid = true;
  }
  shotTour(c, fr, out) {
    const prog = c.barsF;
    const k = ((Math.floor(prog) % TOUR.length) + TOUR.length) % TOUR.length;
    const u = prog - Math.floor(prog);
    const s = u < 0.5 ? 0.08 * (u / 0.5) : 0.08 + 0.92 * smoother((u - 0.5) / 0.5);
    const A = TOUR[k], B = TOUR[(k + 1) % TOUR.length];
    let pb = B.phi; while (pb < A.phi) pb += TAU;
    const phi = lerp(A.phi, pb, s), r = lerp(A.r, B.r, s) * this.zoom;
    out.pos = this.cyl(fr, phi, r, lerp(A.h, B.h, s) + Math.sin(Math.PI * s) * 0.25);
    out.look = this.loc(fr, lerp(A.l[0], B.l[0], s), lerp(A.l[1], B.l[1], s), lerp(A.l[2], B.l[2], s));
    out.fov = lerp(A.f, B.f, s); out.rate = 16;
  }
  shotWhoosh(c, out, st) {
    const car = c.car, f = car.fwd(), lf = car.left();
    const passed = st.p && ((car.ox - st.bx) * f[0] + (car.oy - st.by) * f[1] > 14);
    if (!st.p || passed) {
      st.side = -(st.side || 1);
      const A = clamp(16 + c.spd * 0.35, 16, 38);
      const [ax, ay] = this.routeAhead(c, A);
      let bx = ax, by = ay;
      for (let k = 0; k <= 12; k++) {
        const s = st.side * 3.6 * (1 - k / 12);
        const x = ax + lf[0] * s, y = ay + lf[1] * s;
        if (!this.wall(x, y)) { bx = x; by = y; break; }
      }
      const g = this.ground.ground(bx, by);
      st.bx = bx; st.by = by; st.p = toThree(bx, by, (g ? g.z : car.baseZ) + 0.38);
      out.snap = true; st.done = !!passed;
    }
    out.pos = st.p.clone();
    out.look = this.lead(c, 0.6);
    out.fov = 58; out.rigid = true;
  }
  shotHeli(c, out, off) {
    const car = c.car, f = car.fwd(), lf = car.left();
    const x = car.ox + lf[0] * off[1] * -1 + f[0] * off[0], y = car.oy + lf[1] * off[1] * -1 + f[1] * off[0];
    out.pos = toThree(x, y, car.baseZ + off[2]);
    out.pos.y += hand(this.t * 0.6, 4) * 0.3;
    out.look = this.lead(c, 4);
    out.fov = autoFov(out.pos.distanceTo(out.look), 4.2, 8, 40);
    out.rate = 4;
  }
  setCam(S) {
    if (S._cam) return S._cam;
    const G = this.ground;
    let x, y, h;
    if (S.railAt) {
      // walk south from the eastbound lanes to the last drivable cell before the railing
      x = S.railAt; y = G.laneY('EB 3', x) - 1;
      for (let k = 0; k < 120 && G.inGrid(x, y - 0.5) && !G.isBlocked(x, y - 0.5); k++) y -= 0.5;
      y += 0.6; h = 1.25;
    } else { [x, y, h] = S.cam; }
    const g = G.ground(x, y);
    S._cam = toThree(x, y, (g ? g.z : 0) + h);
    return S._cam;
  }
  shotSet(c, out, S) {
    const p = this.setCam(S).clone();
    out.pos = p;
    let look = c.center.clone();
    if (S.aimAt) {
      // share the frame with the landmark while the car is close, hand it back to the car as it pulls away
      const d = p.distanceTo(c.center);
      look.lerp(toThree(S.aimAt[0], S.aimAt[1], S.aimAt[2]), S.aimMix * clamp(1 - (d - 8) / 30, 0, 1));
    }
    if (S.lift) look.y += S.lift;
    out.look = look;
    out.fov = autoFov(p.distanceTo(c.center), S.k || 3, S.fovMin || 6, S.fovMax || 46);
    out.rigid = true;
  }
  shotJump(c, out, st) {
    const car = c.car;
    if (!st.p) {
      const f = car.fwd(), lf = car.left();
      st.side = Math.random() < 0.5 ? 1 : -1;
      const ahead = Math.max(14, car.u * 0.6);
      const bx = car.ox + f[0] * ahead + lf[0] * st.side * 11, by = car.oy + f[1] * ahead + lf[1] * st.side * 11;
      const g = this.ground.ground(bx, by);
      st.p = toThree(bx, by, (g ? g.z : car.baseZ) + 0.7);
    }
    out.pos = st.p.clone(); out.look = c.center.clone();
    out.fov = autoFov(out.pos.distanceTo(c.center), 4.2, 14, 72);
    out.rigid = true;
  }
  shotVertigo(c, fr, out, st) {
    st.t = (st.t || 0) + c.dt;
    const u = smooth(Math.min(1, st.t / (2 * c.barLen)));
    const d = lerp(4.8, 24, u), W = 2 * 4.8 * Math.tan(36 * D2R);
    out.pos = this.loc(fr, 0.4, lerp(0.75, 1.7, u), -d);
    out.look = this.loc(fr, 0, 0.7, 0.6);
    out.fov = 2 * Math.atan(W / (2 * d)) / D2R; out.rate = 30;
  }

  // ---------------------------------------------------------------- CINEMA: set-pieces on the route, beat cuts between
  cinema(c, fr, out) {
    const C = c.cineState, car = c.car;
    const east = car.fwd()[0] > 0.3;
    // the drop always gets the dolly-zoom
    if (c.dropHit) { C.shot = 'VERTIGO'; C.st = {}; C.downbeats = 0; C.len = 2; C.setIdx = -1; C.dropped = true; out.snap = true; }
    // big air: cut to a camera planted beside the landing, hold it until the car is back down
    if (car.air && (car.launchV || 0) > 5 && !C.inJump && C.shot !== 'VERTIGO') { C.inJump = true; C.shot = 'JUMP'; C.st = {}; out.snap = true; }
    if (C.shot === 'JUMP') {
      if (!car.air) { C.st.land = (C.st.land || 0) + c.dt; if (C.st.land > 0.8) { C.shot = null; C.inJump = false; } }
      if (C.shot === 'JUMP') { this.shotJump(c, out, C.st); out.label = 'JUMP'; return; }
    }
    // set-pieces win while the car is inside their stretch of road
    if (C.shot !== 'VERTIGO' && east) {
      const i = SETS.findIndex((S, k) => !C.used.has(k) && car.ox >= S.from && car.ox < S.to && !(S.untilDrop && (C.dropped || c.L > 0.05)));
      if (i >= 0 && i !== C.setIdx) { C.setIdx = i; C.used.add(i); C.shot = 'SET'; C.st = {}; out.snap = true; }
    }
    if (C.shot === 'SET') {
      const S = SETS[C.setIdx];
      // a camera the car runs away from (BILLBOARD) stays until its stretch ends; ones it drives at end once passed
      const cx = S.cam ? S.cam[0] : (S.railAt ?? null);
      const passedFar = cx !== null && S.name !== 'BILLBOARD' && (car.ox - cx) * car.fwd()[0] > 4;
      const out_ = car.ox >= S.to || car.ox < S.from - 5 || (S.untilDrop && (C.dropped || c.L > 0.05)) || passedFar;
      if (out_) { C.shot = null; C.setIdx = -1; }
      else {
        if (S.heli) this.shotHeli(c, out, S.heli); else this.shotSet(c, out, S);
        out.label = S.name;
        return;
      }
    }
    // beat cuts
    const db = c.beat.beat >> 2;
    const onDown = c.beat.beat % 4 === 0 && db !== C.lastDB;
    if (onDown) { C.lastDB = db; C.downbeats++; }
    const whooshBusy = C.shot === 'WHOOSH' && C.st.p && !C.st.done && C.downbeats < 4;
    if (!C.shot || (onDown && C.downbeats >= C.len && !whooshBusy)) {
      const viz = c.L > 0.5, overWater = car.ox > 238;
      const pool = [['TRACKING', 3], ['TELEPHOTO', 2.5], ['ORBIT', 2.5], ['DRONE', 2], ['WHOOSH', 2], ['DETAIL', 2.5], ['CHASE', 1]];
      if (overWater) pool.push(['HELI', 2.5]);
      if (viz) pool.push(['TOUR', 1.5]);
      const opts = pool.filter(([n]) => n !== C.shot);
      let r = Math.random() * opts.reduce((s, o) => s + o[1], 0), pick = opts[0][0];
      for (const [n, w] of opts) { r -= w; if (r <= 0) { pick = n; break; } }
      C.shot = pick; C.downbeats = 0;
      C.st = { side: Math.random() < 0.5 ? 1 : -1, detail: Object.keys(DETAILS)[Math.floor(Math.random() * 5)] };
      C.len = viz ? (pick === 'DETAIL' || pick === 'WHOOSH' ? 1 : 2) : 2;
      out.snap = true;
    }
    const st = C.st;
    switch (C.shot) {
      case 'TRACKING': this.shotTracking(c, fr, out, st); break;
      case 'TELEPHOTO': this.shotTelephoto(c, out, st); break;
      case 'ORBIT': this.shotOrbit(c, fr, out, st); break;
      case 'DRONE': this.shotDrone(c, fr, out, st); break;
      case 'WHOOSH': this.shotWhoosh(c, out, st); break;
      case 'DETAIL': this.shotDetail(c, out, st.detail, st); break;
      case 'HELI': this.shotHeli(c, out, [-6, (st.side || 1) * 30, 12]); break;
      case 'TOUR': this.shotTour(c, fr, out); break;
      case 'VERTIGO': this.shotVertigo(c, fr, out, st); break;
      default: this.shotChase(c, fr, out);
    }
    out.label = C.shot === 'DETAIL' ? 'DETAIL ' + st.detail : C.shot;
  }

  // ---------------------------------------------------------------- mouse orbit
  dragStart() {
    const f = this.free;
    if (!this.lastFrame) return;
    const { center, fr } = this.lastFrame;
    const v = this.cam.position.clone().sub(center);
    const x = v.dot(fr.rt), z = v.dot(fr.fw), y = v.y;
    f.r = Math.max(3, Math.hypot(x, y, z));
    f.yaw = Math.atan2(x, -z);
    f.pitch = Math.asin(clamp(y / f.r, -0.2, 1));
    f.active = true;
  }
  drag(dx, dy) { this.free.yaw += dx * 0.006; this.free.pitch = clamp(this.free.pitch + dy * 0.004, -0.05, 1.35); }
  dragEnd() { this.free.active = false; this.free.hold = 2.0; }
  wheel(d) {
    this.zoom = clamp(this.zoom * (d > 0 ? 1.1 : 0.91), 0.55, 2.6);
    this.free.r = clamp(this.free.r * (d > 0 ? 1.1 : 0.91), 3, 40);
  }

  // ---------------------------------------------------------------- per frame
  update(dt, ctx) {
    const { car, body, p, L, beat, a } = ctx;
    this.t += dt;
    const spd = car.speed();
    let dy = car.yaw - (this.yawS ?? car.yaw);
    while (dy > Math.PI) dy -= TAU; while (dy < -Math.PI) dy += TAU;
    this.yawS = (this.yawS ?? car.yaw) + dy * Math.min(1, dt * (3.5 + spd * 0.03));
    const fr = this.frame(p, this.yawS), frCar = this.frame(p, car.yaw);
    const center = this.loc(frCar, 0, 0.7, 0);
    const c = {
      car, dt, spd, L, beat, a, frCar, center, dropHit: ctx.dropHit, pathY: ctx.pathY, cineState: this.cine,
      beatLen: beat.beatLen, barLen: beat.beatLen * 4, barsF: beat.t / (beat.beatLen * 4),
      local: (x, y, z) => body.localToWorld(new THREE.Vector3(x, y, -z)),
    };
    if (a.kick) this.kickV = 1;
    this.kickV = Math.max(0, this.kickV - dt * 3);
    const out = {};
    const m = this.mode, st = this.st;
    if (m === 'CHASE') this.shotChase(c, fr, out);
    else if (m === 'HOOD') this.shotHood(c, out);
    else if (m === 'CINEMA') this.cinema(c, fr, out);
    else if (m === 'TRACKING') this.shotTracking(c, fr, out, st);
    else if (m === 'TELEPHOTO') this.shotTelephoto(c, out, st);
    else if (m === 'ORBIT') this.shotOrbit(c, fr, out, st);
    else if (m === 'DRONE') this.shotDrone(c, fr, out, st);
    else if (m === 'LOGO TOUR') this.shotTour(c, fr, out);
    else if (m === 'DETAIL') {
      const names = Object.keys(DETAILS);
      const idx = Math.floor(c.barsF / 2) % names.length;
      if (st.idx !== undefined && st.idx !== idx) out.snap = true;
      st.idx = idx; st.side = (Math.floor(c.barsF / 10) % 2) ? -1 : 1;
      this.shotDetail(c, out, names[(idx + names.length) % names.length], st);
      out.label = 'DETAIL ' + names[(idx + names.length) % names.length];
    }
    this.label = out.label || m;
    this.lastFrame = { center, fr };
    if (!out.rigid) { this.unblock(center, out.pos); this.floor(out.pos); }
    else if (!m.startsWith('DETAIL') && m !== 'HOOD') this.floor(out.pos, 0.25);
    if (!this.initialized) { out.snap = true; this.initialized = true; }
    if (out.snap || out.rigid) { this.pos.copy(out.pos); this.look.copy(out.look); this.fov = out.fov; this.roll0 = out.roll || 0; }
    else {
      const k = 1 - Math.exp(-(out.rate || 8) * dt);
      this.pos.lerp(out.pos, k); this.look.lerp(out.look, Math.min(1, k * 1.6)); this.fov = lerp(this.fov, out.fov, k);
      this.roll0 = lerp(this.roll0 || 0, out.roll || 0, k);
    }
    let pos = this.pos.clone(), look = this.look.clone(), fov = this.fov;
    if (this.blend < 1 && this.prev) {
      this.blend = Math.min(1, this.blend + dt / 0.8);
      const s = smoother(this.blend);
      pos.lerpVectors(this.prev.pos, pos, s); look.lerpVectors(this.prev.look, look, s); fov = lerp(this.prev.fov, fov, s);
    }
    // mouse orbit
    const f = this.free;
    if (f.active) f.w = Math.min(1, f.w + dt * 6); else if (f.hold > 0) f.hold -= dt; else f.w = Math.max(0, f.w - dt / 1.2);
    if (f.w > 0) {
      const fp = center.clone()
        .addScaledVector(fr.rt, f.r * Math.sin(f.yaw) * Math.cos(f.pitch))
        .addScaledVector(UP, f.r * Math.sin(f.pitch))
        .addScaledVector(fr.fw, -f.r * Math.cos(f.yaw) * Math.cos(f.pitch));
      this.unblock(center, fp); this.floor(fp);
      const s = smooth(f.w);
      pos.lerp(fp, s); look.lerp(center, s); fov = lerp(fov, 50, s);
    }
    // dutch tilt on the backbeat in the visualizer
    const cine = m !== 'CHASE' && m !== 'HOOD';
    if (beat.beat !== this.lastBeat) {
      this.lastBeat = beat.beat;
      if (L > 0.5 && cine && (beat.beat % 4 === 1 || beat.beat % 4 === 3)) this.rollV += (beat.beat % 4 === 1 ? 1 : -1) * 0.9;
    }
    this.rollV += (-60 * this.rollX - 9 * this.rollV) * dt;
    this.rollX += this.rollV * dt;
    this.cam.position.copy(pos);
    this.cam.up.copy(UP);
    this.cam.lookAt(look);
    this.cam.rotateZ(this.rollX * 0.06 + (this.roll0 || 0));
    return { fov, cinematic: cine };
  }

  get shotName() { return this.mode === 'CINEMA' ? 'CINEMA / ' + (this.label || '') : (this.mode === 'DETAIL' ? this.label : this.mode); }
}
