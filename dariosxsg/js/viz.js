// The visualizer world that takes over on the bridge: neon road, EQ walls, beat arches, palm silhouettes,
// lasers and speed streaks, all driven by the song's spectrum and its beat grid.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toThree } from './world.js';

const PINK = new THREE.Color('#ff2e88'), CYAN = new THREE.Color('#29d8ff'), VIOLET = new THREE.Color('#7a5cff'),
  ORANGE = new THREE.Color('#ff6b2b'), LIME = new THREE.Color('#c8ff3f');
export const PALETTE = [PINK, CYAN, VIOLET, ORANGE, new THREE.Color('#ff3ec9'), new THREE.Color('#00ffc8')];
// the Mango gradient (the spin-video wall): lime -> green -> yellow -> orange -> red
export const MANGO = ['#97E52B', '#3BA21A', '#F7C51B', '#FF9A1A', '#FF5A1A', '#FF2E1F'].map(c => new THREE.Color(c));
const mangoRamp = (t, out) => {
  const x = Math.max(0, Math.min(1, t)) * (MANGO.length - 1), i = Math.min(MANGO.length - 2, Math.floor(x));
  return out.copy(MANGO[i]).lerp(MANGO[i + 1], x - i);
};

function palmGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.38, 11, 6, 6, true);
  const p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) + 5.5; p.setX(i, p.getX(i) + Math.pow(y / 11, 2) * 1.6); p.setY(i, y); }
  trunk.computeVertexNormals();
  parts.push(trunk);
  for (let k = 0; k < 8; k++) {
    const fr = new THREE.PlaneGeometry(5.2, 0.9, 6, 1);
    const q = fr.attributes.position;
    for (let i = 0; i < q.count; i++) {
      const x = q.getX(i) + 2.6, t = x / 5.2;
      q.setX(i, x); q.setY(i, -Math.pow(t, 1.6) * 2.4 + t * 0.9); q.setZ(i, q.getY(i) * 0 + q.getZ(i));
      const w = (1 - Math.abs(t - 0.45) * 1.3);
      q.setZ(i, 0); q.setY(i, q.getY(i));
      // taper the frond width
      const yy = fr.attributes.position.getY(i);
      fr.attributes.position.setY(i, yy);
    }
    // width taper in the plane's original y (stored in uv.v)
    const uv = fr.attributes.uv;
    for (let i = 0; i < q.count; i++) {
      const t = q.getX(i) / 5.2, side = uv.getY(i) - 0.5;
      q.setZ(i, side * 1.3 * Math.sin(Math.PI * Math.min(1, t * 1.15)));
    }
    fr.rotateY(k / 8 * Math.PI * 2 + (k % 2) * 0.2);
    fr.translate(1.6, 11, 0);
    parts.push(fr);
  }
  return mergeGeometries(parts.map(g => { g.deleteAttribute('uv'); return g.toNonIndexed(); }), false);
}

export class Viz {
  constructor(scene, ground) {
    this.scene = scene; this.ground = ground;
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    this.level = 0;
    this.mango = 0; this.mangoTarget = 0; this.flow = 0; this.flowT = 0;
    this.x0 = 262;     // the neon road starts where the bridge leaves the shore
    this.mangoTex = new THREE.TextureLoader().load('assets/mango_gradient.jpg', t => { t.needsUpdate = true; });
    this.mangoTex.colorSpace = THREE.SRGBColorSpace;
    this.mangoTex.wrapS = this.mangoTex.wrapT = THREE.RepeatWrapping;
    this.mangoTex.anisotropy = 8;
    this.buildRoad();
    this.buildBars();
    this.buildArches();
    this.buildPalms();
    this.buildLasers();
    this.buildStreaks();
    this.lastBeat = -1;
  }

  roadPoint(x) {
    const r = this.ground.roadAt(x);
    let z = r.z;
    if (this.ground.inGrid(x, r.y)) {
      // highest drivable deck across the width, so the ribbon never sinks under a lane
      let best = null;
      for (const f of [-0.75, -0.45, -0.2, 0.2, 0.45, 0.75]) {
        const g = this.ground.groundFree(x, r.y + f * r.hw);
        if (g !== null && (best === null || g > best)) best = g;
      }
      if (best !== null) z = best;
    }
    return { x, y: r.y, z, hw: r.hw };
  }

  buildRoad() {
    const xs = [];
    for (let x = this.x0; x < 1360; x += 2) xs.push(x);
    for (let x = 1360; x <= 1360 + 6000; x += 20) xs.push(x);
    this.roadXmax = xs[xs.length - 1];
    const pos = [], uv = [], idx = [];
    let along = 0, prev = null;
    xs.forEach((x, i) => {
      const p = this.roadPoint(x);
      if (prev) along += Math.hypot(p.x - prev.x, p.y - prev.y);
      prev = p;
      for (const s of [-1, 1]) {
        const v = toThree(p.x, p.y + s * p.hw, p.z + 0.06);
        pos.push(v.x, v.y, v.z);
        uv.push(s < 0 ? 0 : 1, along);
      }
      if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.roadMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: true, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uBass: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 }, uCarAlong: { value: 0 }, uLevel: { value: 0 }, uHue: { value: 0 },
        tMango: { value: this.mangoTex }, uMango: { value: 0 }, uFlow: { value: 0 } },
      vertexShader: `varying vec2 vUv; varying float vDist; void main(){ vUv = uv; vec4 mv = modelViewMatrix*vec4(position,1.0); vDist = -mv.z; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `varying vec2 vUv; varying float vDist; uniform float uTime, uBass, uHigh, uBeat, uCarAlong, uLevel, uHue, uMango, uFlow;
        uniform sampler2D tMango;
        vec3 pal(float t){ return 0.5 + 0.5*cos(6.2831*(vec3(0.95,0.55,0.75)*t + vec3(0.0,0.33,0.67) + uHue)); }
        void main(){
          float u = vUv.x, a = vUv.y;
          vec3 col = vec3(0.012,0.0,0.03);
          float edge = smoothstep(0.03, 0.0, abs(u-0.02)) + smoothstep(0.03, 0.0, abs(u-0.98));
          col += vec3(1.0,0.12,0.6) * edge * (0.9 + uBass*1.2);
          // lane dashes (6 lanes)
          float lane = abs(fract(u*6.0) - 0.0); lane = min(lane, 1.0-lane);
          float dash = step(0.5, fract(a/9.0 - uTime*0.0));
          float lanes = smoothstep(0.035, 0.0, lane) * dash * step(0.08, u) * step(u, 0.92);
          col += vec3(0.2,0.9,1.0) * lanes * (0.55 + uHigh*1.0);
          // median
          col += vec3(1.0,0.75,0.2) * smoothstep(0.012, 0.0, abs(u-0.5)) * 0.7;
          // beat wave: a light ring rolling ahead of the car every beat
          float d = a - uCarAlong;
          float wd = d - 7.0 - uBeat*70.0;
          float wave = exp(-wd*wd*0.09) * smoothstep(5.0, 10.0, d) * (1.0 - uBeat*0.6);
          col += pal(a*0.002 + uTime*0.05) * wave * 0.75;
          // scanning grid on the asphalt
          float gx = smoothstep(0.04, 0.0, abs(fract(a/4.0)-0.5)-0.46);
          col += vec3(0.5,0.0,0.6) * gx * 0.18 * (0.5 + uBass);
          // Mango road: the wall gradient across the road (lime edges, red centre), flowing forward on the beat
          if (uMango > 0.001) {
            vec3 mg = texture2D(tMango, vec2(u, a / 9.5 - uFlow)).rgb;
            // dark asphalt with the print glowing through it (brighter on the bass)
            vec3 m = vec3(0.01, 0.008, 0.004) + mg * (0.06 + uBass * 0.08) + mg * mg * mg * (0.22 + uBass * 0.2);
            float dashM = smoothstep(0.03, 0.0, lane) * dash * step(0.08, u) * step(u, 0.92);
            m = mix(m, vec3(1.0, 0.95, 0.82) * 0.9, dashM * 0.85);
            m += vec3(0.59, 0.9, 0.17) * edge * (0.55 + uBass * 0.7);
            m += vec3(1.0, 0.8, 0.25) * smoothstep(0.012, 0.0, abs(u - 0.5)) * 0.4;
            m += vec3(1.0, 0.6, 0.12) * wave * 0.55;
            col = mix(col, m, uMango);
          }
          float fade = exp(-vDist*0.0009);
          gl_FragColor = vec4(col*fade, uLevel);
        }`,
    });
    this.road = new THREE.Mesh(g, this.roadMat);
    this.road.renderOrder = 2;
    this.group.add(this.road);
    // along-distance lookup for the car
    this.alongX = xs;
    let acc = 0; this.alongS = xs.map((x, i) => { if (i) { const p0 = this.roadPoint(xs[i - 1]), p1 = this.roadPoint(x); acc += Math.hypot(p1.x - p0.x, p1.y - p0.y); } return acc; });
  }

  alongAt(x) {
    const xs = this.alongX, s = this.alongS;
    if (x <= xs[0]) return 0;
    if (x >= xs[xs.length - 1]) return s[s.length - 1];
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    return s[lo] + (s[hi] - s[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
  }

  buildBars() {
    this.nBars = 90; this.barSp = 6.5;
    const geo = new THREE.BoxGeometry(1.4, 1, 1.4); geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.bars = new THREE.InstancedMesh(geo, mat, this.nBars * 2);
    this.bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bars.frustumCulled = false;
    for (let i = 0; i < this.nBars * 2; i++) this.bars.setColorAt(i, PINK);
    this.group.add(this.bars);
    this.barH = new Float32Array(this.nBars * 2);
  }

  buildArches() {
    this.nArch = 20;
    const geo = new THREE.TorusGeometry(1, 0.012, 4, 72, Math.PI);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending });
    this.arches = new THREE.InstancedMesh(geo, mat, this.nArch);
    this.arches.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.arches.frustumCulled = false;
    this.archData = Array.from({ length: this.nArch }, () => ({ x: -1e9, born: 0, col: 0 }));
    this.archNext = 0;
    for (let i = 0; i < this.nArch; i++) this.arches.setColorAt(i, CYAN);
    this.group.add(this.arches);
  }

  buildPalms() {
    this.nPalm = 60; this.palmSp = 34;
    const geo = palmGeometry();
    const mat = new THREE.MeshBasicMaterial({ color: 0x07000d, side: THREE.DoubleSide });
    this.palms = new THREE.InstancedMesh(geo, mat, this.nPalm);
    this.palms.frustumCulled = false;
    this.group.add(this.palms);
    // rim glow copy, slightly larger, additive
    const rim = new THREE.MeshBasicMaterial({ color: 0xff2e88, side: THREE.BackSide, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.palmRim = new THREE.InstancedMesh(geo, rim, this.nPalm);
    this.palmRim.frustumCulled = false;
    this.group.add(this.palmRim);
  }

  buildLasers() {
    this.lasers = new THREE.Group();
    const geo = new THREE.PlaneGeometry(1, 1); geo.translate(0.5, 0, 0);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: PALETTE[i % PALETTE.length], transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
      m.scale.set(3000, 2.2, 1);
      m.userData.phase = i / 8;
      this.lasers.add(m);
    }
    this.group.add(this.lasers);
  }

  buildStreaks() {
    const n = 900;
    const pos = new Float32Array(n * 6);
    this.streakSeed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { this.streakSeed[i * 3] = Math.random(); this.streakSeed[i * 3 + 1] = (Math.random() - 0.5) * 2; this.streakSeed[i * 3 + 2] = Math.random(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const col = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const c = PALETTE[i % PALETTE.length]; for (let k = 0; k < 2; k++) { col[i * 6 + k * 3] = c.r; col[i * 6 + k * 3 + 1] = c.g; col[i * 6 + k * 3 + 2] = c.b; } }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.streaks = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.streaks.frustumCulled = false;
    this.group.add(this.streaks);
  }

  // ---------------------------------------------------------------- per frame
  update(dt, t, car, au, beat) {
    const L = this.level;
    this.group.visible = L > 0.001;
    if (!this.group.visible) return;
    const bins = au.bins, nb = bins.length;
    const carX = car.ox;
    const hue = t * 0.03;
    this.roadMat.uniforms.uTime.value = t;
    this.roadMat.uniforms.uBass.value = au.bass;
    this.roadMat.uniforms.uHigh.value = au.high;
    this.roadMat.uniforms.uBeat.value = beat.frac;
    this.roadMat.uniforms.uCarAlong.value = this.alongAt(carX);
    this.roadMat.uniforms.uLevel.value = Math.min(1, L * 1.4);
    this.roadMat.uniforms.uHue.value = hue;
    this.mango += (this.mangoTarget - this.mango) * Math.min(1, dt * 3);
    if (beat.beat !== this.flowBeat) { this.flowBeat = beat.beat; this.flowT += 0.125; }   // the print surges each beat
    this.flow += (this.flowT - this.flow) * Math.min(1, dt * 9);
    this.roadMat.uniforms.uMango.value = this.mango;
    this.roadMat.uniforms.uFlow.value = this.flow;
    const MG = this.mango;

    // EQ walls: bars recycle along the road ahead of the car
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p3 = new THREE.Vector3();
    const base = Math.floor((carX - 40) / this.barSp);
    const tmpC = new THREE.Color(), tmpM = new THREE.Color();
    for (let i = 0; i < this.nBars; i++) {
      const gi = base + i, x = gi * this.barSp;
      const visible = x > this.x0 + 10;
      const rp = this.roadPoint(x);
      // log-spaced bin, mirrored so the wall reads as a waveform rolling past
      const k = ((gi % 48) + 48) % 48, kk = k < 24 ? k : 47 - k;
      const bin = Math.floor(2 + Math.pow(kk / 24, 1.9) * nb * 0.42);
      const v = bins[bin] / 255;
      for (const side of [0, 1]) {
        const id = i * 2 + side;
        const target = visible ? (0.25 + Math.pow(v, 2.2) * 9 * L) : 0.0001;
        this.barH[id] += (target - this.barH[id]) * Math.min(1, dt * 20);
        const sy = side ? 1 : -1;
        toThree(x, rp.y + sy * (rp.hw + 4.5), rp.z - 0.2, p3);
        sc.set(0.45, Math.max(0.0001, this.barH[id]), 0.45);
        m4.compose(p3, q, sc);
        this.bars.setMatrixAt(id, m4);
        // saturated hue sweep pink -> violet -> cyan (an RGB lerp would go pale lavender)
        const hh = ((0.92 - (kk / 24) * 0.4 + hue) % 1 + 1) % 1;
        tmpC.setHSL(hh, 1, 0.5);
        if (MG > 0.001) tmpC.lerp(mangoRamp(kk / 23, tmpM), MG);
        tmpC.multiplyScalar(0.18 + v * 0.42);
        this.bars.setColorAt(id, tmpC);
      }
    }
    this.bars.instanceMatrix.needsUpdate = true;
    this.bars.instanceColor.needsUpdate = true;

    // beat arches: spawn one each beat where the car will be two beats from now
    if (beat.beat !== this.lastBeat) {
      this.lastBeat = beat.beat;
      const ahead = Math.max(40, car.u * beat.beatLen * 2);
      const x = carX + ahead;
      if (x > this.x0 + 20) {
        const a = this.archData[this.archNext]; this.archNext = (this.archNext + 1) % this.nArch;
        a.x = x; a.born = t; a.col = beat.beat;
      }
    }
    for (let i = 0; i < this.nArch; i++) {
      const a = this.archData[i];
      const rp = this.roadPoint(a.x);
      const age = t - a.born;
      const passed = a.x < carX - 4;
      const s = (rp.hw + 1.5) * (1 + Math.max(0, 0.25 - age) * 1.2);
      toThree(a.x, rp.y, rp.z, p3);
      const heading = Math.atan2(this.roadPoint(a.x + 2).y - this.roadPoint(a.x - 2).y, 4);
      q.setFromEuler(new THREE.Euler(0, Math.PI / 2 + heading, 0));
      sc.set(s, s * 0.62, s);
      m4.compose(p3, q, a.x < -1e8 ? sc.set(0, 0, 0) : sc);
      this.arches.setMatrixAt(i, m4);
      const flash = passed ? Math.max(0, 1 - (carX - a.x) / 30) : 1;
      tmpC.copy(PALETTE[a.col % PALETTE.length]).lerp(MANGO[a.col % MANGO.length], MG).multiplyScalar((0.45 + au.bass * 0.6) * flash * L);
      this.arches.setColorAt(i, tmpC);
    }
    this.arches.instanceMatrix.needsUpdate = true;
    this.arches.instanceColor.needsUpdate = true;

    // palms either side, further out than the walls
    const pb = Math.floor((carX - 60) / this.palmSp);
    for (let i = 0; i < this.nPalm; i++) {
      const gi = pb + Math.floor(i / 2), side = i % 2 ? 1 : -1;
      const x = gi * this.palmSp + (side > 0 ? this.palmSp * 0.5 : 0);
      const rp = this.roadPoint(x);
      const ok = x > this.x0 + 30;
      toThree(x, rp.y + side * (rp.hw + 9 + ((gi * 7919) % 5)), rp.z - 0.5, p3);
      q.setFromEuler(new THREE.Euler(0, gi * 1.7 + (side > 0 ? 3.14 : 0), 0));
      const s = ok ? 0.9 + ((gi * 31) % 7) / 18 : 0.0001;
      sc.set(s, s * (1 + au.bass * 0.06), s);
      m4.compose(p3, q, sc);
      this.palms.setMatrixAt(i, m4);
      sc.multiplyScalar(1.04);
      m4.compose(p3, q, sc);
      this.palmRim.setMatrixAt(i, m4);
    }
    this.palms.instanceMatrix.needsUpdate = true;
    this.palmRim.instanceMatrix.needsUpdate = true;
    this.palmRim.material.opacity = (0.25 + au.mid * 0.9) * L;
    this.palmRim.material.color.copy(PINK).lerp(CYAN, 0.5 + 0.5 * Math.sin(t * 0.7))
      .lerp(tmpM.copy(MANGO[0]).lerp(MANGO[3], 0.5 + 0.5 * Math.sin(t * 0.7)), MG);

    // lasers fan out from the sun on the horizon
    const sunP = toThree(carX + 2600, this.ground.roadAt(carX).y, 160, new THREE.Vector3());
    this.lasers.children.forEach((m, i) => {
      m.position.copy(sunP);
      const ang = Math.PI + (i - 3.5) * 0.11 * (1 + au.mid) + Math.sin(t * 0.6 + i) * 0.12;
      m.rotation.set(0, 0, 0);
      m.rotateY(ang);
      m.rotateZ(-0.04 - 0.02 * Math.sin(t + i));
      m.material.opacity = (0.04 + au.high * 0.25 + (beat.frac < 0.12 ? 0.12 : 0)) * L;
      m.material.color.copy(PALETTE[i % PALETTE.length]).lerp(MANGO[(i * 2) % MANGO.length], MG);
    });
    // streak colours follow the theme
    if (Math.abs(MG - (this.streakMG ?? -1)) > 0.02) {
      this.streakMG = MG;
      const col = this.streaks.geometry.attributes.color, c = new THREE.Color();
      for (let i = 0; i < col.count / 2; i++) {
        c.copy(PALETTE[i % PALETTE.length]).lerp(MANGO[i % MANGO.length], MG);
        col.setXYZ(i * 2, c.r, c.g, c.b); col.setXYZ(i * 2 + 1, c.r, c.g, c.b);
      }
      col.needsUpdate = true;
    }

    // speed streaks around the car
    const pos = this.streaks.geometry.attributes.position, n = pos.count / 2;
    const spd = Math.max(8, car.u);
    const cp = toThree(car.ox, car.oy, car.baseZ, new THREE.Vector3());
    const f = car.fwd();
    const fw = new THREE.Vector3(f[0], 0, -f[1]);
    const lt = new THREE.Vector3(-fw.z, 0, fw.x);
    for (let i = 0; i < n; i++) {
      const s = this.streakSeed;
      let ph = (s[i * 3] - t * spd / 220) % 1; if (ph < 0) ph += 1;
      const d = ph * 220 - 40;
      const lat = s[i * 3 + 1] * 30, up = 0.3 + s[i * 3 + 2] * 14;
      const len = 1.5 + spd * 0.12;
      const ax = cp.x + fw.x * d + lt.x * lat, az = cp.z + fw.z * d + lt.z * lat;
      pos.setXYZ(i * 2, ax, cp.y + up, az);
      pos.setXYZ(i * 2 + 1, ax - fw.x * len, cp.y + up, az - fw.z * len);
    }
    pos.needsUpdate = true;
    this.streaks.material.opacity = (0.3 - 0.14 * MG) * L * Math.min(1, spd / 40) * (1 + (car.boosting ? 1.2 : 0));
  }
}
