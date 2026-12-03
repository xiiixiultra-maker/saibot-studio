// Car physics: dynamic bicycle model, ported from the SG 911 Blender drive add-on (sg_drive.py),
// retuned to Porsche GT3 RS numbers (7-speed PDK, 9000 rpm, launch control, downforce).
// Works in the city frame: x east, y north, z up. yaw 0 = nose north, forward = (-sin yaw, cos yaw).
const G = 9.81;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const approach = (x, t, rate, dt) => {
  const d = t - x, s = rate * dt;
  return Math.abs(d) <= s ? t : x + Math.sign(d) * s;
};

export const GT3RS = {
  mass: 1450, grip: 1.22, brakeG: 1.35, brakeBuild: 0.12,
  steerMax: 30 * Math.PI / 180, steerSpeed: 2.7,
  frontShare: 0.39, cgHeight: 0.45,
  ratios: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84], finalDrive: 4.47, driveEff: 0.9,
  idle: 950, redline: 9000, limiter: 9150,
  // torque curve (rpm, Nm): 465 Nm @ 6300, ~386 kW near 8500
  torque: [[800, 250], [1000, 300], [3000, 390], [6300, 465], [8500, 434], [9000, 409], [9150, 400]],
  cdA: 0.80, downforce: 0.45,   // extra grip fraction at 80 m/s
  topSpeed: 296 / 3.6, reverseSpeed: 30 / 3.6,
};

function torqueAt(rpm, curve) {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (rpm <= curve[i][0]) {
      const [r0, t0] = curve[i - 1], [r1, t1] = curve[i];
      return t0 + (t1 - t0) * (rpm - r0) / (r1 - r0);
    }
  }
  return curve[curve.length - 1][1];
}

// body geometry per model: wheel centres in the car frame (x right, y forward), radius, body extents
export const GEO = {
  mango911: { wheels: [[-0.77, 1.0625], [0.77, 1.0625], [-0.8445, -1.2094], [0.8445, -1.2094]], radius: 0.322, halfW: 1.02, yFront: 2.05, yRear: -2.3 },
  saibot: { wheels: [[-0.88, 1.26], [0.88, 1.26], [-0.88, -1.18], [0.88, -1.18]], radius: 0.335, halfW: 0.99, yFront: 2.31, yRear: -2.31 },
};

export class Car {
  constructor(world, spec = GT3RS, geo = GEO.mango911) {
    this.world = world;           // { ground(x, y, zHint) -> {z, flag} | null, blocked(x, y, z) -> bool }
    this.s = spec;
    this.wheels = geo.wheels;
    this.radius = geo.radius;
    this.yf = geo.wheels[0][1]; this.yr = geo.wheels[2][1]; this.L = this.yf - this.yr;
    this.tf = geo.wheels[1][0] - geo.wheels[0][0]; this.tr = geo.wheels[3][0] - geo.wheels[2][0];
    this.cgY = this.yr + this.L * spec.frontShare;
    this.a = this.yf - this.cgY; this.b = this.cgY - this.yr;
    this.h = spec.cgHeight;
    this.halfW = geo.halfW; this.yFront = geo.yFront; this.yRear = geo.yRear;
    this.m = spec.mass;
    this.Iz = this.m * this.a * this.b * 1.05;
    // collision probe points around the body (car frame)
    const pts = [], xs = this.halfW - 0.18;
    for (let i = 0; i < 7; i++) {
      const yy = (this.yRear + 0.25) + (this.yFront - this.yRear - 0.5) * i / 6;
      pts.push([-xs, yy], [xs, yy]);
    }
    for (const xx of [-xs * 0.5, 0, xs * 0.5]) pts.push([xx, this.yFront - 0.1], [xx, this.yRear + 0.1]);
    this.probes = pts;
    this.reset(-14, 1.8, 0, -Math.PI / 2);
  }

  reset(x, y, z, yaw) {
    this.ox = x; this.oy = y; this.baseZ = z; this.yaw = yaw;
    this.zvel = 0; this.u = this.v = this.r = 0; this.delta = 0;
    this.thr = this.brk = 0; this.gear = 'D'; this.revHold = 0;
    this.ax = this.ay = 0; this.pitchG = this.rollG = 0;
    this.wheelG = [z, z, z, z];
    this.bodyP = this.bodyR = this.bodyPv = this.bodyRv = 0;
    this.heave = this.heaveV = 0;
    this.spin = [0, 0, 0, 0];
    this.air = false;
    this.rpm = this.s.idle; this.gearN = 1; this.shiftT = 0; this.shiftCut = 0;
    this.launch = false; this.launchArmed = false; this.wheelspin = 0;
    this.brakeLight = 0; this.hit = 0; this.driftT = 0;
    this.safe = [x, y, z, yaw]; this.safeT = 0;
    const g = this.world.ground(x, y, z + 5);
    if (g) { this.baseZ = g.z; this.wheelG = [g.z, g.z, g.z, g.z]; }
  }

  fwd() { return [-Math.sin(this.yaw), Math.cos(this.yaw)]; }
  left() { return [-Math.cos(this.yaw), -Math.sin(this.yaw)]; }
  toWorld(lx, ly) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return [this.ox + c * lx - s * ly, this.oy + s * lx + c * ly];
  }
  speed() { return Math.abs(this.u); }

  step(dt, k) {
    const s = this.s;
    const speed = Math.abs(this.u);
    const fwdK = k.up, backK = k.down, hb = k.hb;
    // launch control: handbrake + throttle while stopped holds the car and builds revs
    this.launch = hb && fwdK && speed < 1.0 && this.gear === 'D';
    if (this.launch) this.launchArmed = true;
    let thrT, brkT;
    if (this.gear === 'D') {
      thrT = fwdK ? 1 : 0; brkT = backK ? 1 : 0;
      if (backK && !fwdK && speed < 0.6) { this.revHold += dt; if (this.revHold > 0.22) this.gear = 'R'; }
      else this.revHold = 0;
    } else {
      thrT = backK ? 1 : 0; brkT = fwdK ? 1 : 0;
      if (fwdK && !backK && speed < 0.6) { this.gear = 'D'; this.revHold = 0; }
    }
    if (this.shiftCut > 0) { this.shiftCut -= dt; thrT *= 0.15; }
    this.thr = approach(this.thr, thrT, thrT > this.thr ? 6 : 10, dt);
    this.brk = approach(this.brk, brkT, brkT > this.brk ? 1 / Math.max(s.brakeBuild, 1e-3) : 12, dt);
    if (hb && speed > 3) this.driftT = 0.9; else this.driftT = Math.max(0, this.driftT - dt);
    const drifting = this.driftT > 0;

    // steering: speed sensitive, never far past what the tyres hold (keyboard friendly)
    const mu0 = s.grip * (1 + s.downforce * Math.pow(Math.min(speed, 90) / 80, 2));
    const dmaxGeo = s.steerMax / Math.pow(1 + Math.pow(speed / 16, 2), 0.6);
    const dmaxGrip = Math.atan(this.L * 1.3 * mu0 * G / Math.max(speed * speed, 1e-3));
    let dmax = Math.min(dmaxGeo, Math.max(dmaxGrip, 0.035));
    if (drifting) dmax = s.steerMax * 0.8;
    const st = k.steer !== undefined ? k.steer : (k.left ? 1 : 0) - (k.right ? 1 : 0);
    const tgt = st * dmax;
    const srate = s.steerSpeed * ((Math.abs(tgt) < Math.abs(this.delta) || tgt * this.delta < 0) ? 1.7 : 1);
    this.delta = approach(this.delta, tgt, srate, dt);
    const delta = this.delta;

    const m = this.m, a = this.a, b = this.b, L = this.L, h = this.h, mu = mu0;
    const muF = mu * 0.97, muR = mu * 1.06;
    // boost: a boost pad (boostT) or nitro (held key, drains the tank)
    this.boostT = Math.max(0, (this.boostT || 0) - dt);
    const nitroOn = k.nitro && (this.nitroTank || 0) > 0;
    if (nitroOn) this.nitroTank = Math.max(0, this.nitroTank - dt * 0.32);
    this.boosting = this.boostT > 0 || nitroOn;
    const u = this.u, v = this.v, r = this.r;
    const sgn = u >= 0 ? 1 : -1;
    const Fzf = Math.max(0.15 * m * G, m * G * b / L - m * this.ax * h / L);
    const Fzr = Math.max(0.15 * m * G, m * G * a / L + m * this.ax * h / L);
    const onGround = !this.air;
    const beta = Math.atan2(v, Math.max(Math.abs(u), 1));

    // gearbox + engine
    const wheelRpm = Math.abs(u) / this.radius * 60 / (2 * Math.PI);
    const ratio = s.ratios[this.gearN - 1] * s.finalDrive;
    let F_eng = 0;
    this.shiftLock = Math.max(0, (this.shiftLock || 0) - dt);
    if (this.gear === 'D') {
      // PDK: upshift near redline when the pedal is down, earlier when cruising (scheduled off the pedal, not the
      // torque-cut throttle, so one shift never triggers the next)
      this.pedal = approach(this.pedal || 0, fwdK ? 1 : 0, fwdK ? 3 : 1.5, dt);
      const upAt = 3600 + 5200 * Math.pow(this.pedal, 1.5);
      if (this.shiftLock <= 0 && !this.launch) {
        if (wheelRpm * ratio > Math.min(upAt, s.redline - 150) && this.gearN < s.ratios.length) {
          this.gearN++; this.shiftT = 0.18; this.shiftCut = 0.06; this.shiftLock = 0.35;
        } else if (this.gearN > 1 && wheelRpm * s.ratios[this.gearN - 2] * s.finalDrive < Math.min(upAt, s.redline) * 0.55) {
          this.gearN--; this.shiftT = 0.15; this.shiftLock = 0.3;
        }
      }
    } else this.gearN = 1;
    const ratioNow = (this.gear === 'R' ? 3.4 : s.ratios[this.gearN - 1]) * s.finalDrive;
    let rpmWheel = wheelRpm * ratioNow;
    // clutch slip at low speed (and the launch hold)
    let rpmFree = s.idle + (s.redline * 0.62 - s.idle) * this.thr;
    if (this.launch) rpmFree = 5600 + Math.sin(performance.now() / 45) * 120;
    const slip = clamp(1 - (Math.abs(u) - 1.5) / 6, 0, 1);
    let rpm = Math.max(rpmWheel, slip * rpmFree, s.idle);
    if (this.launch) rpm = rpmFree;
    if (rpm > s.limiter) rpm = s.limiter - 250 * Math.random();
    this.rpm += (rpm - this.rpm) * Math.min(1, dt * (this.launch ? 6 : 14));

    if (onGround && !this.launch) {
      const T = torqueAt(Math.max(this.rpm, 2500 * slip), s.torque);
      if (this.gear === 'D') {
        const lim = clamp(((this.boosting ? 96 : s.topSpeed) - u) / 3, 0, 1);
        const tc = drifting ? 0.9 : (this.launchArmed && speed < 12 ? 0.93 : 0.78);
        const fRaw = this.thr * T * ratioNow * s.driveEff / this.radius;
        F_eng = Math.min(fRaw, muR * Fzr * tc) * lim;
        this.wheelspin = clamp((fRaw - muR * Fzr) / (muR * Fzr), 0, 1) * this.thr * (speed < 18 ? 1 : 0);
        if (!drifting && Math.abs(beta) > 0.08) F_eng *= clamp(1 - (Math.abs(beta) - 0.08) / 0.12, 0.15, 1);
        if (this.rpm > s.limiter - 300) F_eng *= 0.2;
      } else {
        const lim = clamp((s.reverseSpeed + u) / 2, 0, 1);
        F_eng = -this.thr * Math.min(T * ratioNow * 0.9 / this.radius * 0.4, muR * Fzr * 0.8) * lim;
      }
    }
    if (speed > 12 || this.thr < 0.1) this.launchArmed = false;
    // the boost shove: a straight push on top of the tyres (it's a game)
    if (this.boosting && onGround && this.gear === 'D' && u < 96) F_eng += m * 8.5;
    // brakes
    let F_b = Math.min(this.brk * s.brakeG * m * G, mu * (Fzf + Fzr));
    let F_bf = 0.62 * F_b, F_br = 0.38 * F_b;
    if (hb && !this.launch) F_br += 0.32 * muR * Fzr;
    if (this.launch) { F_bf = F_br = 0; }
    if (!onGround) F_bf = F_br = 0;
    // resistance: drag + rolling + engine braking off throttle
    let F_res = -0.5 * 1.2 * s.cdA * u * Math.abs(u) - sgn * (0.015 * m * G + (1 - this.thr) * 520 * Math.min(1, Math.abs(u)));
    if (Math.abs(u) < 0.05) F_res = 0;
    let F_xr = F_eng - sgn * F_br, F_xf = -sgn * F_bf;
    F_xr = clamp(F_xr, -muR * Fzr, muR * Fzr);
    let Fyr = Math.sqrt(Math.max(0, (muR * Fzr) ** 2 - F_xr ** 2));
    let Fyf = Math.sqrt(Math.max(0, (muF * Fzf) ** 2 - F_xf ** 2));
    if (hb) Fyr *= 0.5;
    if (!onGround) Fyr = Fyf = 0;
    const uu = Math.max(Math.abs(u), 0.6);
    const alphaF = Math.atan2(v + a * r, uu) - delta * sgn;
    const alphaR = Math.atan2(v - b * r, uu);
    const kc = 14;
    const F_yf = Fyf > 0 ? -Fyf * Math.tanh(kc * alphaF / Math.max(mu, 0.2)) : 0;
    const F_yr = Fyr > 0 ? -Fyr * Math.tanh(kc * alphaR / Math.max(mu, 0.2)) : 0;
    const cd = Math.cos(delta), sd = Math.sin(delta);
    const du = (F_xr + F_xf * cd - F_yf * sd + F_res) / m + v * r;
    let dv = (F_yr + F_yf * cd + F_xf * sd) / m - u * r;
    let dr = (a * (F_yf * cd + F_xf * sd) - b * F_yr) / this.Iz;
    // stability control: pull yaw rate toward what the steering asks for
    if (onGround && Math.abs(u) > 3) {
      const rLim = 1.1 * mu * G / Math.max(Math.abs(u), 1);
      const rRef = clamp(u * Math.tan(delta) / L, -rLim, rLim);
      let kYaw = drifting ? 2.6 : 7;
      if (Math.abs(beta) > 0.62) kYaw += 10 * Math.min(1, (Math.abs(beta) - 0.62) / 0.25);
      dr += -kYaw * (r - rRef);
      if (!drifting) dv -= 2.5 * v * Math.min(1, Math.abs(beta) / 0.12);
      else if (Math.abs(beta) > 0.62) dv -= 1.5 * v;
    }
    // air control: steer spins the car (trick spins), a little damping so it settles
    if (!onGround) {
      dr = st * 3.2 - r * 0.6;
      this.airYaw = (this.airYaw || 0) + r * dt;
    }
    let uN = u + du * dt, vN = v + dv * dt, rN = r + dr * dt;
    if ((u > 0 && uN < 0 || u < 0 && uN > 0) && F_eng * sgn <= 0) uN = 0;
    if (onGround) {
      let w = uN >= 0 ? clamp((Math.abs(uN) - 2) / 3, 0, 1) : 0;
      if (hb && uN > 2) w = 1;
      const rK = uN * Math.tan(delta) / L, vK = b * rK;
      vN = w * vN + (1 - w) * vK;
      rN = w * rN + (1 - w) * rK;
      if (Math.abs(uN) < 0.05 && this.thr < 0.01) { vN *= Math.max(0, 1 - 8 * dt); rN *= Math.max(0, 1 - 8 * dt); }
    }
    this.ax += ((du - v * r) - this.ax) * Math.min(1, dt / 0.09);
    this.ay += ((dv + u * r) - this.ay) * Math.min(1, dt / 0.09);
    this.u = uN; this.v = vN; this.r = rN;
    const f = this.fwd(), l = this.left();
    const lat = this.v - this.r * this.cgY;
    this.px = this.ox; this.py = this.oy;
    this.ox += (f[0] * this.u + l[0] * lat) * dt;
    this.oy += (f[1] * this.u + l[1] * lat) * dt;
    this.yaw += this.r * dt;
    this.terrain(dt);
    this.collide(dt);
    for (let i = 0; i < 4; i++) {
      let wv = this.u / this.radius;
      if (i >= 2 && hb && onGround) wv = 0;
      if (i >= 2 && this.launch) wv = 0;
      if (i >= 2) wv += this.wheelspin * 40;
      this.spin[i] -= wv * dt;
    }
    if (this.shiftT > 0) this.shiftT -= dt;
    this.bodyVisuals(dt);
  }

  terrain(dt) {
    const hits = this.wheels.map((w, i) => {
      const p = this.toWorld(w[0], w[1]);
      const g = this.world.ground(p[0], p[1], this.wheelG[i] + 0.9);
      return g ? g.z : null;
    });
    const found = hits.filter(z => z !== null);
    if (!found.length) { this.air = true; this.zvel -= G * dt; this.baseZ += this.zvel * dt; return; }
    const mean = found.reduce((s, z) => s + z, 0) / found.length;
    const g = hits.map(z => z === null ? mean : z);
    const zf = (g[0] + g[1]) / 2, zr = (g[2] + g[3]) / 2, zl = (g[0] + g[2]) / 2, zrt = (g[1] + g[3]) / 2;
    const pitch = Math.atan2(zf - zr, this.L);
    const roll = Math.atan2(zl - zrt, (this.tf + this.tr) / 2);
    const cy = (this.yf + this.yr) / 2;
    const z0 = (g[0] + g[1] + g[2] + g[3]) / 4 - cy * Math.tan(pitch);
    if (z0 - this.baseZ > 0.45 && !this.air) { this.blockStep(); return; }
    if (z0 < this.baseZ - 0.3 || (this.air && z0 < this.baseZ - 0.02)) {
      if (!this.air) {
        // leaving the ground keeps the vertical speed the ramp gave us: a real jump
        this.air = true; this.zvel = Math.max(0, this.zvelG || 0); this.airT = 0; this.airYaw = 0; this.launchV = this.zvel;
      }
      this.airT += dt;
      this.zvel -= G * dt; this.baseZ += this.zvel * dt;
      if (this.baseZ <= z0) {
        const impact = -this.zvel;
        this.baseZ = z0; this.zvel = 0; this.air = false;
        this.heaveV -= Math.min(impact, 8) * 0.6;
        this.landed = { airT: this.airT, airYaw: this.airYaw, impact, beta: Math.atan2(this.v, Math.max(Math.abs(this.u), 1)) };
      }
    } else {
      this.zvelG = (this.zvelG || 0) * 0.65 + ((z0 - this.baseZ) / dt) * 0.35;
      this.air = false; this.zvel = 0; this.baseZ = z0;
    }
    const kk = Math.min(1, dt * 18);
    if (this.air) {
      // nose follows the flight path, wheels level out
      const tp = clamp(Math.atan2(this.zvel, Math.max(Math.abs(this.u), 5)) * 0.55, -0.45, 0.45);
      this.pitchG += (tp - this.pitchG) * Math.min(1, dt * 3);
      this.rollG += (0 - this.rollG) * Math.min(1, dt * 3);
      return;
    }
    this.pitchG += (pitch - this.pitchG) * kk;
    this.rollG += (roll - this.rollG) * kk;
    this.wheelG = g;
    this.safeT += dt;
    if (this.safeT > 0.5 && !this.air && Math.abs(this.u) > 1) { this.safe = [this.ox, this.oy, this.baseZ, this.yaw]; this.safeT = 0; }
  }

  blockStep() {
    this.ox = this.px; this.oy = this.py;
    this.u *= -0.15; this.v *= 0.3; this.r *= 0.3;
    this.hit = Math.max(this.hit, 0.4);
  }

  collide() {
    let push = [0, 0], n = 0, deepest = null;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    for (const [lx, ly] of this.probes) {
      const wx = this.ox + c * lx - s * ly, wy = this.oy + s * lx + c * ly;
      const hit = this.world.blockedNormal(wx, wy, this.baseZ);
      if (!hit) continue;
      push[0] += hit.n[0] * hit.depth; push[1] += hit.n[1] * hit.depth; n++;
      if (!deepest || hit.depth > deepest.depth) deepest = { depth: hit.depth, n: hit.n, p: [wx, wy] };
    }
    if (!deepest) return;
    const k = 1 / Math.sqrt(n);
    this.ox += push[0] * k; this.oy += push[1] * k;
    const nn = deepest.n;
    const cg = this.toWorld(0, this.cgY);
    const cx = deepest.p[0] - cg[0], cyy = deepest.p[1] - cg[1];
    const f = this.fwd(), l = this.left();
    let vel = [f[0] * this.u + l[0] * this.v, f[1] * this.u + l[1] * this.v];
    const vc = [vel[0] - this.r * cyy, vel[1] + this.r * cx];
    const vn = vc[0] * nn[0] + vc[1] * nn[1];
    if (vn < 0) {
      const cxn = cx * nn[1] - cyy * nn[0];
      const e = 0.18;
      const J = -(1 + e) * vn / (1 / this.m + cxn * cxn / this.Iz);
      vel[0] += nn[0] * J / this.m; vel[1] += nn[1] * J / this.m;
      this.r += cxn * J / this.Iz;
      const t = [-nn[1], nn[0]];
      const vt = vc[0] * t[0] + vc[1] * t[1];
      const cxt = cx * t[1] - cyy * t[0];
      let Jt = -vt / (1 / this.m + cxt * cxt / this.Iz);
      Jt = clamp(Jt, -0.35 * J, 0.35 * J);
      vel[0] += t[0] * Jt / this.m; vel[1] += t[1] * Jt / this.m;
      this.r += cxt * Jt / this.Iz;
      this.u = vel[0] * f[0] + vel[1] * f[1];
      this.v = vel[0] * l[0] + vel[1] * l[1];
      this.r = clamp(this.r, -3, 3);
      this.hit = Math.max(this.hit, Math.min(1, -vn / 12));
    }
  }

  bodyVisuals(dt) {
    const w = 9, z = 0.55;
    const tp = clamp(0.0035 * this.ax, -0.06, 0.06);
    const tr = clamp(0.0045 * this.ay, -0.07, 0.07);
    this.bodyPv += (w * w * (tp - this.bodyP) - 2 * z * w * this.bodyPv) * dt; this.bodyP += this.bodyPv * dt;
    this.bodyRv += (w * w * (tr - this.bodyR) - 2 * z * w * this.bodyRv) * dt; this.bodyR += this.bodyRv * dt;
    const wh = 14;
    this.heaveV += (-wh * wh * this.heave - 2 * 0.5 * wh * this.heaveV) * dt;
    this.heave = clamp(this.heave + this.heaveV * dt, -0.06, 0.06);
    this.brakeLight += ((this.brk > 0.05 ? 1 : 0) - this.brakeLight) * Math.min(1, dt * 20);
    this.hit = Math.max(0, this.hit - dt * 2.5);
  }

  ackermann() {
    const d = this.delta;
    if (Math.abs(d) < 1e-4) return [d, d];
    const R = this.L / Math.tan(Math.abs(d));
    const inner = Math.atan(this.L / Math.max(0.3, R - this.tf / 2));
    const outer = Math.atan(this.L / (R + this.tf / 2));
    return d > 0 ? [inner, outer] : [-outer, -inner];
  }
}
