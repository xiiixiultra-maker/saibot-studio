// World: ground heightmap + causeway road (physics), city GLB (merged for few draw calls), sky dome, water.
// City frame: x east, y north, z up. three.js: X = x, Y = z, Z = -y.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const toThree = (x, y, z, out = new THREE.Vector3()) => out.set(x, z, -y);

// ------------------------------------------------------------------ ground + road
export class Ground {
  async load(base) {
    const meta = await (await fetch(base + 'ground.json')).json();
    const buf = await (await fetch(base + 'ground.bin')).arrayBuffer();
    Object.assign(this, meta);
    const n = meta.w * meta.h;
    this.hgt = new Int16Array(buf, 0, n);
    this.flag = new Uint8Array(buf, n * 2, n);
    this.x1 = this.x0 + this.w * this.res;
    this.y1 = this.y0 + this.h * this.res;
    const lanes = await (await fetch(base + 'lanes.json')).json();
    this.buildRoad(lanes);
    this.openCauseway();
    return this;
  }

  // The causeway is drivable from the outer lane on one side to the outer lane on the other. The collider leaves a
  // seam down the middle of the lift span (x 394 to 429, 1.5 m wide) that came out as void: drawn as a dark line on
  // the road, but a wall to the physics, so a car on the centre line hit its tip at 130 mph and bounced back at 20.
  // Bridge any void between the outer lanes with the deck on either side of it (walls stay walls).
  openCauseway() {
    const { w, h, res, x0, y0, hgt: Z, flag: F } = this;
    let opened = 0;
    for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) * res;
      if (x < 200) continue;
      const a = this.laneY('EB 3', x), b = this.laneY('WB 3', x);
      const j0 = Math.max(0, Math.ceil((Math.min(a, b) - 1.75 - y0) / res - 0.5));
      const j1 = Math.min(h - 1, Math.floor((Math.max(a, b) + 1.75 - y0) / res - 0.5));
      for (let j = j0; j <= j1; j++) {
        if (F[j * w + i] !== 1) continue;
        let e = j;
        while (e + 1 <= j1 && F[(e + 1) * w + i] === 1) e++;              // void run j..e in this column
        const lo = j > 0 && F[(j - 1) * w + i] === 0 ? Z[(j - 1) * w + i] : null;
        const hi = e + 1 < h && F[(e + 1) * w + i] === 0 ? Z[(e + 1) * w + i] : null;
        const za = lo ?? hi ?? Math.round(this.roadAt(x).z * 100), zb = hi ?? za;
        for (let k = j; k <= e; k++) {
          const t = (k - j + 1) / (e - j + 2);
          Z[k * w + i] = Math.round(za + (zb - za) * t); F[k * w + i] = 0; opened++;
        }
        j = e;
      }
    }
    this.opened = opened;
    return opened;
  }

  buildRoad(lanes) {
    // one wide road along the causeway: centre between the EB and WB carriageways
    const sortX = p => [...p].sort((a, b) => a[0] - b[0]);
    const eb3 = sortX(lanes['EB 3']), wb3 = sortX(lanes['WB 3']), eb2 = sortX(lanes['EB 2']), wb2 = sortX(lanes['WB 2']);
    const sample = (p, x) => {
      if (x <= p[0][0]) return p[0];
      if (x >= p[p.length - 1][0]) return p[p.length - 1];
      let lo = 0, hi = p.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (p[mid][0] <= x) lo = mid; else hi = mid; }
      const a = p[lo], b = p[hi], t = (x - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [x, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    };
    this.laneP = { 'EB 1': sortX(lanes['EB 1']), 'EB 3': eb3, 'WB 1': sortX(lanes['WB 1']), 'WB 3': wb3 };
    this.laneSample = sample;
    this.road = [];
    for (let x = 200; x <= 1360; x += 2) {
      const a = sample(eb3, x), b = sample(wb3, x), c = sample(eb2, x), d = sample(wb2, x);
      this.road.push({ x, y: (a[1] + b[1]) / 2, z: (c[2] + d[2]) / 2, hw: Math.abs(b[1] - a[1]) / 2 + 2.6 });
    }
    this.roadEnd = this.road[this.road.length - 1];
  }

  // road centre at x (x >= 200); beyond the causeway end it runs straight east forever
  roadAt(x) {
    const r = this.road;
    if (x >= this.roadEnd.x) return { x, y: this.roadEnd.y, z: this.roadEnd.z, hw: this.roadEnd.hw, dy: 0 };
    const i = Math.max(0, Math.min(r.length - 2, Math.floor((x - 200) / 2)));
    const a = r[i], b = r[i + 1], t = Math.max(0, Math.min(1, (x - a.x) / 2));
    return { x, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, hw: a.hw + (b.hw - a.hw) * t, dy: (b.y - a.y) / 2 };
  }

  inGrid(x, y) { return x > this.x0 + 0.5 && x < this.x1 - 0.5 && y > this.y0 + 0.5 && y < this.y1 - 0.5; }

  cell(x, y) {
    const i = Math.floor((x - this.x0) / this.res), j = Math.floor((y - this.y0) / this.res);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return -1;
    return j * this.w + i;
  }

  // ground under (x, y) -> {z} or null
  ground(x, y) {
    if (this.inGrid(x, y)) {
      const fx = (x - this.x0) / this.res - 0.5, fy = (y - this.y0) / this.res - 0.5;
      const i = Math.max(0, Math.min(this.w - 2, Math.floor(fx))), j = Math.max(0, Math.min(this.h - 2, Math.floor(fy)));
      const tx = fx - i, ty = fy - j, w = this.w, H = this.hgt, F = this.flag;
      // ignore void/blocked samples so walls and water don't drag the surface down
      let s = 0, ws = 0;
      const add = (k, wt) => { if (F[k] === 0) { s += H[k] * wt; ws += wt; } };
      add(j * w + i, (1 - tx) * (1 - ty)); add(j * w + i + 1, tx * (1 - ty));
      add((j + 1) * w + i, (1 - tx) * ty); add((j + 1) * w + i + 1, tx * ty);
      if (ws < 1e-4) { const k = this.cell(x, y); return { z: H[k] / 100 }; }
      return { z: s / ws / 100 };
    }
    if (x >= this.x1 - 0.5) { const r = this.roadAt(x); return { z: r.z + this.extra(x, y) }; }
    return null;
  }

  // extra height on the causeway (ramps); replaced by the game
  extra() { return 0; }

  laneY(name, x) { return this.laneSample(this.laneP[name], x)[1]; }

  // ground from walkable samples only (null over walls, barriers and water)
  groundFree(x, y) {
    if (!this.inGrid(x, y)) return null;
    const fx = (x - this.x0) / this.res - 0.5, fy = (y - this.y0) / this.res - 0.5;
    const i = Math.max(0, Math.min(this.w - 2, Math.floor(fx))), j = Math.max(0, Math.min(this.h - 2, Math.floor(fy)));
    const tx = fx - i, ty = fy - j, w = this.w, H = this.hgt, F = this.flag;
    let s = 0, ws = 0;
    const add = (k, wt) => { if (F[k] === 0) { s += H[k] * wt; ws += wt; } };
    add(j * w + i, (1 - tx) * (1 - ty)); add(j * w + i + 1, tx * (1 - ty)); add((j + 1) * w + i, (1 - tx) * ty); add((j + 1) * w + i + 1, tx * ty);
    return ws > 1e-4 ? s / ws / 100 : null;
  }

  wallAt(x, y) { return this.inGrid(x, y) && this.flag[this.cell(x, y)] === 2; }

  isBlocked(x, y) {
    if (this.inGrid(x, y)) { const f = this.flag[this.cell(x, y)]; return f !== 0; }
    if (x >= this.x1 - 0.5) { const r = this.roadAt(x); return Math.abs(y - r.y) > r.hw; }
    return true;   // outside the city box (west / far north / far south): wall
  }

  // push-out normal + depth for a probe point that is inside a wall, else null
  blockedNormal(x, y) {
    if (!this.isBlocked(x, y)) return null;
    if (!this.inGrid(x, y) && x >= this.x1 - 0.5) {
      const r = this.roadAt(x);
      const side = y > r.y ? -1 : 1;
      return { n: [0, side], depth: Math.min(0.5, Math.abs(y - r.y) - r.hw + 0.05) };
    }
    // occupancy-weighted direction toward free space
    let fx = 0, fy = 0, cnt = 0;
    const R = 4, res = this.res;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      if (di === 0 && dj === 0) continue;
      const px = x + di * res, py = y + dj * res;
      if (!this.isBlocked(px, py)) { const d = Math.hypot(di, dj); fx += di / d / d; fy += dj / d / d; cnt++; }
    }
    const L = Math.hypot(fx, fy);
    if (L < 1e-6) return { n: [0, 0], depth: 0 };
    return { n: [fx / L, fy / L], depth: cnt > 30 ? 0.12 : 0.25 };
  }
}

// ------------------------------------------------------------------ city
// shrink a texture to maxPx on its long side before it reaches the GPU (phones: the city textures are ~700 MB at full size)
export function shrinkTexture(tex, maxPx) {
  const img = tex.image;
  if (!img || !img.width || Math.max(img.width, img.height) <= maxPx) return false;
  const s = maxPx / Math.max(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  if (typeof img.close === 'function') img.close();
  tex.image = c; tex.needsUpdate = true;
  return true;
}

// Phones: upload textures now, then let go of their pixel copies (the GPU keeps its own). Call after prepareCity.
export function uploadAndDropTextures(renderer, materials) {
  const all = new Set();
  for (const m of materials) for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap']) if (m[k]) all.add(m[k]);
  for (const t of all) renderer.initTexture(t);
  let n = 0;
  for (const t of all) {
    const im = t.image;
    if (!im || !im.width) continue;
    const w = im.width, h = im.height;
    if (typeof im.close === 'function') im.close();
    t.image = { width: w, height: h };       // size only; never re-uploaded (nothing sets needsUpdate on city textures)
    n++;
  }
  return n;
}

// free a geometry's JS copies once the GPU has them (the city is never read back on the CPU: physics uses ground.bin)
function freeArray() { this.array = null; }
function leanGeometry(g) {
  g.computeBoundingSphere(); g.computeBoundingBox();
  for (const k of Object.keys(g.attributes)) g.attributes[k].onUpload(freeArray);
  if (g.index) g.index.onUpload(freeArray);
}

export function prepareCity(gltf, { maxAniso = 8, maxTex = Infinity, lean = false } = {}) {
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const groups = new Map();
  const water = [];
  const tmp = new THREE.Vector3();
  root.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const mn = (mats[0].name || '').toLowerCase();
    if (/water|ocean|bay|sea/.test(mn)) { water.push(o); return; }
    o.geometry.computeBoundingBox();
    o.geometry.boundingBox.getCenter(tmp).applyMatrix4(o.matrixWorld);
    const chunk = Math.floor(tmp.x / 200) + ':' + Math.floor(tmp.z / 200);
    const g = o.geometry;
    const sig = ['normal', 'uv', 'color'].map(a => g.attributes[a] ? 1 : 0).join('');
    const key = mats[0].uuid + '|' + sig + '|' + chunk;
    if (!groups.has(key)) groups.set(key, { mat: mats[0], list: [] });
    groups.get(key).list.push(o);
  });
  const out = new THREE.Group();
  out.name = 'city';
  const keep = ['position', 'normal', 'uv', 'color'];
  let tris = 0;
  const allMats = new Set();
  for (const { mat, list } of groups.values()) {
    const geos = [];
    for (const o of list) {
      let g = o.geometry.clone();
      for (const a of Object.keys(g.attributes)) if (!keep.includes(a)) g.deleteAttribute(a);
      g.morphAttributes = {};
      if (!g.index) {
        const n = g.attributes.position.count;
        const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
        for (let i = 0; i < n; i++) idx[i] = i;
        g.setIndex(new THREE.BufferAttribute(idx, 1));
      }
      if (g.index.array instanceof Uint16Array) g.setIndex(new THREE.BufferAttribute(new Uint32Array(g.index.array), 1));
      for (const a of keep) {
        const at = g.attributes[a];
        if (at && (at.normalized || !(at.array instanceof Float32Array))) {
          const f = new Float32Array(at.count * at.itemSize);
          for (let i = 0; i < at.count; i++) for (let c = 0; c < at.itemSize; c++) f[i * at.itemSize + c] = at.getComponent(i, c);
          g.setAttribute(a, new THREE.BufferAttribute(f, at.itemSize));
        }
      }
      if (g.attributes.color && g.attributes.color.itemSize === 4) {
        const at = g.attributes.color, f = new Float32Array(at.count * 3);
        for (let i = 0; i < at.count; i++) { f[i * 3] = at.getX(i); f[i * 3 + 1] = at.getY(i); f[i * 3 + 2] = at.getZ(i); }
        g.setAttribute('color', new THREE.BufferAttribute(f, 3));
      }
      g.applyMatrix4(o.matrixWorld);
      geos.push(g);
    }
    let merged = null;
    try { merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false); } catch (e) { merged = null; }
    const meshes = merged ? [merged] : geos;
    for (const g of meshes) {
      leanGeometry(g);
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.castShadow = g.attributes.position.count > 60;
      m.matrixAutoUpdate = false;
      out.add(m);
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    allMats.add(mat);
  }
  const shrunk = new Set();
  if (maxTex < Infinity) {
    for (const m of allMats) for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap']) {
      const t = m[k];
      if (t && !shrunk.has(t) && shrinkTexture(t, maxTex)) shrunk.add(t);
    }
  }
  if (lean) for (const m of allMats) {
    // Phones: drop the layers nobody can see at phone size, and spend the saving on sharpness.
    // Glass that refracts makes three.js draw the whole scene a second time into a 4x multisampled buffer: the store
    // windows become dark polished glass (same look, checked side by side). The clear coat on asphalt, curbs and
    // lawns and the sheen on street signs are a second highlight per pixel that reads as nothing.
    if (m.transmission > 0) { m.transmission = 0; m.transparent = false; m.opacity = 1; m.depthWrite = true; m.color.multiplyScalar(0.06); m.roughness = Math.min(m.roughness, 0.08); m.metalness = 0; }
    if (m.clearcoat > 0 || m.clearcoatMap) { m.clearcoat = 0; m.clearcoatMap = null; }
    if (m.sheen > 0) m.sheen = 0;
  }
  for (const m of allMats) {
    // flattened procedural materials that came out too light
    const nm = (m.name || '').toLowerCase();
    if (!m.map && m.color) {
      if (/asphalt/.test(nm)) m.color.setRGB(0.035, 0.035, 0.04);
      else if (/concrete|pour/.test(nm) && m.color.r > 0.6) m.color.setRGB(0.22, 0.22, 0.21);
      else if (m.color.r > 0.9 && m.color.g > 0.9 && m.color.b > 0.9 && !(m.emissiveIntensity > 0 && m.emissive && m.emissive.r > 0.1)) m.color.setRGB(0.4, 0.4, 0.4);
    }
    m.userData.baseColor = m.color ? m.color.clone() : new THREE.Color(1, 1, 1);
    m.userData.baseEmissive = m.emissive ? m.emissive.clone() : new THREE.Color(0, 0, 0);
    m.userData.baseEmissiveIntensity = m.emissiveIntensity ?? 1;
    m.userData.baseEnv = m.envMapIntensity ?? 1;
    for (const k of ['map', 'emissiveMap']) if (m[k]) { m[k].anisotropy = maxAniso; m[k].colorSpace = THREE.SRGBColorSpace; }
    if (m.transparent && m.opacity > 0.95 && !m.alphaMap && !(m.map && m.alphaTest)) m.transparent = false;
  }
  let waterY = null;
  for (const w of water) {
    w.geometry.computeBoundingBox();
    const bb = w.geometry.boundingBox.clone().applyMatrix4(w.matrixWorld);
    waterY = waterY === null ? bb.max.y : Math.min(waterY, bb.max.y);
  }
  return { group: out, materials: [...allMats], tris: Math.round(tris), drawCalls: out.children.length, waterY, shrunk: shrunk.size };
}

// ------------------------------------------------------------------ sky dome (golden hour <-> synthwave night)
export function makeSky() {
  const geo = new THREE.SphereGeometry(9000, 48, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uViz: { value: 0 }, uTime: { value: 0 }, uBass: { value: 0 }, uHue: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.8, 0.12, 0.25).normalize() },   // low in the west
      uVizSunDir: { value: new THREE.Vector3(1, 0.07, 0).normalize() },       // ahead, east
      uMango: { value: 1 }, tMango: { value: null },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }`,
    fragmentShader: `
      varying vec3 vDir; uniform float uViz, uTime, uBass, uHue, uMango; uniform vec3 uSunDir, uVizSunDir;
      uniform sampler2D tMango;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      vec3 mangoRamp(float t){   // lime -> green -> yellow -> orange -> red
        t = clamp(t, 0.0, 1.0);
        vec3 c0 = vec3(0.59,0.90,0.17), c1 = vec3(0.23,0.64,0.10), c2 = vec3(0.97,0.77,0.11), c3 = vec3(1.0,0.48,0.10), c4 = vec3(1.0,0.18,0.12);
        if (t < 0.25) return mix(c0, c1, t/0.25);
        if (t < 0.5) return mix(c1, c2, (t-0.25)/0.25);
        if (t < 0.75) return mix(c2, c3, (t-0.5)/0.25);
        return mix(c3, c4, (t-0.75)/0.25);
      }
      void main(){
        vec3 d = normalize(vDir); float h = d.y;
        // golden hour Miami: peach horizon, blue zenith, pink belt of Venus to the east
        vec3 zen = vec3(0.16,0.34,0.66), hor = vec3(1.0,0.66,0.45), east = vec3(0.98,0.56,0.62);
        float eastness = clamp(d.x*0.5+0.5, 0.0, 1.0);
        vec3 horc = mix(hor, east, eastness*0.6);
        vec3 day = mix(horc, zen, pow(clamp(h,0.0,1.0), 0.45));
        day = mix(day, vec3(0.55,0.5,0.52), clamp(-h*4.0,0.0,1.0));
        float sd = max(dot(d, uSunDir), 0.0);
        day += vec3(1.0,0.75,0.45) * (pow(sd, 900.0)*6.0 + pow(sd, 18.0)*0.45);
        // synthwave night: indigo zenith, magenta horizon, stars, striped sun
        vec3 nz = vec3(0.04,0.0,0.14), nh = vec3(0.95,0.12,0.55), nh2 = vec3(1.0,0.45,0.2);
        vec3 night = mix(nh, nz, pow(clamp(h*1.6,0.0,1.0), 0.55));
        night = mix(night, nh2, smoothstep(0.08, 0.0, abs(h-0.01))*0.6);
        night = mix(night, vec3(0.02,0.0,0.05), clamp(-h*6.0,0.0,1.0));
        vec2 sp = floor(vec2(atan(d.z,d.x), asin(clamp(d.y,-1.0,1.0))) * 260.0);
        float st = step(0.9975, hash(sp)) * smoothstep(0.05, 0.4, h);
        night += vec3(st) * (0.6 + 0.4*sin(uTime*3.0 + hash(sp)*30.0));
        float sv = dot(d, uVizSunDir);
        vec3 sx = normalize(cross(uVizSunDir, vec3(0.0,1.0,0.0)));
        vec2 sc = vec2(dot(d, sx), d.y - uVizSunDir.y);
        float r = length(sc) / (0.17 + uBass*0.015);
        float bands = step(0.0, sin((sc.y)*140.0 - uTime*2.0)) + step(0.03, sc.y);
        float disc = smoothstep(1.0, 0.985, r) * step(0.0, sv) * clamp(bands, 0.0, 1.0);
        vec3 sunc = mix(vec3(1.0,0.15,0.55), vec3(1.0,0.9,0.25), clamp(sc.y/0.17*0.5+0.5, 0.0, 1.0));
        night = mix(night, sunc*0.95, disc);
        night += vec3(1.0,0.2,0.6) * smoothstep(1.6, 1.0, r) * step(0.0, sv) * 0.12 * (1.0+uBass);
        // MANGO night: deep green-black zenith, the speckled wall gradient painted round the horizon
        // (red centre toward the sun in the east, lime behind you), a striped sun that ripens green -> red
        if (uMango > 0.001) {
          float az = atan(d.z, d.x) / 6.2831 + 0.5;
          vec3 band = texture2D(tMango, vec2(az, 0.5 + h * 0.9)).rgb;
          float bw = pow(smoothstep(0.2, 0.0, h), 1.5);                       // only a band on the horizon
          float toSun = pow(max(dot(normalize(vec3(d.x, 0.0, d.z)), vec3(1.0, 0.0, 0.0)), 0.0), 2.0);
          vec3 mz = mix(vec3(0.006,0.016,0.008), vec3(0.022,0.045,0.014), smoothstep(0.7, 0.12, h));
          vec3 mn = mix(mz, band * (0.32 + 0.3 * toSun + uBass * 0.12), bw);
          mn += vec3(1.0,0.42,0.06) * pow(max(sv, 0.0), 7.0) * 0.22 * (1.0 + uBass);   // warm air around the sun
          mn = mix(mn, vec3(0.02,0.012,0.0), clamp(-h*6.0,0.0,1.0));
          mn += vec3(st) * vec3(1.0,0.92,0.6) * (1.0 - bw) * 0.8;
          float mt = 1.0 - clamp(sc.y/0.17*0.5+0.5, 0.0, 1.0);
          mn = mix(mn, mangoRamp(mt) * 0.72, disc);
          mn += vec3(1.0,0.5,0.1) * smoothstep(1.6, 1.0, r) * step(0.0, sv) * 0.07 * (1.0+uBass);
          night = mix(night, mn, uMango);
        }
        gl_FragColor = vec4(mix(day, night, uViz), 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

// ------------------------------------------------------------------ water (bay) + neon grid floor
export function makeWater(y) {
  const geo = new THREE.PlaneGeometry(30000, 30000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uViz: { value: 0 }, uTime: { value: 0 }, uBass: { value: 0 }, uBeat: { value: 0 },
      uCam: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3(-0.8, 0.12, 0.25).normalize() },
      uMango: { value: 1 },
    }]),
    vertexShader: `varying vec3 vW;
      #include <fog_pars_vertex>
      void main(){
        vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; vec4 mvPosition = viewMatrix*w; gl_Position = projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec3 vW; uniform float uViz, uTime, uBass, uBeat, uMango; uniform vec3 uCam, uSunDir;
      #include <fog_pars_fragment>
      float n2(vec2 p){ return sin(p.x)*sin(p.y); }
      void main(){
        vec3 V = normalize(uCam - vW);
        vec2 p = vW.xz;
        float w = n2(p*0.35 + uTime*vec2(0.6,0.4)) + 0.5*n2(p*0.9 - uTime*vec2(0.3,0.7)) + 0.25*n2(p*2.3 + uTime);
        vec3 N = normalize(vec3(w*0.05, 1.0, w*0.04));
        float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 deep = vec3(0.02,0.18,0.24), sky = vec3(1.0,0.72,0.6);
        vec3 R = reflect(-V, N);
        float glint = pow(max(dot(R, uSunDir), 0.0), 220.0);
        vec3 day = mix(deep, sky, clamp(fres*0.9,0.0,0.85)) + vec3(1.0,0.8,0.5)*glint*3.0;
        // neon grid
        vec2 g = abs(fract(p/12.0 - 0.5) - 0.5) / fwidth(p/12.0);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        vec2 g2 = abs(fract(p/60.0 - 0.5) - 0.5) / fwidth(p/60.0);
        float line2 = 1.0 - min(min(g2.x, g2.y), 1.0);
        float dist = length(uCam.xz - p);
        float fade = exp(-dist*0.0012);
        vec3 gc = mix(vec3(0.0,0.9,1.0), vec3(1.0,0.1,0.75), 0.5+0.5*sin(p.x*0.004 + uTime*0.5));
        vec3 gm = mix(vec3(0.59,0.9,0.17), vec3(1.0,0.55,0.1), 0.5+0.5*sin(p.x*0.004 + uTime*0.5));   // lime <-> orange
        gc = mix(gc, gm, uMango);
        vec3 night = mix(vec3(0.01,0.0,0.03) + mix(vec3(0.02,0.0,0.06), vec3(0.4,0.0,0.35), fres),
                         vec3(0.006,0.014,0.006) + mix(vec3(0.01,0.025,0.008), vec3(0.45,0.22,0.03), fres), uMango);
        night += gc * (line*(0.3+uBass*0.8) + line2*0.45) * fade;
        night += mix(vec3(1.0,0.3,0.7), vec3(1.0,0.5,0.1), uMango) * pow(max(dot(R, normalize(vec3(1.0,0.07,0.0))),0.0), 60.0) * 1.5;
        gl_FragColor = vec4(mix(day, night, uViz), 1.0);
        #include <fog_fragment>
      }`,
  });
  mat.extensions = { derivatives: true };
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  m.receiveShadow = false;
  m.renderOrder = -5;
  return m;
}
