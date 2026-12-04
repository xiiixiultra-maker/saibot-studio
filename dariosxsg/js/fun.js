// Things to do on the causeway after the drop: kicker ramps (real jumps), boost pads, floating mangoes to
// collect (some hang in the air over the jumps), nitro, combos and on-beat bonuses.
// Everything is laid out deterministically per 130 m segment, so physics and visuals always agree.
import * as THREE from 'three';
import { toThree } from './world.js';

export const RAMP = { L: 13, W: 7, H: 1.9 };
const X0 = 560, SEG = 130;
const LANES = [-9.5, -5.8, -2.0, 2.0, 5.8, 9.5];
const hash = (k, s) => { const x = Math.sin(k * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
const MANGO_COLS = ['#97E52B', '#3BA21A', '#F7C51B', '#FF9A1A', '#FF5A1A', '#FF2E1F'].map(c => new THREE.Color(c));

// ---------------------------------------------------------------- geometry
function rampGeometry() {
  const { L, W, H } = RAMP, N = 14;
  const pos = [], uv = [], idx = [];
  const prof = t => H * Math.pow(t, 1.6);
  // top surface (x lateral, y up, -z forward)
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = -t * L, y = prof(t);
    pos.push(-W / 2, y, z, W / 2, y, z); uv.push(0, t, 1, t);
  }
  for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  // sides
  const side = (sx) => {
    const base = pos.length / 3;
    for (let i = 0; i <= N; i++) { const t = i / N, z = -t * L; pos.push(sx * W / 2, 0, z, sx * W / 2, prof(t), z); uv.push(0.5, 0.004, 0.5, 0.004); }
    for (let i = 0; i < N; i++) { const a = base + i * 2; if (sx < 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  };
  side(-1); side(1);
  // the lip face
  const b = pos.length / 3;
  pos.push(-W / 2, 0, -L, W / 2, 0, -L, -W / 2, H, -L, W / 2, H, -L); uv.push(0.5, 0.004, 0.5, 0.004, 0.5, 0.004, 0.5, 0.004);
  idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function chevronTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#0a0703'; g.fillRect(0, 0, 256, 512);
  const grd = g.createLinearGradient(0, 512, 0, 0);
  MANGO_COLS.forEach((col, i) => grd.addColorStop(i / (MANGO_COLS.length - 1), '#' + col.getHexString()));
  g.strokeStyle = grd; g.lineWidth = 22; g.lineCap = 'round';
  for (let k = 0; k < 4; k++) {
    const y = 470 - k * 120;
    g.beginPath(); g.moveTo(40, y); g.lineTo(128, y - 70); g.lineTo(216, y); g.stroke();
  }
  g.fillStyle = grd; g.fillRect(0, 0, 14, 512); g.fillRect(242, 0, 14, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function mangoGeometry() {
  const g = new THREE.SphereGeometry(0.5, 20, 14);
  const p = g.attributes.position, col = [];
  const tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // mango: taller than wide, a little kidney bend and a fatter bottom
    y *= 1.32; x *= 0.92 + (y < 0 ? 0.12 : 0); z *= 0.82;
    x += Math.pow(y, 2) * 0.35 - 0.05;
    p.setXYZ(i, x, y, z);
    const t = THREE.MathUtils.clamp(0.5 - y / 1.32 + (x > 0.1 ? 0.12 : 0), 0, 1);   // green top -> red cheek
    const f = t * (MANGO_COLS.length - 1), k = Math.min(MANGO_COLS.length - 2, Math.floor(f));
    tmp.copy(MANGO_COLS[k]).lerp(MANGO_COLS[k + 1], f - k);
    col.push(tmp.r, tmp.g, tmp.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const leaf = new THREE.PlaneGeometry(0.22, 0.5); leaf.rotateZ(0.6); leaf.translate(0.12, 0.78, 0);
  const lc = []; for (let i = 0; i < leaf.attributes.position.count; i++) lc.push(0.15, 0.55, 0.08);
  leaf.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
  leaf.deleteAttribute('uv'); g.deleteAttribute('uv');
  return [g.toNonIndexed(), leaf.toNonIndexed()];
}

export class Fun {
  constructor(scene, ground) {
    this.ground = ground;
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    this.cache = new Map();
    this.collected = new Set();
    this.padHit = new Set();
    this.score = 0; this.combo = 1; this.comboT = 0; this.nitro = 0.35;
    this.events = [];
    this.live = true;
    this.stats = Fun.blank();
    const tex = chevronTexture();
    this.rampMesh = new THREE.InstancedMesh(rampGeometry(), new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.45, metalness: 0.2 }), 10);
    this.rampMesh.frustumCulled = false; this.group.add(this.rampMesh);
    const padGeo = new THREE.PlaneGeometry(4, 7); padGeo.rotateX(-Math.PI / 2);
    this.padMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      uniforms: { uTime: { value: 0 }, uBeat: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform float uTime, uBeat;
        vec3 ramp(float t){ return t < 0.5 ? mix(vec3(0.59,0.9,0.17), vec3(0.97,0.77,0.11), t*2.0) : mix(vec3(0.97,0.77,0.11), vec3(1.0,0.3,0.1), t*2.0-1.0); }
        void main(){
          float y = vUv.y * 4.0 - uTime * 3.0;
          float ch = abs(fract(y + abs(vUv.x - 0.5) * 1.6) - 0.5);
          float a = smoothstep(0.16, 0.06, ch);
          float edge = smoothstep(0.06, 0.0, min(vUv.x, 1.0 - vUv.x)) + smoothstep(0.04, 0.0, min(vUv.y, 1.0 - vUv.y));
          vec3 col = ramp(vUv.y) * (a * (0.8 + (1.0 - uBeat) * 0.6) + edge * 0.9);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.padMesh = new THREE.InstancedMesh(padGeo, this.padMat, 24);
    this.padMesh.frustumCulled = false; this.group.add(this.padMesh);
    const [mg, leaf] = mangoGeometry();
    const mm = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.mangoMesh = new THREE.InstancedMesh(mg, mm, 90);
    this.leafMesh = new THREE.InstancedMesh(leaf, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), 90);
    this.mangoMesh.frustumCulled = this.leafMesh.frustumCulled = false;
    this.group.add(this.mangoMesh, this.leafMesh);
    // glow halo behind each mango
    this.haloMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.2, 2.2), new THREE.MeshBasicMaterial({ color: 0xff9a1a, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, map: haloTex(), toneMapped: false }), 90);
    this.haloMesh.frustumCulled = false; this.group.add(this.haloMesh);
    // pickup bursts
    this.burstN = 400; this.burstI = 0;
    const bp = new Float32Array(this.burstN * 3), bc = new Float32Array(this.burstN * 3);
    this.burstV = new Float32Array(this.burstN * 3); this.burstL = new Float32Array(this.burstN);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bp, 3)); bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
    this.burst = new THREE.Points(bg, new THREE.PointsMaterial({ size: 0.35, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.burst.frustumCulled = false; scene.add(this.burst);
    this.q = new THREE.Quaternion(); this.m4 = new THREE.Matrix4(); this.v3 = new THREE.Vector3(); this.s3 = new THREE.Vector3();
  }

  static blank() { return { mangoes: 0, boosts: 0, air: 0, spins: 0, clean: 0, onbeat: 0, combo: 1 }; }
  reset() { this.collected.clear(); this.padHit.clear(); this.score = 0; this.combo = 1; this.comboT = 0; this.nitro = 0.35; this.events = []; this.stats = Fun.blank(); }

  // ---------------------------------------------------------------- layout
  roadDir(x) {
    const a = this.ground.roadAt(x - 2), b = this.ground.roadAt(x + 2);
    const th = Math.atan2(b.y - a.y, 4);
    return { th, c: Math.cos(th), s: Math.sin(th) };
  }
  layout(k) {
    if (k < 0) return [];
    if (this.cache.has(k)) return this.cache.get(k);
    const items = [], base = X0 + k * SEG, r = hash(k, 1);
    const lane = i => LANES[Math.floor(hash(k, 10 + i) * LANES.length)];
    const at = (x, off, zRel, extra = {}) => { const rd = this.ground.roadAt(x); return { x, y: rd.y + off, zRel, ...extra }; };
    if (r < 0.42) {                                         // ramp + a mango arc over the landing
      const x = base + 18 + hash(k, 2) * 40, off = lane(0);
      items.push(at(x, off, 0, { type: 'ramp', id: k + ':r' }));
      for (let i = 0; i < 7; i++) {
        const dx = RAMP.L + 8 + i * 8, t = dx / 42;
        items.push(at(x + dx, off, RAMP.H + 9.8 * t - 4.9 * t * t + 0.4, { type: 'mango', id: k + ':a' + i }));
      }
    } else if (r < 0.74) {                                  // boost pads, sometimes into a ramp
      const x = base + 15 + hash(k, 3) * 30, off = lane(1);
      items.push(at(x, off, 0, { type: 'pad', id: k + ':p0' }), at(x + 22, off, 0, { type: 'pad', id: k + ':p1' }));
      if (hash(k, 4) < 0.45) items.push(at(x + 62, off, 0, { type: 'ramp', id: k + ':r' }));
      else for (let i = 0; i < 5; i++) items.push(at(x + 40 + i * 7, off, 0.9, { type: 'mango', id: k + ':m' + i }));
    } else {                                                // a weaving mango line
      const x = base + 10, off = lane(2);
      for (let i = 0; i < 9; i++) items.push(at(x + i * 7, off + Math.sin(i * 0.8) * 2.5, 0.9 + Math.sin(i * 0.8 + 1) * 0.3, { type: 'mango', id: k + ':w' + i }));
    }
    if (hash(k, 5) < 0.5) { const off = lane(3); items.push(at(base + 95, off, 0, { type: 'pad', id: k + ':px' })); }
    for (const it of items) if (it.type === 'ramp' || it.type === 'pad') Object.assign(it, this.roadDir(it.x));
    this.cache.set(k, items);
    return items;
  }
  segOf(x) { return Math.floor((x - X0) / SEG); }

  // ramp height added on top of the road (physics)
  rampHeight(x, y) {
    if (x < X0 - 5) return 0;
    const k = this.segOf(x);
    let h = 0;
    for (let kk = k - 1; kk <= k; kk++) {
      for (const it of this.layout(kk)) {
        if (it.type !== 'ramp') continue;
        const dx = x - it.x, dy = y - it.y;
        const al = dx * it.c + dy * it.s, lat = -dx * it.s + dy * it.c;
        if (al < 0 || al > RAMP.L) continue;
        const e = THREE.MathUtils.clamp((RAMP.W / 2 + 0.45 - Math.abs(lat)) / 0.45, 0, 1);
        if (e <= 0) continue;
        h = Math.max(h, RAMP.H * Math.pow(al / RAMP.L, 1.6) * e);
      }
    }
    return h;
  }

  addScore(pts, label, beat) {
    if (!this.live) return false;
    const onBeat = beat && (beat.frac < 0.16 || beat.frac > 0.86);
    const mult = this.combo * (onBeat ? 2 : 1);
    const got = Math.round(pts * mult);
    this.score += got;
    if (onBeat) this.stats.onbeat++;
    this.stats.combo = Math.max(this.stats.combo, this.combo);
    this.combo = Math.min(9, this.combo + 1); this.comboT = 4;
    this.events.push({ text: label + (onBeat ? '  ON BEAT' : '') + '  +' + got, big: pts >= 300 });
    return onBeat;
  }

  burstAt(p, n = 26) {
    const pos = this.burst.geometry.attributes.position, col = this.burst.geometry.attributes.color;
    for (let i = 0; i < n; i++) {
      const j = this.burstI = (this.burstI + 1) % this.burstN;
      pos.setXYZ(j, p.x, p.y, p.z);
      const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI - Math.PI / 2, sp = 4 + Math.random() * 6;
      this.burstV[j * 3] = Math.cos(a) * Math.cos(b) * sp; this.burstV[j * 3 + 1] = Math.abs(Math.sin(b)) * sp + 2; this.burstV[j * 3 + 2] = Math.sin(a) * Math.cos(b) * sp;
      this.burstL[j] = 0.9 + Math.random() * 0.5;
      const c = MANGO_COLS[Math.floor(Math.random() * MANGO_COLS.length)];
      col.setXYZ(j, c.r, c.g, c.b);
    }
  }

  // ---------------------------------------------------------------- per frame
  update(dt, t, car, beat, L, sfx, camQ) {
    this.group.visible = L > 0.01;
    const out = { boost: false };
    this.comboT -= dt; if (this.comboT <= 0) this.combo = 1;
    this.padMat.uniforms.uTime.value = t; this.padMat.uniforms.uBeat.value = beat.frac;
    // bursts
    const bp = this.burst.geometry.attributes.position;
    for (let j = 0; j < this.burstN; j++) {
      if (this.burstL[j] <= 0) continue;
      this.burstL[j] -= dt;
      this.burstV[j * 3 + 1] -= 9.8 * dt;
      bp.setXYZ(j, bp.getX(j) + this.burstV[j * 3] * dt, bp.getY(j) + this.burstV[j * 3 + 1] * dt, bp.getZ(j) + this.burstV[j * 3 + 2] * dt);
      if (this.burstL[j] <= 0) bp.setXYZ(j, 0, -999, 0);
    }
    bp.needsUpdate = true; this.burst.geometry.attributes.color.needsUpdate = true;
    if (!this.group.visible) return out;

    const k0 = this.segOf(car.ox - 60), k1 = this.segOf(car.ox + 650);
    let nr = 0, np = 0, nm = 0;
    const m4 = this.m4, q = this.q, v3 = this.v3, s3 = this.s3;
    const carC = toThree(car.ox, car.oy, car.baseZ + 0.7, new THREE.Vector3());
    for (let k = k0; k <= k1; k++) {
      for (const it of this.layout(k)) {
        const rz = this.ground.roadAt(it.x).z;
        if (it.type === 'ramp' && nr < 10) {
          toThree(it.x, it.y, rz + 0.02, v3);
          const d3 = toThree(it.c, it.s, 0, new THREE.Vector3());
          q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-d3.x, -d3.z));
          m4.compose(v3, q, s3.set(1, 1, 1)); this.rampMesh.setMatrixAt(nr++, m4);
        } else if (it.type === 'pad' && np < 24) {
          toThree(it.x, it.y, rz + 0.09, v3);
          const d3 = toThree(it.c, it.s, 0, new THREE.Vector3());
          q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-d3.x, -d3.z));
          m4.compose(v3, q, s3.set(1, 1, 1)); this.padMesh.setMatrixAt(np++, m4);
          // trigger: the car centre over the pad
          if (this.live && !this.padHit.has(it.id)) {
            const dx = car.ox - it.x, dy = car.oy - it.y;
            const al = dx * it.c + dy * it.s, lat = -dx * it.s + dy * it.c;
            if (Math.abs(al) < 3.8 && Math.abs(lat) < 2.6 && !car.air) {
              this.padHit.add(it.id);
              car.boostT = Math.max(car.boostT || 0, 1.4);
              car.nitroTank = Math.min(1, (car.nitroTank || 0) + 0.22);
              this.stats.boosts++;
              this.addScore(50, 'BOOST', beat);
              out.boost = true; sfx && sfx('whoosh', 0.9, 1.0);
            }
          }
        } else if (it.type === 'mango' && nm < 90) {
          if (this.collected.has(it.id)) continue;
          toThree(it.x, it.y, rz + it.zRel, v3);
          if (this.live && v3.distanceTo(carC) < 2.7) {
            this.collected.add(it.id);
            car.nitroTank = Math.min(1, (car.nitroTank || 0) + 0.05);
            this.stats.mangoes++;
            this.addScore(100, 'MANGO', beat);
            this.burstAt(v3); sfx && sfx('click', 0.7, [1, 1.12, 1.26, 1.5, 1.68][Math.floor(Math.random() * 5)]);
            continue;
          }
          const bob = Math.sin(t * 3 + it.x * 0.1) * 0.15;
          v3.y += bob;
          q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, t * 2.2 + it.x);
          const sc = 1 + (beat.frac < 0.12 ? 0.18 : 0);
          m4.compose(v3, q, s3.set(sc, sc, sc));
          this.mangoMesh.setMatrixAt(nm, m4); this.leafMesh.setMatrixAt(nm, m4);
          m4.compose(v3, camQ || q.identity(), s3.set(sc, sc, sc));
          this.haloMesh.setMatrixAt(nm, m4);
          nm++;
        }
      }
    }
    const hide = (mesh, from, max) => { m4.makeScale(0, 0, 0); for (let i = from; i < max; i++) mesh.setMatrixAt(i, m4); mesh.instanceMatrix.needsUpdate = true; };
    hide(this.rampMesh, nr, 10); hide(this.padMesh, np, 24); hide(this.mangoMesh, nm, 90); hide(this.leafMesh, nm, 90); hide(this.haloMesh, nm, 90);
    this.rampMesh.material.emissiveIntensity = 0.6 + (beat.frac < 0.15 ? 0.6 : 0);
    return out;
  }
}

function haloTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,200,80,1)'); gr.addColorStop(0.4, 'rgba(255,140,30,0.5)'); gr.addColorStop(1, 'rgba(255,80,20,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); return t;
}
