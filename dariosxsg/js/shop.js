// DariosXSG intro: the 911 sits dusty in Dario's Auto Paint & Body Shop in its old faded paint.
// 1 PAINT: spray it Mango (paint lands on the car through a UV-space mask, so seams line up).
// 2 STICKERS: tap each sticker on (the real decal layers, revealed group by group).
// 3 START: hold START, the roll-up door opens, drive out into the game.
// The game (main.js) runs this first: runShop() resolves 'drive' (drove out the door) or 'skip', after the shop has
// freed its renderer, GPU memory and audio, so the city loads on its own (phones can't hold both).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { makePost } from './post.js?v=20261208';
import { Resolution } from './res.js?v=20261208';

export function runShop(opts = {}) { return new Promise(resolveShop => {
const params = new URLSearchParams(location.search);
const $ = id => document.getElementById('sh-' + id);
const A = opts.assets || 'assets/', SH = A + 'shop/';
// the opening card (the Dario's tee) carries its own loading line; an older cached index.html without it uses the loading screen
const BOOT = $('boot-bar') ? { el: $('boot'), bar: $('boot-bar'), msg: $('boot-msg') } : null;
const LD = BOOT || opts.loading || { el: $('loading'), bar: $('load-bar'), msg: $('load-msg') };
const { clamp, lerp } = THREE.MathUtils;
const easeIO = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOut = t => 1 - Math.pow(1 - t, 3);
const TOUCH = matchMedia('(pointer: coarse)').matches || params.has('touch');

// ------------------------------------------------------------------ renderer (same quality tiers as the game)
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('capture') });
function gpuName() {
  try { const gl = renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)); } catch (e) { return ''; }
}
function pickQuality() {
  const q = params.get('q');
  if (q === 'high' || q === 'mid' || q === 'low') return q;
  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if (touchOnly || /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent)) return 'low';
  const gpu = gpuName();
  if (/SwiftShader|llvmpipe|Software|Basic Render/i.test(gpu)) return 'low';
  if (/NVIDIA|GeForce|RTX|Quadro|Radeon(\(TM\))? (RX|Pro|VII)|Intel.*Arc|Apple M\d/i.test(gpu)) return 'high';
  return 'mid';
}
const Q = opts.quality || pickQuality();
const LOW = Q === 'low';
renderer.setPixelRatio(1);          // the sharpness governor (js/res.js) takes over once the post chain exists, below
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !LOW;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
Object.assign(renderer.domElement.style, { position: 'fixed', inset: '0', zIndex: '1' });
document.body.prepend(renderer.domElement);
const ANISO = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x040302);
scene.fog = new THREE.FogExp2(0x0b0805, 0.03);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.05, 200);
const post = makePost(renderer, scene, camera, { aa: Q === 'high' ? 'msaa' : Q === 'mid' ? 'fxaa' : 'auto' });
post.bloom.strength = LOW ? 0.22 : 0.3; post.bloom.threshold = 0.9; post.fin.uniforms.uVig.value = 0.5;
// how sharp the shop is drawn: phones start at 1.5x and climb toward the screen's own sharpness while frames hold
// (they were fixed at 1x). 1.5, not the race's 2: the lit shop costs several times the race per pixel (many lights,
// dust in the air).
const forcedDpr = parseFloat(params.get('dpr'));
const res = new Resolution({ tier: Q, key: 'd79-dpr-shop', start: 1.5, forced: forcedDpr > 0 ? Math.min(4, Math.max(0.5, forcedDpr)) : null, frozen: params.has('fixedres'),
  apply: d => { renderer.setPixelRatio(d); post.composer.setPixelRatio(d); if (LOW && post.fxaa) post.fxaa.enabled = d < 1.75; } });
// clear-coat glints under the tube lights stay glints, not white haze (guarded: a cached older post.js has no cap)
if (post.bloom.bright && post.bloom.bright.uniforms.uMax) post.bloom.bright.uniforms.uMax.value = 2.5;

// ------------------------------------------------------------------ the room
const ROOM = { x0: -9, x1: 9, z0: -10, z1: 8, h: 5.4 };
const DOOR = { w: 4.6, h: 3.8 };
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true, wrapT = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = wrapT ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  return t;
}
function grain(g, w, h, R, amt) {
  const id = g.getImageData(0, 0, w, h), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
}
function blotches(g, w, h, R, n, rmin, rmax, a0, a1, tint = [0, 0, 0]) {
  for (let i = 0; i < n; i++) {
    const x = R() * w, y = R() * h, r = rmin + R() * (rmax - rmin);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},${a0 + R() * (a1 - a0)})`); gr.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
    g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, r, r * (0.5 + R() * 0.6), R() * 3, 0, 7); g.fill();
  }
}
const concreteTex = (seed, base = '#78726b') => canvasTex(1024, 1024, (g, w, h) => {
  const R = rng(seed);
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2400; i++) { const v = R() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${0.015 + R() * 0.035})`; g.beginPath(); g.arc(R() * w, R() * h, 6 + R() * 70, 0, 7); g.fill(); }
  grain(g, w, h, R, 22);
  blotches(g, w, h, R, 10, 30, 150, 0.18, 0.45, [22, 17, 12]);          // oil and water stains
  g.strokeStyle = 'rgba(30,26,22,.55)'; g.lineWidth = 1.3;
  for (let i = 0; i < 8; i++) { let x = R() * w, y = R() * h; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 34; k++) { x += (R() - 0.5) * 24; y += (R() - 0.5) * 24; g.lineTo(x, y); } g.stroke(); }
  g.fillStyle = 'rgba(22,19,16,.85)'; g.fillRect(0, 0, w, 3); g.fillRect(0, 0, 3, h);   // saw-cut joints
});
// cinder block wall, 2 m wide x full height: Dario's red band low, dirty cream above
const wallTex = (seed) => canvasTex(512, 1384, (g, w, h) => {
  const R = rng(seed), bw = w / 5, bh = h / 27, yBand = h * (1 - 1.25 / ROOM.h);
  g.fillStyle = '#b9b1a2'; g.fillRect(0, 0, w, yBand);
  g.fillStyle = '#6a1f16'; g.fillRect(0, yBand, w, h - yBand);
  for (let r = 0; r < 27; r++) for (let c = -1; c < 6; c++) {
    const x = c * bw + (r % 2 ? bw / 2 : 0), y = r * bh, v = R() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${0.03 + R() * 0.06})`; g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
  }
  g.strokeStyle = 'rgba(38,32,26,.4)'; g.lineWidth = 3;
  for (let r = 0; r <= 27; r++) { g.beginPath(); g.moveTo(0, r * bh); g.lineTo(w, r * bh); g.stroke(); }
  for (let r = 0; r < 27; r++) for (let c = 0; c <= 6; c++) { const x = c * bw + (r % 2 ? bw / 2 : 0); g.beginPath(); g.moveTo(x, r * bh); g.lineTo(x, (r + 1) * bh); g.stroke(); }
  g.fillStyle = 'rgba(20,10,6,.55)'; g.fillRect(0, yBand - 4, w, 5);
  const gr = g.createLinearGradient(0, h, 0, h * 0.8); gr.addColorStop(0, 'rgba(18,12,8,.6)'); gr.addColorStop(1, 'rgba(18,12,8,0)');
  g.fillStyle = gr; g.fillRect(0, h * 0.8, w, h * 0.2);
  for (let i = 0; i < 30; i++) {
    const x = R() * w, y = R() * h * 0.7, l = 60 + R() * 360;
    const s = g.createLinearGradient(0, y, 0, y + l); s.addColorStop(0, `rgba(44,32,20,${0.08 + R() * 0.14})`); s.addColorStop(1, 'rgba(44,32,20,0)');
    g.fillStyle = s; g.fillRect(x, y, 2 + R() * 6, l);
  }
  blotches(g, w, h, R, 8, 20, 90, 0.06, 0.16, [30, 22, 14]);
  grain(g, w, h, R, 16);
}, { wrapT: false });
const slatTex = () => canvasTex(512, 512, (g, w, h) => {
  const R = rng(91);
  g.fillStyle = '#8e9296'; g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 16) {
    const gr = g.createLinearGradient(0, y, 0, y + 16);
    gr.addColorStop(0, '#b4b8bb'); gr.addColorStop(0.35, '#8f9397'); gr.addColorStop(0.8, '#5d6165'); gr.addColorStop(1, '#3b3e41');
    g.fillStyle = gr; g.fillRect(0, y, w, 16);
  }
  blotches(g, w, h, R, 14, 10, 60, 0.15, 0.4, [92, 46, 20]);       // rust
  for (let i = 0; i < 40; i++) { const x = R() * w; const s = g.createLinearGradient(0, 0, 0, h); s.addColorStop(0, 'rgba(70,40,18,0)'); s.addColorStop(1, `rgba(70,40,18,${0.1 + R() * 0.2})`); g.fillStyle = s; g.fillRect(x, R() * h * 0.5, 1 + R() * 3, h); }
  grain(g, w, h, R, 14);
});
const roofTex = () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#1b1815'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 16) { g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x, 0, 5, h); g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + 8, 0, 4, h); }
}, { repeat: [6, 6] });
const pegTex = () => canvasTex(512, 256, (g, w, h) => {
  const R = rng(5);
  g.fillStyle = '#6b4b2e'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(15,10,6,.85)';
  for (let y = 8; y < h; y += 14) for (let x = 8; x < w; x += 14) { g.beginPath(); g.arc(x, y, 2.1, 0, 7); g.fill(); }
  g.fillStyle = '#1c1c1e'; g.strokeStyle = '#1c1c1e'; g.lineCap = 'round';
  for (let i = 0; i < 9; i++) {           // wrenches + screwdrivers
    const x = 30 + i * 22, top = 26 + (i % 2) * 6, len = 70 + i * 6;
    g.lineWidth = 7; g.beginPath(); g.moveTo(x, top); g.lineTo(x, top + len); g.stroke();
    g.beginPath(); g.arc(x, top, 8, 0, 7); g.fill();
  }
  g.fillStyle = '#b3261a'; for (let i = 0; i < 5; i++) { const x = 270 + i * 26; g.fillRect(x - 6, 120, 12, 60); g.fillStyle = '#c8c8c8'; g.fillRect(x - 2, 40, 4, 80); g.fillStyle = '#b3261a'; }
  g.fillStyle = '#2a2a2c'; g.fillRect(400, 40, 70, 16); g.fillRect(430, 40, 10, 120);           // hammer
  blotches(g, w, h, R, 6, 10, 50, 0.1, 0.25, [10, 6, 2]);
});

const roomGroup = new THREE.Group();
scene.add(roomGroup);
const mStd = (o) => new THREE.MeshStandardMaterial(o);
function addMesh(geo, mat, pos, rot, { cast = false, receive = true, parent = roomGroup } = {}) {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(...pos);
  if (rot) m.rotation.set(...rot);
  m.castShadow = cast; m.receiveShadow = receive;
  parent.add(m);
  return m;
}
// floor + ceiling
const floorMat = mStd({ map: concreteTex(11), roughness: 0.9, metalness: 0 });
floorMat.map.repeat.set(3, 3);
addMesh(new THREE.PlaneGeometry(ROOM.x1 - ROOM.x0, ROOM.z1 - ROOM.z0), floorMat, [0, 0, (ROOM.z0 + ROOM.z1) / 2], [-Math.PI / 2, 0, 0]);
addMesh(new THREE.PlaneGeometry(ROOM.x1 - ROOM.x0, ROOM.z1 - ROOM.z0), mStd({ map: roofTex(), roughness: 0.8, metalness: 0.3 }), [0, ROOM.h, (ROOM.z0 + ROOM.z1) / 2], [Math.PI / 2, 0, 0]);
for (let z = ROOM.z0 + 2; z < ROOM.z1; z += 3) addMesh(new THREE.BoxGeometry(18, 0.32, 0.18), mStd({ color: 0x24201c, roughness: 0.7, metalness: 0.4 }), [0, ROOM.h - 0.16, z]);
// walls: planes with UVs in metres (u: 2 m per tile, v: full height)
const wallMat = mStd({ map: wallTex(21), roughness: 0.92 });
function wallPiece(a0, a1, y0, y1, place) {
  const g = new THREE.PlaneGeometry(a1 - a0, y1 - y0);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) { uv.setXY(i, (a0 + uv.getX(i) * (a1 - a0)) / 2, (y0 + uv.getY(i) * (y1 - y0)) / ROOM.h); }
  const m = addMesh(g, wallMat, null, null);
  place(m, (a0 + a1) / 2, (y0 + y1) / 2);
  return m;
}
const H = ROOM.h;
wallPiece(ROOM.z0, ROOM.z1, 0, H, (m, a, y) => { m.position.set(ROOM.x0, y, a); m.rotation.y = Math.PI / 2; });     // left
wallPiece(ROOM.z0, ROOM.z1, 0, H, (m, a, y) => { m.position.set(ROOM.x1, y, -a + (ROOM.z0 + ROOM.z1)); m.rotation.y = -Math.PI / 2; });   // right
wallPiece(ROOM.x0, ROOM.x1, 0, H, (m, a, y) => { m.position.set(-a, y, ROOM.z1); m.rotation.y = Math.PI; });          // back
const dx = DOOR.w / 2;                                                                                                 // front, with the door opening
wallPiece(ROOM.x0, -dx, 0, H, (m, a, y) => { m.position.set(a, y, ROOM.z0); });
wallPiece(dx, ROOM.x1, 0, H, (m, a, y) => { m.position.set(a, y, ROOM.z0); });
wallPiece(-dx, dx, DOOR.h, H, (m, a, y) => { m.position.set(a, y, ROOM.z0); });
// roll-up door (rolls up into a drum: the visible part shrinks from the bottom, the slats scroll up)
const doorTex = slatTex();
const doorMat = mStd({ map: doorTex, roughness: 0.55, metalness: 0.55 });
const door = addMesh(new THREE.PlaneGeometry(DOOR.w, DOOR.h), doorMat, [0, DOOR.h / 2, ROOM.z0 + 0.04]);
doorTex.repeat.set(1, DOOR.h / 1.2);
const doorDrum = addMesh(new THREE.BoxGeometry(DOOR.w + 0.3, 0.5, 0.5), mStd({ color: 0x2a2826, roughness: 0.6, metalness: 0.5 }), [0, DOOR.h + 0.28, ROOM.z0 + 0.3], null, { cast: true });
for (const s of [-1, 1]) addMesh(new THREE.BoxGeometry(0.12, DOOR.h, 0.16), mStd({ color: 0x3a3733, roughness: 0.5, metalness: 0.6 }), [s * (dx + 0.06), DOOR.h / 2, ROOM.z0 + 0.08]);
const doorLeak = addMesh(new THREE.PlaneGeometry(DOOR.w, 0.035), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.2, 2.2), fog: false }), [0, 0.018, ROOM.z0 + 0.045]);
// outside (seen once the door is up): street, a bright Miami morning
const outside = new THREE.Group(); scene.add(outside);
addMesh(new THREE.PlaneGeometry(40, 30), mStd({ map: concreteTex(77, '#5a5652'), roughness: 0.95 }), [0, -0.01, ROOM.z0 - 15], [-Math.PI / 2, 0, 0], { parent: outside });
const skyTex = canvasTex(16, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#9fc8ff'); gr.addColorStop(0.55, '#ffe7c4'); gr.addColorStop(1, '#fff4e2'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, fog: false });
skyMat.color.setScalar(0.0);
addMesh(new THREE.PlaneGeometry(90, 30), skyMat, [0, 10, ROOM.z0 - 30], null, { parent: outside });

// high windows on the right wall, dirty glass, with light shafts and dust in them
const WIN = [-6.4, -1.6, 3.2].map(z => ({ c: new THREE.Vector3(ROOM.x1 - 0.02, 4.05, z) }));
const SUN_DIR = new THREE.Vector3(-1.0, -0.92, 0.32).normalize();
const winTex = canvasTex(256, 160, (g, w, h) => {
  const R = rng(3);
  g.fillStyle = '#fff1d6'; g.fillRect(0, 0, w, h);
  blotches(g, w, h, R, 20, 10, 60, 0.15, 0.35, [120, 100, 70]);
  g.fillStyle = '#2b2622'; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6); g.fillRect(0, 0, 6, h); g.fillRect(w - 6, 0, 6, h); g.fillRect(w / 2 - 3, 0, 6, h); g.fillRect(0, h / 2 - 3, w, 6);
});
const winMat = new THREE.MeshBasicMaterial({ map: winTex, fog: false });
winMat.color.setScalar(2.2);
const shaftMat = new THREE.ShaderMaterial({
  uniforms: { uStr: { value: 0.14 }, uCol: { value: new THREE.Color(1.0, 0.84, 0.6) } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform float uStr; uniform vec3 uCol; varying vec2 vUv;
    void main(){ float edge = smoothstep(0.0, 0.4, vUv.x) * (1.0 - smoothstep(0.6, 1.0, vUv.x));
      float along = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.1) * smoothstep(0.0, 0.06, vUv.y);
      gl_FragColor = vec4(uCol * uStr * edge * along, 1.0); }`,
});
function shaftQuad(top, bot, wTop, wBot, axis) {
  const g = new THREE.BufferGeometry();
  const p = [top.clone().addScaledVector(axis, -wTop / 2), top.clone().addScaledVector(axis, wTop / 2), bot.clone().addScaledVector(axis, -wBot / 2), bot.clone().addScaledVector(axis, wBot / 2)];
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.flatMap(v => [v.x, v.y, v.z]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
}
const shafts = [];
for (const w of WIN) {
  addMesh(new THREE.PlaneGeometry(1.7, 1.06), winMat, [w.c.x, w.c.y, w.c.z], [0, -Math.PI / 2, 0]);
  addMesh(new THREE.BoxGeometry(0.2, 1.24, 1.9), mStd({ color: 0x24201b, roughness: 0.8 }), [ROOM.x1 - 0.05, w.c.y, w.c.z]);
  const t = w.c.y / -SUN_DIR.y;
  const bot = w.c.clone().addScaledVector(SUN_DIR, t);
  const ax2 = new THREE.Vector3().crossVectors(SUN_DIR, new THREE.Vector3(0, 0, 1)).normalize();
  for (const axis of [new THREE.Vector3(0, 0, 1), ax2]) {
    const m = new THREE.Mesh(shaftQuad(w.c, bot, 1.4, 2.1, axis), shaftMat);
    m.frustumCulled = false; m.renderOrder = 5; scene.add(m); shafts.push(m);
  }
  w.bot = bot;
}
// sunlight through the windows (one shadow-casting key on the good tiers)
const sun = new THREE.DirectionalLight(0xffd6a0, 0.0);
sun.position.set(14, 13, -4); sun.target.position.set(0, 0, 0);
sun.castShadow = !LOW;
sun.shadow.mapSize.setScalar(Q === 'high' ? 2048 : 1024);
Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 2, far: 40 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xcfd8e6, 0x2a2016, 0.05);
scene.add(hemi);

// fluorescent fixtures over the bay: tube meshes + down lights
const tubeMat = mStd({ color: 0x222222, emissive: 0xfff4e4, emissiveIntensity: 0.0, roughness: 0.4 });
const fixtures = [];
for (const [x, z] of [[-1.7, -1.4], [1.7, -1.4], [-1.7, 2.0], [1.7, 2.0], [-5.6, -4.0], [5.6, 4.2]]) {
  const f = new THREE.Group(); f.position.set(x, 4.55, z); roomGroup.add(f);
  addMesh(new THREE.BoxGeometry(0.34, 0.07, 1.6), mStd({ color: 0x3b3936, roughness: 0.6, metalness: 0.4 }), [0, 0.05, 0], null, { parent: f });
  for (const s of [-1, 1]) addMesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 10), tubeMat, [s * 0.08, -0.01, 0], [Math.PI / 2, 0, 0], { parent: f, receive: false });
  for (const s of [-0.6, 0.6]) addMesh(new THREE.CylinderGeometry(0.006, 0.006, ROOM.h - 4.6, 4), mStd({ color: 0x111111 }), [0, (ROOM.h - 4.6) / 2 + 0.08, s], null, { parent: f });
  fixtures.push(f);
}
const bayLights = [];
for (const [x, z, shadow] of [[0, -1.3, true], [0, 2.1, false]]) {
  const s = new THREE.SpotLight(0xfff1de, 0, 0, 1.15, 0.75, 2);
  s.position.set(x, 4.45, z); s.target.position.set(x, 0, z);
  s.castShadow = shadow && !LOW; s.shadow.mapSize.setScalar(1024); s.shadow.bias = -0.0004; s.shadow.normalBias = 0.02;
  scene.add(s, s.target); bayLights.push(s);
}
const roomFill = [new THREE.PointLight(0xffe6c8, 0, 0, 2), new THREE.PointLight(0xffe6c8, 0, 0, 2)];
roomFill[0].position.set(-5.6, 4.2, -4.0); roomFill[1].position.set(5.6, 4.2, 4.2);
roomFill.forEach(l => scene.add(l));
// the office in the back has its light on
const officeGlow = mStd({ color: 0x111111, emissive: 0xffa95c, emissiveIntensity: 0.9 });
addMesh(new THREE.BoxGeometry(1.1, 2.3, 0.08), mStd({ color: 0x2e241c, roughness: 0.7 }), [-4.8, 1.15, ROOM.z1 - 0.05]);
addMesh(new THREE.PlaneGeometry(0.7, 0.6), officeGlow, [-4.8, 1.65, ROOM.z1 - 0.1], [0, Math.PI, 0]);

// ------------------------------------------------------------------ props
const red = mStd({ color: 0xa3241a, roughness: 0.45, metalness: 0.3 });
const steel = mStd({ color: 0x55585b, roughness: 0.5, metalness: 0.7 });
const wood = mStd({ color: 0x6e5034, roughness: 0.85 });
const rubber = mStd({ color: 0x141414, roughness: 0.85 });
// workbench + pegboard on the left wall
addMesh(new THREE.BoxGeometry(0.8, 0.08, 3.4), wood, [ROOM.x0 + 0.45, 0.92, -4.0], null, { cast: true });
for (const [ox, oz] of [[0.35, 1.6], [0.35, -1.6], [-0.3, 1.6], [-0.3, -1.6]]) addMesh(new THREE.BoxGeometry(0.06, 0.9, 0.06), steel, [ROOM.x0 + 0.45 + ox, 0.45, -4.0 + oz]);
addMesh(new THREE.BoxGeometry(0.7, 0.04, 3.2), wood, [ROOM.x0 + 0.45, 0.3, -4.0]);
addMesh(new THREE.BoxGeometry(0.18, 0.16, 0.26), steel, [ROOM.x0 + 0.62, 1.04, -5.2], null, { cast: true });
addMesh(new THREE.PlaneGeometry(3.4, 1.2), mStd({ map: pegTex(), roughness: 0.9 }), [ROOM.x0 + 0.02, 1.75, -4.0], [0, Math.PI / 2, 0]);
// red tool chest
const chest = new THREE.Group(); chest.position.set(ROOM.x0 + 0.55, 0, -1.5); roomGroup.add(chest);
addMesh(new THREE.BoxGeometry(0.62, 1.05, 1.1), red, [0, 0.6, 0], null, { parent: chest, cast: true });
for (let i = 0; i < 6; i++) addMesh(new THREE.BoxGeometry(0.02, 0.02, 0.9), steel, [0.32, 0.25 + i * 0.15, 0], null, { parent: chest });
for (const s of [-0.4, 0.4]) addMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 10), rubber, [0, 0.05, s], [Math.PI / 2, 0, 0], { parent: chest });
// tyre stack + oil drums, back right
for (let i = 0; i < 5; i++) addMesh(new THREE.TorusGeometry(0.33, 0.12, 12, 28), rubber, [7.5, 0.13 + i * 0.24, 6.6], [Math.PI / 2, 0, i * 0.4], { cast: true });
addMesh(new THREE.TorusGeometry(0.33, 0.12, 12, 28), rubber, [6.6, 0.45, 7.55], [0.1, 0, 0], { cast: true });
for (const [x, z, c] of [[8.2, 5.2, 0x1f4f8a], [7.5, 4.9, 0xa3241a], [8.25, 4.45, 0x2b2b2b]]) {
  addMesh(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 24), mStd({ color: c, roughness: 0.5, metalness: 0.4 }), [x, 0.44, z], null, { cast: true });
  for (const y of [0.3, 0.6]) addMesh(new THREE.TorusGeometry(0.292, 0.012, 6, 32), steel, [x, y, z], [Math.PI / 2, 0, 0]);
}
// compressor, back left
addMesh(new THREE.CylinderGeometry(0.26, 0.26, 1.1, 20), red, [-6.6, 0.42, ROOM.z1 - 0.5], [0, 0, Math.PI / 2], { cast: true });
addMesh(new THREE.BoxGeometry(0.4, 0.3, 0.35), mStd({ color: 0x2a2a2a, roughness: 0.6 }), [-6.6, 0.83, ROOM.z1 - 0.5], null, { cast: true });
// paint shelf with cans (a few Mango colours on it already)
const cans = [0x97e52b, 0xf7c51b, 0xff9a1a, 0xff2e1f, 0x8a8a8a, 0x2b4f7a, 0xe8e4d8, 0x5a5a5a, 0x7a3b16];
for (let s = 0; s < 3; s++) {
  const y = 0.5 + s * 0.62;
  addMesh(new THREE.BoxGeometry(2.8, 0.04, 0.45), wood, [3.4, y, ROOM.z1 - 0.3], null, { cast: true });
  for (let i = 0; i < 11; i++) {
    const R = rng(s * 50 + i), c = cans[Math.floor(R() * cans.length)];
    addMesh(new THREE.CylinderGeometry(0.085, 0.085, 0.19, 14), mStd({ color: c, roughness: 0.45, metalness: 0.5 }), [2.2 + i * 0.23 + (R() - 0.5) * 0.04, y + 0.115, ROOM.z1 - 0.3 + (R() - 0.5) * 0.12], null, { cast: true });
  }
}
for (const x of [2.0, 4.8]) addMesh(new THREE.BoxGeometry(0.05, 1.9, 0.45), wood, [x, 0.95, ROOM.z1 - 0.3]);
// a creeper and a jack by the car, cones by the door
addMesh(new THREE.BoxGeometry(0.5, 0.06, 1.0), mStd({ color: 0x1c3e6e, roughness: 0.6 }), [-5.4, 0.12, 4.6], [0, 0.4, 0], { cast: true });
addMesh(new THREE.BoxGeometry(0.3, 0.16, 0.9), red, [5.2, 0.1, 2.6], [0, -0.6, 0], { cast: true });
for (const [x, z] of [[-3.1, -8.8], [3.2, -8.9], [3.6, -8.5]]) {
  addMesh(new THREE.ConeGeometry(0.17, 0.5, 16), mStd({ color: 0xff6a14, roughness: 0.6 }), [x, 0.27, z], null, { cast: true });
  addMesh(new THREE.BoxGeometry(0.4, 0.03, 0.4), mStd({ color: 0x111111 }), [x, 0.015, z]);
}
// ladder on the right wall
for (const s of [-0.22, 0.22]) addMesh(new THREE.BoxGeometry(0.05, 3.2, 0.06), steel, [ROOM.x1 - 0.35, 1.58, 0.5 + s], [0, 0, 0.12]);
for (let i = 0; i < 9; i++) addMesh(new THREE.CylinderGeometry(0.018, 0.018, 0.44, 6), steel, [ROOM.x1 - 0.35 + 0.12 * (0.2 + i * 0.35 - 1.58) * 0.12, 0.25 + i * 0.35, 0.5], [Math.PI / 2, 0, 0]);
// paint booth lines around the bay (worn yellow)
const lineTex = canvasTex(512, 640, (g, w, h) => {
  const R = rng(8);
  g.strokeStyle = '#d9b21f'; g.lineWidth = 12; g.strokeRect(14, 14, w - 28, h - 28);
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${0.3 + R() * 0.7})`; g.beginPath(); g.arc(R() * w, R() * h, 1 + R() * 7, 0, 7); g.fill(); }
}, { srgb: true });
lineTex.wrapS = lineTex.wrapT = THREE.ClampToEdgeWrapping; lineTex.repeat.set(1, 1);
addMesh(new THREE.PlaneGeometry(6.4, 8.0), new THREE.MeshStandardMaterial({ map: lineTex, transparent: true, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), [0, 0.006, 0.1], [-Math.PI / 2, 0, 0]);
// cobwebs in the upper corners
const webTex = canvasTex(256, 256, (g, w, h) => {
  const R = rng(13);
  g.strokeStyle = 'rgba(235,230,220,.55)'; g.lineWidth = 1;
  for (let i = 0; i < 9; i++) { const a = i / 8 * Math.PI / 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * w * 1.2, Math.sin(a) * h * 1.2); g.stroke(); }
  for (let r = 18; r < w; r += 14 + R() * 10) { g.beginPath(); for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2, rr = r * (0.9 + R() * 0.2); i ? g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.stroke(); }
}, { srgb: true });
webTex.wrapS = webTex.wrapT = THREE.ClampToEdgeWrapping;
const webMat = new THREE.MeshBasicMaterial({ map: webTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.55 });
for (const [x, z, ry] of [[ROOM.x0 + 0.01, ROOM.z1 - 0.01, Math.PI / 2], [ROOM.x1 - 0.01, ROOM.z1 - 0.01, -Math.PI / 2], [ROOM.x0 + 0.01, ROOM.z0 + 0.01, Math.PI / 2]]) {
  const m = addMesh(new THREE.PlaneGeometry(1.4, 1.4), webMat, [x, ROOM.h - 0.7, z], [0, ry, Math.PI]);
  m.position.z += (z > 0 ? -0.7 : 0.7);
}

// ------------------------------------------------------------------ dust motes (glow inside the light shafts)
const MOTES = LOW ? 700 : 1600;
const moteGeo = new THREE.BufferGeometry();
{
  const R = rng(4), p = new Float32Array(MOTES * 3), sd = new Float32Array(MOTES);
  for (let i = 0; i < MOTES; i++) { p[i * 3] = lerp(-8, 8.6, R()); p[i * 3 + 1] = lerp(0.2, 5.0, R()); p[i * 3 + 2] = lerp(-9.5, 7.5, R()); sd[i] = R(); }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(p, 3)); moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
}
const moteMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uLit: { value: 0 }, uA: { value: WIN.map(w => w.c) }, uD: { value: [SUN_DIR, SUN_DIR, SUN_DIR] } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `attribute float aSeed; uniform float uTime, uScale, uLit; uniform vec3 uA[3]; uniform vec3 uD[3]; varying float vB;
    void main(){
      vec3 p = position; float t = uTime * (0.08 + 0.08 * fract(aSeed * 7.3));
      p.x += sin(t * 1.3 + aSeed * 20.0) * 0.4; p.y += sin(t * 0.9 + aSeed * 13.0) * 0.3; p.z += cos(t * 1.1 + aSeed * 9.0) * 0.4;
      float glow = 0.0;
      for (int i = 0; i < 3; i++) {
        vec3 ap = p - uA[i]; float s = dot(ap, uD[i]); vec3 c = uA[i] + uD[i] * s; float r = 0.55 + s * 0.08;
        glow = max(glow, (1.0 - smoothstep(r * 0.45, r, distance(p, c))) * step(0.0, s));
      }
      vB = (0.05 + glow * 1.3) * (1.0 - 0.6 * uLit) * (0.4 + 0.6 * fract(aSeed * 11.7));
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = uScale * (0.5 + fract(aSeed * 5.7)) / -mv.z;
    }`,
  fragmentShader: 'varying float vB; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)); gl_FragColor = vec4(vec3(1.0, 0.9, 0.75) * vB * a, 1.0); }',
});
const motes = new THREE.Points(moteGeo, moteMat); motes.frustumCulled = false; scene.add(motes);

// ------------------------------------------------------------------ particles (spray mist, sparkles, exhaust)
class Particles {
  constructor(n, { additive = false } = {}) {
    this.n = n; this.i = 0;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.c = new Float32Array(n * 3);
    this.size = new Float32Array(n); this.alpha = new Float32Array(n); this.life = new Float32Array(n); this.max = new Float32Array(n).fill(1);
    this.s0 = new Float32Array(n); this.grow = new Float32Array(n); this.a0 = new Float32Array(n); this.drag = new Float32Array(n); this.grav = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(this.c, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1)); g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1 } }, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aColor; uniform float uScale; varying vec3 vC; varying float vA;
        void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aAlpha > 0.0 ? uScale * aSize / -mv.z : 0.0; }`,
      fragmentShader: additive
        ? 'varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.1, length(d)) * vA; gl_FragColor = vec4(vC * a, 1.0); }'
        : 'varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.15, length(d)) * vA; if (a < 0.004) discard; gl_FragColor = vec4(vC, a); }',
    });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 8;
    scene.add(this.pts);
  }
  spawn(p, v, { life = 0.5, size = 0.05, grow = 0, color, alpha = 0.6, drag = 0, grav = 0 }) {
    const i = this.i; this.i = (this.i + 1) % this.n;
    this.p.set([p.x, p.y, p.z], i * 3); this.v.set([v.x, v.y, v.z], i * 3); this.c.set([color.r, color.g, color.b], i * 3);
    this.life[i] = life; this.max[i] = life; this.s0[i] = size; this.grow[i] = grow; this.a0[i] = alpha; this.drag[i] = drag; this.grav[i] = grav;
  }
  update(dt) {
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) { this.alpha[i] = 0; any = true; } continue; }
      any = true;
      this.life[i] -= dt;
      const k = Math.exp(-this.drag[i] * dt);
      this.v[i * 3] *= k; this.v[i * 3 + 1] = this.v[i * 3 + 1] * k - this.grav[i] * dt; this.v[i * 3 + 2] *= k;
      this.p[i * 3] += this.v[i * 3] * dt; this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt; this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      const f = Math.max(0, this.life[i] / this.max[i]);
      this.size[i] = this.s0[i] + this.grow[i] * (1 - f);
      this.alpha[i] = this.a0[i] * Math.min(1, f * 3) * (this.life[i] > 0 ? 1 : 0);
    }
    if (any) for (const k of ['position', 'aSize', 'aAlpha', 'aColor']) this.pts.geometry.attributes[k].needsUpdate = true;
  }
}
const mist = new Particles(LOW ? 500 : 1100);
const sparks = new Particles(400, { additive: true });
const smoke = new Particles(260);
const MANGO = ['#97e52b', '#c8de22', '#f7c51b', '#ff9a1a', '#ff5a1a', '#ff2e1f'].map(c => new THREE.Color(c));

// ------------------------------------------------------------------ shader bits shared by the car materials
const U = {
  dust: { value: 1 }, dustCol: { value: new THREE.Color('#8b8377') },
  orig: { value: new THREE.Color('#b0582a') }, bleach: { value: new THREE.Color('#d5a27a') },
  full: { value: null }, ids: { value: null }, mask: { value: null }, fill: { value: 0 },
  reveal: { value: [0, 0, 0, 0, 0] }, flash: { value: [0, 0, 0, 0, 0] },
};
const NOISE = `
  varying vec3 vWPos; varying vec3 vWNor;
  float hash3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }
  float dustField(vec3 p, vec3 n){ float up = smoothstep(-0.25, 0.9, n.y); float blot = fbm(p * 2.3); float gr = vnoise(p * 38.0);
    return clamp((0.3 + 0.7 * up) * (0.55 + 0.65 * blot) + (gr - 0.5) * 0.18, 0.0, 1.0); }
  uniform float uDust; uniform vec3 uDustCol;
`;
function inject(sh) {
  sh.uniforms.uDust = U.dust; sh.uniforms.uDustCol = U.dustCol;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNor;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNor = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE);
}
function dustify(mat, { glass = false } = {}) {
  mat.onBeforeCompile = sh => {
    inject(sh);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float gDust = dustField(vWPos, vWNor) * uDust;
        float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum), gDust * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, uDustCol, gDust * 0.78);
        ${glass ? 'diffuseColor.a = mix(diffuseColor.a, 0.9, gDust);' : ''}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.96, gDust);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - 0.85 * gDust;')
      .replace('material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat * (1.0 - gDust);');
  };
  mat.customProgramCacheKey = () => glass ? 'dustglass' : 'dust';
  mat.needsUpdate = true;
}
function paintify(mat) {
  mat.onBeforeCompile = sh => {
    inject(sh);
    for (const k of ['orig', 'bleach', 'full', 'ids', 'mask', 'fill', 'reveal', 'flash']) sh.uniforms['u' + k[0].toUpperCase() + k.slice(1)] = U[k];
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uOrig, uBleach; uniform sampler2D uFull, uIds, uMask; uniform float uFill; uniform float uReveal[5]; uniform float uFlash[5];`)
      .replace('#include <map_fragment>', `
        vec3 pOnly = texture2D(map, vMapUv).rgb;
        vec3 pFull = texture2D(uFull, vMapUv).rgb;
        float gid = floor(texture2D(uIds, vMapUv).r * 8.0 + 0.5);
        float rev = 0.0, fl = 0.0;
        for (int i = 0; i < 5; i++) { if (abs(gid - float(i + 1)) < 0.5) { rev = uReveal[i]; fl = uFlash[i]; } }
        vec3 painted = mix(pOnly, pFull, rev) + fl * vec3(1.0, 0.85, 0.55);
        float m = max(texture2D(uMask, vMapUv).r, uFill);
        float speck = vnoise(vWPos * 95.0);
        m = clamp(smoothstep(0.06, 0.8, m) + (speck - 0.5) * 0.9 * m * (1.0 - m), 0.0, 1.0);
        // the old paint: faded orange, chalky on top, oxidised in patches, rust low on the body
        float up = smoothstep(0.15, 0.95, vWNor.y);
        vec3 orig = mix(uOrig, uBleach, clamp(up * 0.8 + (fbm(vWPos * 1.6) - 0.5) * 0.7, 0.0, 1.0));
        float rust = smoothstep(0.6, 0.78, fbm(vWPos * 4.5 + 7.0)) * smoothstep(0.62, 0.2, vWPos.y);
        orig = mix(orig, vec3(0.2, 0.09, 0.04), rust * 0.85);
        vec3 col = mix(orig, painted, m);
        float gDust = dustField(vWPos, vWNor) * uDust * (1.0 - m);
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, vec3(lum), gDust * 0.45);
        col = mix(col, uDustCol, gDust * 0.7);
        diffuseColor.rgb = col;
        float gPaint = m;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.72, roughnessFactor, gPaint); roughnessFactor = mix(roughnessFactor, 0.97, gDust);')
      .replace('material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat * gPaint;');
  };
  mat.customProgramCacheKey = () => 'paint';
  mat.needsUpdate = true;
}

// ------------------------------------------------------------------ the paint mask (painted in the car's UV space)
const UV_VS = `varying vec3 vP; varying vec3 vN;
  void main(){ vP = (modelMatrix * vec4(position, 1.0)).xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }`;
class PaintMask {
  constructor(meshes, size) {
    const opt = { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.size = size;
    this.paint = new THREE.WebGLRenderTarget(size, size, opt);
    this.disp = new THREE.WebGLRenderTarget(size, size, opt);
    this.valid = new THREE.WebGLRenderTarget(size, size, { ...opt, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.cov = new THREE.WebGLRenderTarget(64, 64, opt);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.brush = new THREE.ShaderMaterial({
      uniforms: { uB: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3() }, uR: { value: 0.27 }, uStr: { value: 0 } },
      vertexShader: UV_VS, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
      fragmentShader: `uniform vec3 uB, uDir; uniform float uR, uStr; varying vec3 vP; varying vec3 vN;
        void main(){ float d = distance(vP, uB);
          float a = 1.0 - smoothstep(uR * 0.4, uR, d);
          a += 0.18 * (1.0 - smoothstep(uR, uR * 2.3, d));             // overspray
          float facing = smoothstep(-0.05, 0.3, dot(normalize(vN), -uDir));
          gl_FragColor = vec4(vec3(a * facing * uStr), 1.0); }`,
    });
    this.validMat = new THREE.ShaderMaterial({
      vertexShader: UV_VS, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
      fragmentShader: 'varying vec3 vP; varying vec3 vN; void main(){ gl_FragColor = vec4(1.0, step(-0.35, normalize(vN).y), 0.0, 1.0); }',
    });
    this.uvScene = new THREE.Scene();
    for (const m of meshes) {
      const c = new THREE.Mesh(m.geometry, this.brush);
      c.matrixAutoUpdate = false; c.matrix.copy(m.matrixWorld); c.frustumCulled = false;
      this.uvScene.add(c);
    }
    this.dilate = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tP: { value: this.paint.texture }, tV: { value: this.valid.texture }, uTx: { value: 1 / size } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tP, tV; uniform float uTx; varying vec2 vUv;
        void main(){ float c = texture2D(tP, vUv).r;
          if (texture2D(tV, vUv).r > 0.5) { gl_FragColor = vec4(vec3(c), 1.0); return; }
          float m = 0.0;
          for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) { vec2 o = vec2(float(x), float(y)) * uTx;
            m = max(m, texture2D(tP, vUv + o).r * step(0.5, texture2D(tV, vUv + o).r)); }
          gl_FragColor = vec4(vec3(m), 1.0); }`,
    }));
    this.covQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tP: { value: this.paint.texture }, tV: { value: this.valid.texture } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tP, tV; varying vec2 vUv;
        void main(){ float p = 0.0, v = 0.0;
          for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec2 uv = vUv + (vec2(float(x), float(y)) - 1.5) / 256.0;
            float g = texture2D(tV, uv).g; v += g; p += g * step(0.35, texture2D(tP, uv).r); }
          gl_FragColor = vec4(p / 16.0, v / 16.0, 0.0, 1.0); }`,
    }));
    this.buf = new Uint8Array(64 * 64 * 4);
    // fill the valid mask once, clear the paint
    const was = renderer.getRenderTarget(), ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    for (const rt of [this.paint, this.disp, this.valid]) { renderer.setRenderTarget(rt); renderer.clear(); }
    this.uvScene.overrideMaterial = this.validMat;
    renderer.setRenderTarget(this.valid); renderer.render(this.uvScene, this.ortho);
    this.uvScene.overrideMaterial = null;
    renderer.setRenderTarget(was); renderer.autoClear = ac;
    this.texture = this.disp.texture;
  }
  spray(point, dir, strength, radius) {
    this.brush.uniforms.uB.value.copy(point); this.brush.uniforms.uDir.value.copy(dir);
    this.brush.uniforms.uStr.value = strength; this.brush.uniforms.uR.value = radius;
    const was = renderer.getRenderTarget(), ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.paint); renderer.render(this.uvScene, this.ortho);
    renderer.setRenderTarget(this.disp); this.dilate.render(renderer);
    renderer.setRenderTarget(was); renderer.autoClear = ac;
  }
  coverage() {
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.cov); this.covQuad.render(renderer);
    renderer.readRenderTargetPixels(this.cov, 0, 0, 64, 64, this.buf);
    renderer.setRenderTarget(was);
    let p = 0, v = 0;
    for (let i = 0; i < this.buf.length; i += 4) { p += this.buf[i]; v += this.buf[i + 1]; }
    return v > 0 ? p / v : 0;
  }
}

// ------------------------------------------------------------------ audio (real recordings: the game's engine takes + the shop cuts)
const AU = { ctx: null, buf: {}, loops: {} };
const SOUNDS = { room: SH + 'sfx/room.mp3', lights: SH + 'sfx/lights.mp3', spray: SH + 'sfx/spray.mp3', sprayStart: SH + 'sfx/spray_start.mp3', sticker: SH + 'sfx/sticker.mp3',
  door: SH + 'sfx/door.mp3', ignite: A + 'audio/ignite.wav', idle: A + 'audio/idle.wav', rev: A + 'audio/rev.wav', click: A + 'audio/click.mp3', whoosh: A + 'audio/whoosh.mp3' };
const rawAudio = {};
// The sounds download after the car and the room are in (nothing plays before the first tap, and they were 1.9 MB
// in the way of the opening). The engine takes are the race's too: the loader keeps them for it.
let audioFetch = null;
function fetchAudio() {
  if (audioFetch) return audioFetch;
  if (window.__net) window.__net.warm(Object.values(SOUNDS).filter(u => u.startsWith(A + 'audio/')), { keep: true });
  audioFetch = Promise.all(Object.entries(SOUNDS).map(([k, u]) => fetch(u).then(r => r.ok ? r.arrayBuffer() : null).then(b => { rawAudio[k] = b; }).catch(() => { })));
  return audioFetch;
}
async function audioUnlock() {
  if (AU.ctx) return;
  const C = window.AudioContext || window.webkitAudioContext;
  if (!C) return;
  AU.ctx = new C(); AU.master = AU.ctx.createGain(); AU.master.gain.value = 0.9; AU.master.connect(AU.ctx.destination);
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { }
  await fetchAudio();
  await Promise.all(Object.entries(rawAudio).map(async ([k, b]) => { if (!b) return; try { AU.buf[k] = await AU.ctx.decodeAudioData(b.slice(0)); } catch (e) { } }));
}
function play(k, { gain = 1, loop = false, rate = 1, offset = 0, fadeIn = 0 } = {}) {
  if (!AU.ctx || !AU.buf[k]) return null;
  const s = AU.ctx.createBufferSource(); s.buffer = AU.buf[k]; s.loop = loop; s.playbackRate.value = rate;
  const g = AU.ctx.createGain(); g.gain.value = fadeIn ? 0 : gain;
  if (fadeIn) g.gain.setTargetAtTime(gain, AU.ctx.currentTime, fadeIn / 3);
  s.connect(g).connect(AU.master); s.start(0, offset);
  return { s, g, stop(f = 0.15) { try { g.gain.setTargetAtTime(0, AU.ctx.currentTime, f / 3); s.stop(AU.ctx.currentTime + f + 0.05); } catch (e) { } } };
}
function setGain(h, v, t = 0.08) { if (h && AU.ctx) h.g.gain.setTargetAtTime(v, AU.ctx.currentTime, t); }

// ------------------------------------------------------------------ loading
const manager = new THREE.LoadingManager();
manager.onProgress = (url, a, b) => { LD.bar.style.width = Math.round(a / b * 100) + '%'; };
const draco = new DRACOLoader(manager).setDecoderPath(opts.vendor || 'vendor/three/addons/libs/draco/gltf/');
const gltfL = new GLTFLoader(manager).setDRACOLoader(draco);
const texL = new THREE.TextureLoader(manager);
const loadTex = (u) => new Promise((res, rej) => texL.load(u, res, undefined, rej));

let car, carBox, carCenter, paintMeshes = [], carMeshes = [], group6 = [], lightMats = { front: [], rear: [] }, wheels = [], mask, groupPts = [];
// Draw everything once behind the opening card (nothing skipped for being off screen or hidden). A shader is only
// really built the first time something is drawn with it; that froze the page for seconds on the first frame, right
// after the card said ready, and again each time a new part of the room came into view.
function warmFrame() {
  const cull = [], hid = [];
  scene.traverse(o => { if (o.frustumCulled) { o.frustumCulled = false; cull.push(o); } if (!o.visible && !o.isLight) { o.visible = true; hid.push(o); } });
  try { updateCamera(0); post.composer.render(0); } catch (e) { }
  for (const o of cull) o.frustumCulled = true;
  for (const o of hid) o.visible = false;
}
const headSpots = [];
async function load() {
  // The car first, then the paint and the wall art. Compiling the car's shaders is the slow part of opening the shop
  // on a phone; this way it happens while those pictures are still downloading (index.html started the car's
  // download before this code had even arrived). Every device gets the 2K paint as WebP (half the bytes of the old
  // JPEGs; phones had 1K). Phones load the light car file: its own paint is swapped for these layers anyway.
  const carG = await gltfL.loadAsync(A + (LOW ? 'mango911_m.glb' : 'mango911.glb'));
  window.__shopT = { car: Math.round(performance.now()) };       // ms since the page opened (tests: phone_bench.py)
  draco.dispose();
  // the textures exist from here on (empty), so every material is complete and can compile; each picture lands in
  // its texture when it arrives
  const arrivals = [];
  const tex = u => { let t; arrivals.push(new Promise((res, rej) => { t = texL.load(u, res, undefined, rej); })); return t; };
  const tPaint = tex(SH + 'paint_only.webp'), tFull = tex(SH + 'paint_full.webp'), tIds = tex(SH + 'paint_ids.png');
  const tArc = tex(SH + 'sign_arc.webp'), tBlock = tex(SH + 'sign_block.webp'), tPoster = tex(SH + 'poster.webp');
  const pictures = Promise.all(arrivals); pictures.catch(() => { });
  for (const t of [tPaint, tFull]) { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; }
  tIds.flipY = false; tIds.colorSpace = THREE.NoColorSpace; tIds.minFilter = tIds.magFilter = THREE.NearestFilter; tIds.generateMipmaps = false;
  U.full.value = tFull; U.ids.value = tIds;
  for (const t of [tArc, tBlock, tPoster]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; }
  // the Dario's type painted on the walls, the line-art poster framed on the back wall (sized once their pictures are in)
  const signMat = (t) => new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const sArc = addMesh(new THREE.PlaneGeometry(1, 1), signMat(tArc), [ROOM.x0 + 0.03, 3.85, -1.3], [0, Math.PI / 2, 0]);
  const sBlock = addMesh(new THREE.PlaneGeometry(1, 1), signMat(tBlock), [5.9, 3.1, ROOM.z1 - 0.03], [0, Math.PI, 0]);
  const pFrame = addMesh(new THREE.BoxGeometry(1, 1, 0.04), mStd({ color: 0x0d0d0d, roughness: 0.4 }), [-2.6, 2.3, ROOM.z1 - 0.04]);
  const pArt = addMesh(new THREE.PlaneGeometry(1, 1), mStd({ map: tPoster, roughness: 0.6 }), [-2.6, 2.3, ROOM.z1 - 0.065], [0, Math.PI, 0]);
  const sizeArt = () => {
    sArc.scale.set(6.6, 6.6 * tArc.image.height / tArc.image.width, 1);
    sBlock.scale.set(3.4, 3.4 * tBlock.image.height / tBlock.image.width, 1);
    const pw = 1.5, ph = pw * tPoster.image.height / tPoster.image.width;
    pFrame.scale.set(pw + 0.1, ph + 0.1, 1); pArt.scale.set(pw, ph, 1);
  };

  // the car
  car = carG.scene;
  scene.add(car);
  car.updateMatrixWorld(true);
  carBox = new THREE.Box3().setFromObject(car);
  carCenter = carBox.getCenter(new THREE.Vector3());
  car.traverse(o => {
    if (/^wheel_(fl|fr|rl|rr)$/.test(o.name)) { o.rotation.order = 'YXZ'; wheels.push(o); }
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    carMeshes.push(o);
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (m.name === 'SG911_PaintBaked') {
        if (m.map && m.map !== tPaint) { const old = m.map; m.map = tPaint; old.dispose(); if (old.image && old.image.close) old.image.close(); }
        m.envMapIntensity = 1.2; m.roughness = 0.38; if ('clearcoat' in m) { m.clearcoat = 1; m.clearcoatRoughness = 0.14; }
        if (!m.userData.done) { paintify(m); m.userData.done = true; }
        paintMeshes.push(o);
      } else if (!m.userData.done) {
        dustify(m, { glass: m.name === 'SG_Glass' });
        if (m.name === 'SG_Glass') { m.transparent = true; m.depthWrite = false; }
        m.userData.done = true;
      }
      if (/SG_Banner|SG_Crest|SG_BumperText/.test(m.name)) { o.visible = false; group6.push(o); }
      if (/vehiclelights|comet_lights/.test(m.name)) lightMats.front.push(m);
      if (/lights_lod0/.test(m.name)) lightMats.rear.push(m);
    }
  });
  // headlights (aimed at the door), riding with the car
  for (const s of [-1, 1]) {
    const h = new THREE.SpotLight(0xfff3df, 0, 26, 0.42, 0.55, 1.6);
    h.position.set(carCenter.x + s * 0.62, 0.72, carBox.min.z - 0.05);
    h.target.position.set(carCenter.x + s * 0.8, 0.3, carBox.min.z - 8);
    car.add(h, h.target); headSpots.push(h);
  }
  // soft contact shadow under the car
  const blob = canvasTex(256, 256, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(0,0,0,.92)'); gr.addColorStop(0.55, 'rgba(0,0,0,.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, { srgb: false });
  blob.wrapS = blob.wrapT = THREE.ClampToEdgeWrapping;
  const sz = carBox.getSize(new THREE.Vector3());
  addMesh(new THREE.PlaneGeometry(sz.x * 1.35, sz.z * 1.18), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, color: 0x000000, opacity: 0.85 }), [carCenter.x, 0.008, carCenter.z], [-Math.PI / 2, 0, 0], { parent: car });

  mask = new PaintMask(paintMeshes, LOW ? 512 : 1024);
  U.mask.value = mask.texture;

  // environment for the paint (dim in the dark shop)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.12;
  // Shaders compile in the background where the browser can (the old blocking compile froze the page for seconds on
  // the first frame, right after the card said ready), while the pictures finish downloading.
  await renderer.compileAsync(scene, camera).catch(() => { });
  warmFrame();                 // the shaders, for real (the pictures are still on their way: they get their turn below)
  window.__shopT.shaders = Math.round(performance.now());
  await pictures;
  window.__shopT.files = Math.round(performance.now());
  sizeArt();
  groupPts = stickerPoints(tIds);
}

// where each sticker group sits on the car (for the sparkles): triangle centres whose UV lands on that group
function stickerPoints(tIds) {
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(tIds.image, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data;
  const pts = [[], [], [], [], []], a = new THREE.Vector3(), b = new THREE.Vector3(), cc = new THREE.Vector3();
  for (const m of paintMeshes) {
    const pos = m.geometry.attributes.position, uv = m.geometry.attributes.uv, idx = m.geometry.index;
    if (!uv) continue;
    const n = (idx ? idx.count : pos.count) / 3;
    for (let t = 0; t < n; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) {
        const u = uv.getX(i0) * w[0] + uv.getX(i1) * w[1] + uv.getX(i2) * w[2], v = uv.getY(i0) * w[0] + uv.getY(i1) * w[1] + uv.getY(i2) * w[2];
        const gid = Math.round(d[(clamp(Math.floor(v * N), 0, N - 1) * N + clamp(Math.floor(u * N), 0, N - 1)) * 4] / 255 * 8);
        if (gid < 1 || gid > 5) continue;
        a.fromBufferAttribute(pos, i0).multiplyScalar(w[0]); b.fromBufferAttribute(pos, i1).multiplyScalar(w[1]); cc.fromBufferAttribute(pos, i2).multiplyScalar(w[2]);
        pts[gid - 1].push(a.clone().add(b).add(cc).applyMatrix4(m.matrixWorld));
      }
    }
  }
  return pts.map(p => p.length > 60 ? p.filter((_, i) => i % Math.ceil(p.length / 60) === 0) : p);
}

// ------------------------------------------------------------------ camera rig: orbit the car, scripted moves
const cam = { az: -2.55, el: 0.2, dist: 6.6, tgt: new THREE.Vector3(0, 0.55, 0), shake: 0 };
const goal = { az: cam.az, el: cam.el, dist: cam.dist };
let camTween = null, camFree = null;     // camFree: explicit position + look (the drive out)
function camTo(o, dur = 1.6) {
  camTween = { from: { az: cam.az, el: cam.el, dist: cam.dist, tgt: cam.tgt.clone() }, to: { az: o.az ?? cam.az, el: o.el ?? cam.el, dist: o.dist ?? cam.dist, tgt: o.tgt ? o.tgt.clone() : cam.tgt.clone() }, t: 0, dur };
  let d = camTween.to.az - camTween.from.az;
  while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
  camTween.to.az = camTween.from.az + d;
  play('whoosh', { gain: 0.22 });
}
function updateCamera(dt) {
  if (camTween) {
    camTween.t += dt / camTween.dur;
    const k = easeIO(Math.min(1, camTween.t)), f = camTween.from, t = camTween.to;
    cam.az = lerp(f.az, t.az, k); cam.el = lerp(f.el, t.el, k); cam.dist = lerp(f.dist, t.dist, k); cam.tgt.lerpVectors(f.tgt, t.tgt, k);
    goal.az = cam.az; goal.el = cam.el; goal.dist = cam.dist;
    if (camTween.t >= 1) camTween = null;
  } else {
    const k = 1 - Math.exp(-dt * 10);
    cam.az += (goal.az - cam.az) * k; cam.el += (goal.el - cam.el) * k; cam.dist += (goal.dist - cam.dist) * k;
  }
  if (camFree) { camera.position.copy(camFree.pos); camera.lookAt(camFree.look); }
  else {
    const p = new THREE.Vector3(cam.tgt.x + cam.dist * Math.cos(cam.el) * Math.sin(cam.az), cam.tgt.y + cam.dist * Math.sin(cam.el), cam.tgt.z + cam.dist * Math.cos(cam.el) * Math.cos(cam.az));
    p.x = clamp(p.x, ROOM.x0 + 0.5, ROOM.x1 - 0.5); p.z = clamp(p.z, ROOM.z0 + 0.5, ROOM.z1 - 0.5); p.y = clamp(p.y, 0.35, ROOM.h - 0.6);
    camera.position.copy(p); camera.lookAt(cam.tgt);
  }
  if (cam.shake > 0) { cam.shake = Math.max(0, cam.shake - dt * 1.5); camera.position.x += (Math.random() - 0.5) * 0.04 * cam.shake; camera.position.y += (Math.random() - 0.5) * 0.04 * cam.shake; }
  const portrait = camera.aspect < 1;
  camera.fov = portrait ? 58 : 42; camera.updateProjectionMatrix();
}

// ------------------------------------------------------------------ steps + UI
let step = 'loading', busy = false;
const HINTS = {
  paint: TOUCH ? 'Swipe across the car to spray it Mango. Swipe the floor to walk around.' : 'Drag across the car to spray it Mango. Drag the floor to walk around.',
  stickers: 'Tap a sticker to put it on.',
  start: 'Hold START to fire it up.',
  drive: 'She runs. Take her out.',
};
function setStep(s) {
  step = s;
  const order = ['paint', 'stickers', 'start'];
  for (const c of document.querySelectorAll('#sh-steps .sh-chip')) {
    const i = order.indexOf(c.dataset.s), cur = order.indexOf(s === 'drive' ? 'start' : s);
    c.classList.toggle('on', c.dataset.s === s || (s === 'drive' && c.dataset.s === 'start'));
    c.classList.toggle('done', i < cur);
  }
  $('hint').textContent = HINTS[s] || '';
  $('meter').classList.toggle('hidden', s !== 'paint');
  $('tray').classList.toggle('out', s !== 'stickers');
  $('startbox').classList.toggle('hidden', !(s === 'start' || s === 'drive'));
  $('hud').classList.remove('hidden');
}
function callout(text, ms = 1600) {
  const el = $('callout'); el.textContent = text; el.classList.add('on');
  clearTimeout(callout.t); callout.t = setTimeout(() => el.classList.remove('on'), ms);
}
const tweens = [];
function tween(dur, fn, done) { tweens.push({ t: 0, dur, fn, done }); }
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

// lights: dark (only the windows) -> on (tubes flicker on)
const LIGHT = { tubes: 0, sunK: 1 };
function applyLights(lit) {
  tubeMat.emissiveIntensity = 2.2 * LIGHT.tubes;
  for (const s of bayLights) s.intensity = 48 * LIGHT.tubes;
  for (const l of roomFill) l.intensity = 22 * LIGHT.tubes;
  hemi.intensity = 0.05 + 0.3 * LIGHT.tubes;
  scene.environmentIntensity = 0.12 + 0.45 * LIGHT.tubes;
  sun.intensity = 1.5 * LIGHT.sunK;
  shaftMat.uniforms.uStr.value = 0.14 * (1 - 0.55 * LIGHT.tubes) * LIGHT.sunK;
  moteMat.uniforms.uLit.value = LIGHT.tubes;
}
async function lightsOn() {
  play('lights', { gain: 0.9 });
  const steps = [[120, 1], [190, 0], [330, 0.7], [400, 0], [540, 1]];
  let tPrev = 0;
  for (const [t, v] of steps) { await wait(t - tPrev); tPrev = t; LIGHT.tubes = v; }
}

async function openShop() {
  play('click', { gain: 0.5 });
  $('intro').classList.add('out');
  $('credits-link').classList.add('hidden');
  await audioUnlock();
  AU.loops.room = play('room', { gain: 0.55, loop: true, fadeIn: 1.5 });
  await wait(350);
  await lightsOn();
  camTo({ az: 2.35, el: 0.2, dist: 6.2, tgt: new THREE.Vector3(0, 0.55, 0) }, 3.2);
  await wait(2600);
  setStep('paint');
  $('intro').classList.add('hidden');
}

// ---- 1 PAINT
const BRUSH_R = 0.36, DONE_AT = 0.8;     // spray radius (m); share of the reachable paint that finishes the job
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const SPR = { on: false, x: 0, y: 0, hit: null, sinceRay: 0, total: 0, last: 0 };
const ring = new THREE.Mesh(new THREE.RingGeometry(0.31, 0.345, 48), new THREE.MeshBasicMaterial({ color: 0x97e52b, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
ring.visible = false; ring.renderOrder = 9; scene.add(ring);
function pick(x, y) {
  ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(paintMeshes, false);
  return hits.length ? hits[0] : null;
}
const nozzle = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpN = new THREE.Vector3();
function sprayFrame(dt) {
  SPR.sinceRay += dt;
  if (SPR.moved || SPR.sinceRay > 0.05) { SPR.hit = pick(SPR.x, SPR.y); SPR.sinceRay = 0; SPR.moved = false; }
  const h = SPR.hit;
  if (!h) { setGain(AU.loops.spray, 0.12); return; }
  setGain(AU.loops.spray, 0.55);
  const dir = ray.ray.direction.clone();
  mask.spray(h.point, dir, Math.min(1, dt * 4.5), BRUSH_R);
  SPR.total += dt;
  // mist from the gun (just off the bottom right of the view) to the panel, plus a cloud where it lands
  camera.getWorldDirection(tmpV);
  nozzle.copy(camera.position).addScaledVector(tmpV, 0.55);
  nozzle.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), TOUCH ? 0.0 : 0.22);
  nozzle.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), -0.2);
  const to = h.point, n = Math.max(2, Math.round(dt * 320));
  for (let i = 0; i < n; i++) {
    const tgt = tmpV.copy(to).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4));
    const v = tgt.sub(nozzle); const T = 0.14 + Math.random() * 0.08; v.multiplyScalar(1 / T);
    mist.spawn(nozzle, v, { life: T, size: 0.012, grow: 0.05, color: MANGO[(Math.random() * MANGO.length) | 0], alpha: 0.35 });
  }
  tmpN.copy(h.face ? h.face.normal : new THREE.Vector3(0, 1, 0)).transformDirection(h.object.matrixWorld);
  for (let i = 0; i < Math.max(1, Math.round(dt * 90)); i++) {
    const v = tmpN.clone().multiplyScalar(0.15 + Math.random() * 0.25).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, Math.random() * 0.2, (Math.random() - 0.5) * 0.5));
    mist.spawn(h.point.clone().addScaledVector(tmpN, 0.03), v, { life: 0.7 + Math.random() * 0.5, size: 0.05, grow: 0.25, color: MANGO[(Math.random() * MANGO.length) | 0], alpha: 0.16, drag: 1.5 });
  }
}
function updateRing() {
  const h = (SPR.on && SPR.hit) || (!TOUCH && SPR.hover);
  if (step !== 'paint' || !h) { ring.visible = false; return; }
  tmpN.copy(h.face ? h.face.normal : new THREE.Vector3(0, 1, 0)).transformDirection(h.object.matrixWorld);
  ring.position.copy(h.point).addScaledVector(tmpN, 0.012);
  ring.lookAt(tmpV.copy(h.point).add(tmpN));
  ring.material.color.set(SPR.on ? 0xf7c51b : 0x97e52b);
  ring.visible = true;
}
let covT = 0, coverage = 0;
function updatePaint(dt) {
  if (step !== 'paint') return;
  if (SPR.on) sprayFrame(dt);
  covT += dt;
  if (covT > 0.3 && SPR.total > SPR.last) {
    covT = 0; SPR.last = SPR.total;
    coverage = mask.coverage();
    const pct = Math.min(100, Math.round(coverage / DONE_AT * 100));
    $('meter-fill').style.width = pct + '%'; $('meter-num').textContent = pct + '%';
    if (coverage >= DONE_AT) finishPaint();
  }
}
async function finishPaint() {
  if (step !== 'paint') return;
  step = 'paintdone'; SPR.on = false; setGain(AU.loops.spray, 0);
  $('meter-fill').style.width = '100%'; $('meter-num').textContent = '100%';
  callout('FRESH PAINT', 2200);
  play('sprayStart', { gain: 0.8 });
  tween(1.6, k => { U.fill.value = easeOut(k); });
  tween(2.2, k => { U.dust.value = 1 - easeOut(k); });
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * Math.PI * 2, r = 2.4 + Math.random() * 0.6;
    const p = new THREE.Vector3(carCenter.x + Math.cos(a) * r * 0.55, 0.2 + Math.random() * 1.2, carCenter.z + Math.sin(a) * r);
    mist.spawn(p, new THREE.Vector3(Math.cos(a) * 0.4, 0.3 + Math.random() * 0.3, Math.sin(a) * 0.4), { life: 1.4 + Math.random(), size: 0.12, grow: 0.6, color: MANGO[(Math.random() * MANGO.length) | 0], alpha: 0.12, drag: 1.2 });
  }
  camTo({ az: cam.az + 0.9, el: 0.16, dist: 6.4 }, 3.0);
  await wait(3300);
  setStep('stickers');
}

// ---- 2 STICKERS
const STICKERS = [
  { g: 1, name: '305 number boards', view: 'side' },
  { g: 2, name: 'Saibot Studio', view: 'side' },
  { g: 3, name: 'Rugah Rahj', view: 'side' },
  { g: 4, name: 'Speed stripes', view: 'low' },
  { g: 5, name: 'SG roof logo', view: 'top' },
  { g: 6, name: 'Windshield banner', view: 'front' },
];
function buildTray() {
  const tray = $('tray');
  STICKERS.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'sh-stk'; b.style.setProperty('--r', ((i % 2 ? 1 : -1) * (2 + i)) + 'deg');
    b.innerHTML = `<img src="${SH}stickers/${s.g}.png" alt="${s.name} sticker" draggable="false">`;
    b.addEventListener('click', () => applySticker(i, b));
    tray.appendChild(b); s.el = b;
  });
}
function stickerView(s) {
  const side = Math.sin(cam.az) >= 0 ? 1 : -1;
  if (s.view === 'side') return { az: side * Math.PI / 2 + side * -0.12, el: 0.1, dist: 5.2, tgt: new THREE.Vector3(carCenter.x, 0.55, carCenter.z) };
  if (s.view === 'low') return { az: side * Math.PI / 2 + side * 0.25, el: 0.04, dist: 5.4, tgt: new THREE.Vector3(carCenter.x, 0.4, carCenter.z) };
  if (s.view === 'top') return { az: 0.55, el: 0.62, dist: 6.2, tgt: new THREE.Vector3(carCenter.x, 0.6, carCenter.z) };
  return { az: Math.PI - 0.5, el: 0.24, dist: 5.4, tgt: new THREE.Vector3(carCenter.x, 0.75, carCenter.z - 0.6) };
}
let applied = 0;
async function applySticker(i, el) {
  if (step !== 'stickers' || busy || STICKERS[i].done) return;
  busy = true;
  const s = STICKERS[i];
  play('click', { gain: 0.4 });
  if (el) { el.classList.add('fly'); }
  camTo(stickerView(s), 1.1);
  await wait(950);
  play('sticker', { gain: 0.95 });
  if (s.g <= 5) {
    tween(0.45, k => { U.reveal.value[s.g - 1] = easeOut(k); U.flash.value[s.g - 1] = Math.sin(k * Math.PI) * 0.6; });
    burstAt(groupPts[s.g - 1]);
  } else {
    const pts = [];
    for (const o of group6) {
      o.visible = true;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) { m.userData.op = m.userData.op ?? m.opacity; m.transparent = true; m.opacity = 0; }
      const b = new THREE.Box3().setFromObject(o); pts.push(b.getCenter(new THREE.Vector3()));
    }
    tween(0.45, k => { for (const o of group6) for (const m of (Array.isArray(o.material) ? o.material : [o.material])) m.opacity = m.userData.op * easeOut(k); });
    burstAt(pts, 70);
  }
  s.done = true; applied++;
  await wait(500);
  if (el) { el.classList.remove('fly'); el.classList.add('used'); }
  busy = false;
  if (applied === STICKERS.length) {
    callout('LOOKS RIGHT', 1800);
    await wait(900);
    camTo({ az: Math.PI - 0.62, el: 0.12, dist: 6.4, tgt: new THREE.Vector3(carCenter.x, 0.6, carCenter.z) }, 2.2);
    setStep('start');
  }
}
function burstAt(points, count = 6) {
  if (!points || !points.length) return;
  for (const p of points) for (let i = 0; i < Math.max(1, Math.round(count / Math.max(1, points.length / 10))); i++) {
    const v = new THREE.Vector3((Math.random() - 0.5) * 1.6, Math.random() * 1.4, (Math.random() - 0.5) * 1.6);
    const c = new THREE.Color().copy(MANGO[(Math.random() * MANGO.length) | 0]).multiplyScalar(2.2);
    sparks.spawn(p, v, { life: 0.5 + Math.random() * 0.4, size: 0.035, grow: -0.02, color: c, alpha: 1, drag: 2.5, grav: 1.2 });
  }
}

// ---- 3 START
const ENG = { started: false, hold: 0, holding: false, crank: null, idle: null, t: 0 };
function startDown(e) {
  e.preventDefault();
  if (step !== 'start' || ENG.started) return;
  ENG.holding = true; ENG.hold = 0; $('start').classList.add('down');
  if (ENG.crank) ENG.crank.stop(0.05);
  ENG.crank = play('ignite', { gain: 0.95 });
}
function startUp() {
  if (!ENG.holding) return;
  ENG.holding = false; $('start').classList.remove('down');
  if (!ENG.started) {
    if (ENG.crank) ENG.crank.stop(0.12);
    $('hint').textContent = 'Hold it a little longer.';
  }
}
function updateStart(dt) {
  if (ENG.holding && !ENG.started) {
    ENG.hold += dt;
    cam.shake = Math.max(cam.shake, 0.25);
    const k = Math.min(1, ENG.hold / 1.1);
    $('start').querySelector('.fg').style.strokeDashoffset = String(389.6 * (1 - k));
    if (k >= 1) engineCaught();
  }
  if (ENG.started) {
    ENG.t += dt;
    // idle puffs from both tips
    if (Math.random() < dt * 9) for (const s of [-1, 1]) {
      const p = new THREE.Vector3(carCenter.x + s * 0.28, 0.3, carBox.max.z + 0.05).add(car.position);
      smoke.spawn(p, new THREE.Vector3(s * 0.05, 0.12 + Math.random() * 0.1, 0.35 + Math.random() * 0.2), { life: 1.5, size: 0.05, grow: 0.4, color: new THREE.Color(0.24, 0.23, 0.22), alpha: 0.09, drag: 0.6 });
    }
  }
}
async function engineCaught() {
  ENG.started = true; ENG.holding = false;
  $('start').classList.remove('down'); $('start').classList.add('lit');
  $('start').querySelector('span').textContent = 'RUNNING'; $('start').querySelector('small').textContent = '';
  callout('SHE RUNS', 1800);
  cam.shake = 1.2;
  ENG.idle = play('idle', { gain: 0.6, loop: true, fadeIn: 0.6 });
  for (let i = 0; i < 60; i++) for (const s of [-1, 1]) {
    const p = new THREE.Vector3(carCenter.x + s * 0.28, 0.3, carBox.max.z + 0.05);
    smoke.spawn(p, new THREE.Vector3(s * 0.2 + (Math.random() - 0.5) * 0.6, 0.2 + Math.random() * 0.4, 0.9 + Math.random() * 0.8), { life: 2.0, size: 0.08, grow: 0.7, color: new THREE.Color(0.22, 0.21, 0.2), alpha: 0.13, drag: 1.1 });
  }
  tween(0.5, k => {
    for (const m of lightMats.front) { m.emissive = m.emissive || new THREE.Color(); m.emissive.setRGB(1, 0.96, 0.88); m.emissiveIntensity = 2.2 * k; }
    for (const m of lightMats.rear) { m.emissive = m.emissive || new THREE.Color(); m.emissive.setRGB(1, 0.05, 0.02); m.emissiveIntensity = 1.4 * k; }
    for (const h of headSpots) h.intensity = 160 * k;
  });
  await wait(1300);
  openDoor();
}
async function openDoor() {
  play('door', { gain: 0.9 });
  camTo({ az: 0.18, el: 0.13, dist: 7.2, tgt: new THREE.Vector3(carCenter.x, 0.9, carCenter.z - 2.0) }, 3.2);
  tween(4.0, k => {
    const t = easeIO(k), vis = 1 - t;
    door.scale.y = Math.max(0.001, vis);
    door.position.y = DOOR.h - DOOR.h * vis / 2;
    doorTex.offset.y = -t * DOOR.h / 1.2;
    doorLeak.material.color.setRGB(4 + t * 6, 3.2 + t * 5, 2.2 + t * 4);
    skyMat.color.setScalar(t * 1.45);
    sun.intensity = 1.5 + t * 1.8;
    renderer.toneMappingExposure = 1.0 - t * 0.12;
    scene.fog.density = 0.03 - t * 0.012;
  }, () => { door.visible = false; });
  await wait(2600);
  setStep('drive');
  $('drive').style.display = 'inline-block';
}
async function driveOut() {
  if (step !== 'drive' || busy) return;
  busy = true;
  if (opts.onDriveClick) { try { opts.onDriveClick(); } catch (e) { } }    // the game unlocks its audio inside this tap (iPhone)
  play('rev', { gain: 0.9 });
  $('startbox').classList.add('hidden'); $('hud').classList.add('hidden');
  const z0 = car.position.z;
  let last = 0;
  camFree = { pos: camera.position.clone(), look: new THREE.Vector3(carCenter.x, 0.8, carCenter.z) };
  const from = camFree.pos.clone();
  tween(3.4, k => {
    const t = k * k * (1.6 - 0.6 * k);
    car.position.z = z0 - 26 * t;
    const dz = (26 * t) - last; last = 26 * t;
    for (const w of wheels) w.rotation.x -= dz / 0.32;
    camFree.look.set(carCenter.x, 0.8, carCenter.z + car.position.z);
    camFree.pos.lerpVectors(from, new THREE.Vector3(carCenter.x + 0.4, 1.4, carCenter.z + car.position.z + 6.5), Math.min(1, k * 1.6));
    if (Math.random() < 0.5) smoke.spawn(new THREE.Vector3(carCenter.x, 0.3, carBox.max.z + car.position.z), new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.3, 1.2), { life: 1.2, size: 0.1, grow: 0.8, color: new THREE.Color(0.4, 0.39, 0.38), alpha: 0.22, drag: 1.2 });
  });
  if (ENG.idle) setGain(ENG.idle, 0.9, 0.2);
  await wait(2300);
  $('fade').classList.add('on');
  await wait(1200);
  finish('drive');          // the white stays up: the game fades it out once NE 79th St is loaded
}

// ------------------------------------------------------------------ hand over to the game: free everything the shop holds
let stopped = false, rafId = 0;
function finish(result) {
  if (stopped) return;
  stopped = true;
  cancelAnimationFrame(rafId);
  removeEventListener('keydown', onKey); removeEventListener('resize', onResize);
  for (const id of ['intro', 'hud', 'tray', 'startbox', 'callout', 'credits-link']) { const el = $(id); if (el) el.classList.add('hidden'); }
  try { for (const h of Object.values(AU.loops)) if (h) h.stop(0.2); if (ENG.idle) ENG.idle.stop(0.3); } catch (e) { }
  setTimeout(() => { try { AU.ctx && AU.ctx.close(); } catch (e) { } }, 500);
  const texs = new Set();
  scene.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) { for (const k of Object.keys(m)) { const v = m[k]; if (v && v.isTexture) texs.add(v); } if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u && u.value && u.value.isTexture) texs.add(u.value); m.dispose(); }
  });
  for (const t of [U.full.value, U.ids.value]) if (t) texs.add(t);
  for (const t of texs) t.dispose();
  if (mask) for (const rt of [mask.paint, mask.disp, mask.valid, mask.cov]) rt.dispose();
  if (scene.environment) scene.environment.dispose();
  try { post.composer.dispose(); } catch (e) { }
  renderer.dispose();
  renderer.forceContextLoss();
  renderer.domElement.remove();
  delete window.__shop;
  resolveShop(result);
}

// ------------------------------------------------------------------ input: spray on the car, orbit off it, pinch / wheel to zoom
const pointers = new Map();
let orbit = null, pinch0 = null;
const cv = renderer.domElement;
cv.style.touchAction = 'none';
cv.addEventListener('pointerdown', e => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { cv.setPointerCapture(e.pointerId); } catch (_) { }
  if (pointers.size === 2) { SPR.on = false; orbit = null; const [a, b] = [...pointers.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: goal.dist }; return; }
  if (camTween || camFree) return;
  if (step === 'paint' && e.button === 0) {
    const h = pick(e.clientX, e.clientY);
    if (h) {
      SPR.on = true; SPR.x = e.clientX; SPR.y = e.clientY; SPR.hit = h; SPR.moved = true;
      if (!AU.loops.spray) AU.loops.spray = play('spray', { gain: 0, loop: true });
      play('sprayStart', { gain: 0.5 });
      return;
    }
  }
  if (step === 'paint' || step === 'stickers' || step === 'start' || step === 'drive') orbit = { x: e.clientX, y: e.clientY, az: goal.az, el: goal.el };
});
cv.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (p) { p.x = e.clientX; p.y = e.clientY; }
  if (pinch0 && pointers.size === 2) { const [a, b] = [...pointers.values()]; goal.dist = clamp(pinch0.dist * pinch0.d / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), 3.6, 9); return; }
  if (SPR.on) { SPR.x = e.clientX; SPR.y = e.clientY; SPR.moved = true; return; }
  if (orbit) {
    goal.az = orbit.az - (e.clientX - orbit.x) * 0.006;
    goal.el = clamp(orbit.el + (e.clientY - orbit.y) * 0.004, 0.02, 0.95);
    return;
  }
  if (step === 'paint' && !TOUCH && e.pointerType === 'mouse' && !camTween) { SPR.hoverT = (SPR.hoverT || 0) + 1; if (SPR.hoverT % 2 === 0) SPR.hover = pick(e.clientX, e.clientY); }
});
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch0 = null;
  if (pointers.size === 0) { if (SPR.on) { SPR.on = false; setGain(AU.loops.spray, 0, 0.05); } orbit = null; }
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('wheel', e => { e.preventDefault(); goal.dist = clamp(goal.dist * (1 + Math.sign(e.deltaY) * 0.08), 3.6, 9); }, { passive: false });
cv.addEventListener('contextmenu', e => e.preventDefault());
function onKey(e) {
  if (e.code === 'ArrowLeft') goal.az += 0.25;
  if (e.code === 'ArrowRight') goal.az -= 0.25;
}
function onResize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); post.composer.setSize(innerWidth, innerHeight);
  res.resize();
}
addEventListener('keydown', onKey);
addEventListener('resize', onResize);
$('open').addEventListener('click', openShop);
const sb = $('start');
sb.addEventListener('pointerdown', startDown);
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) sb.addEventListener(ev, startUp);
sb.addEventListener('contextmenu', e => e.preventDefault());
$('drive').addEventListener('click', driveOut);
$('credits-link').addEventListener('click', () => opts.onCredits && opts.onCredits());
$('skip').addEventListener('click', () => { play('click', { gain: 0.4 }); finish('skip'); });
$('board').addEventListener('click', () => opts.onBoard && opts.onBoard());

// ------------------------------------------------------------------ frame
let last = performance.now(), time = 0;
function frame() {
  if (stopped) return;
  rafId = requestAnimationFrame(frame);
  const now = performance.now(), rawMs = now - last, dt = Math.min(0.05, rawMs / 1000); last = now; time += dt;
  if (step === 'loading') return;
  if (LIGHT.tubes > 0.5) res.frame(rawMs);      // sharpness governor, before drawing. Only with the lights on: the dark shop behind the opening card is cheap and would teach it the wrong thing
  for (let i = tweens.length - 1; i >= 0; i--) {
    const t = tweens[i]; t.t += dt / t.dur; t.fn(Math.min(1, t.t));
    if (t.t >= 1) { tweens.splice(i, 1); if (t.done) t.done(); }
  }
  applyLights();
  updateCamera(dt);
  updatePaint(dt);
  updateStart(dt);
  updateRing();
  mist.update(dt); sparks.update(dt); smoke.update(dt);
  const scale = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  for (const p of [mist, sparks, smoke]) p.mat.uniforms.uScale.value = scale;
  moteMat.uniforms.uScale.value = scale * 0.016;
  moteMat.uniforms.uTime.value = time;
  if (ENG.started && ENG.idle && !busy) setGain(ENG.idle, 0.6 + Math.sin(time * 11) * 0.03, 0.05);
  post.fin.uniforms.uTime.value = time;
  post.composer.render(dt);
}

// ------------------------------------------------------------------ boot
(async function boot() {
  LD.msg.textContent = "Opening Dario's shop";
  LD.bar.style.width = '0%';
  if (BOOT) $('intro').classList.add('booting');   // the tee card stays up while the shop loads behind it
  else LD.el.classList.remove('hidden');
  try {
    await load();
  } catch (e) {
    console.error(e);
    finish('skip');              // the shop couldn't load: go straight to the game
    return;
  }
  buildTray();
  updateCamera(0);
  warmFrame();                 // and the pictures reach the GPU here, not on the first tap
  window.__shopT.ready = Math.round(performance.now());
  if (!BOOT) LD.el.classList.add('hidden');
  step = 'intro';
  // in order of need: the shop's sounds, then (onReady) the game starts fetching the race behind the shop
  fetchAudio().then(() => { if (opts.onReady && !stopped) { try { opts.onReady(); } catch (e) { } } });
  // ?step=paint|stickers|start jumps ahead (testing)
  const jump = params.get('step');
  if (jump) {
    $('intro').classList.add('hidden'); LIGHT.tubes = 1;
    cam.az = goal.az = 2.35;
    if (jump !== 'paint') { U.fill.value = 1; U.dust.value = 0; }
    if (jump === 'start') { STICKERS.forEach(s => { s.done = true; s.el.classList.add('used'); }); applied = STICKERS.length; U.reveal.value.fill(1); for (const o of group6) o.visible = true; }
    setStep(jump === 'start' ? 'start' : jump === 'stickers' ? 'stickers' : 'paint');
  } else {
    $('intro').classList.remove('hidden', 'booting');
    $('credits-link').classList.remove('hidden');
  }
  rafId = requestAnimationFrame(frame);
})();

// test hooks
window.__shop = {
  get step() { return step; }, setStep, U, cam, goal, camera, renderer, scene, LIGHT, STICKERS, res,
  get coverage() { return coverage; }, get mask() { return mask; }, get paintMeshes() { return paintMeshes; }, get groupPts() { return groupPts; },
  openShop, applySticker, finishPaint, engineCaught, driveOut, pick, skip: () => finish('skip'),
  paintAt(x, y, n = 6) { const h = pick(x, y); if (!h) return false; for (let i = 0; i < n; i++) mask.spray(h.point, ray.ray.direction, 1, BRUSH_R); SPR.total += 1; return true; },
};
}); }
