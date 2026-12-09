// DariosXSG: start in front of Shoe Gallery (NE 79th St), rev the SG Mango 911, launch, climb the causeway
// bridge, and the drop flips Miami into a Mango visualizer. The song after the drop is the scored run.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Car, GEO } from './car.js';
import { Ground, prepareCity, makeSky, makeWater, toThree, shrinkTexture, uploadAndDropTextures } from './world.js?v=20261208';   // versioned: the phone tier needs its lean materials (12/8)
import { Audio, SONGS } from './audio.js';
import { Viz, PALETTE } from './viz.js';
import { makePost } from './post.js?v=20261208';
import { Resolution } from './res.js?v=20261208';       // how sharp the 3D is drawn, and the governor that holds it
import { CamRig, CAM_MODES, CINEMATIC } from './camera.js';
import { Fun } from './fun.js';
import { MANGO } from './viz.js';
import { Scores, askName, renderBoard, resultLine, fmt } from './scores.js?v=20261204e';   // versioned: the email sign-up changed claim() (12/4)
import { Touch } from './touch.js';

const A = 'assets/';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const START = { x: -14, y: 1.8, yaw: -Math.PI / 2 };
const SPAWNS = [START, { x: 212, y: -8.4, yaw: -100 * Math.PI / 180 }, { x: 400, y: -23, yaw: -Math.PI / 2 }];
const BRIDGE_X = 285;
// the car: the SG Mango 911 (gradient paint + SG race livery). ?car=saibot loads the Saibot GT3 R instead.
const CAR_KEY = params.get('car') === 'saibot' ? 'saibot' : 'mango911';
const CAR_FILE = CAR_KEY === 'saibot' ? 'car.glb' : 'mango911.glb';

// ------------------------------------------------------------------ renderer + scene
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('capture') });
// quality tier: high = computer with a real graphics card (full screen sharpness up to 2x, 4x MSAA, 4K shadows),
// mid = computer on integrated graphics (1x + FXAA), low = phones and tablets (starts near 2x and climbs to the
// screen's own sharpness within a pixel budget, lean materials; js/res.js). ?q=high|mid|low forces one (?hd = high,
// ?lo = low). ?dpr=2 pins the sharpness, ?fixedres stops the governor (tests).
function gpuName() {
  try { const gl = renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)); } catch (e) { return ''; }
}
function pickQuality() {
  const q = params.get('q');
  if (q === 'high' || q === 'mid' || q === 'low') return q;
  if (params.has('hd')) return 'high';
  if (params.has('lo')) return 'low';
  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if (touchOnly || /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent)) return 'low';
  const gpu = gpuName();
  if (/SwiftShader|llvmpipe|Software|Basic Render/i.test(gpu)) return 'low';
  if (/NVIDIA|GeForce|RTX|Quadro|Radeon(\(TM\))? (RX|Pro|VII)|Intel.*Arc|Apple M\d/i.test(gpu)) return 'high';
  return 'mid';
}
const QUALITY = pickQuality();
const LOWQ = QUALITY === 'low';
window.__quality = { tier: QUALITY, gpu: gpuName(), dpr: 1 };
let res = null;                    // the sharpness governor: made in load(), once the shop has given its memory back
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const FOG_DAY = new THREE.Color('#f1c9a8'), FOG_NIGHT = new THREE.Color('#1a0630'), FOG_MANGO = new THREE.Color('#2b1405');
scene.fog = new THREE.Fog(FOG_DAY.clone(), 160, 2200);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 14000);
const post = makePost(renderer, scene, camera, { aa: QUALITY === 'high' ? 'msaa' : QUALITY === 'mid' ? 'fxaa' : 'auto' });

const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6b5a4a, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd2a0, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(QUALITY === 'high' ? 4096 : 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 400 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(-0.8, 0.42, 0.25).normalize();   // late afternoon, from the west

const sky = makeSky();
scene.add(sky);
let water = null;

// ------------------------------------------------------------------ state
const ground = new Ground();
const rig = new CamRig(camera, ground);
let car, carRig, viz, fun, city, cityMats = [];
const au = new Audio();
const keys = { up: false, down: false, left: false, right: false, hb: false, nitro: false };
const S = { mode: 'loading', camMode: 0, vizLevel: 0, vizTarget: 0, dropFired: false, dropAt: null, t: 0, shake: 0, flash: 0, fovKick: 0, muted: false, hud: true, revCool: 0, lastThr: 0, theme: params.get('theme') === 'neon' ? 'neon' : 'mango', timeScale: 1, slowT: 0, wasAir: false,
  live: false, winEnd: 0 };
const scores = new Scores();
const touch = new Touch(keys, () => { if (S.mode === 'drive' || S.mode === 'end') nextCam(1); });
const WINDOW = () => au.song.end - au.song.drop;          // the scored run = the song after the drop (46 s)
const clockNow = () => au.ctx ? au.ctx.currentTime : performance.now() / 1000;   // the music clock (pauses with it)
try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { }   // iPhones on silent still play
let envDay = null, envNight = null;

// ------------------------------------------------------------------ loading
const manager = new THREE.LoadingManager();
manager.onProgress = (url, a, b) => { $('load-bar').style.width = Math.round(a / b * 100) + '%'; };
const draco = new DRACOLoader(manager).setDecoderPath('vendor/three/addons/libs/draco/gltf/');
const gltfL = new GLTFLoader(manager).setDRACOLoader(draco);

// phones get the light city (small textures, about a third of the triangles): the full one crashed iPhone Safari.
// And the phone car: the same 911 with its paint at 2K (the 4K paint cost a phone 64 MB to decode, to show 1K of it).
const CITY_FILE = params.get('city') === 'full' ? 'city.glb' : params.get('city') === 'm' || LOWQ ? 'city_m.glb' : 'city.glb';
const CAR_LOAD = LOWQ && CAR_KEY === 'mango911' ? 'mango911_m.glb' : CAR_FILE;
const net = window.__net || null;                 // the loader in index.html (an older cached page has none)

// While the player is in Dario's shop, fetch everything the race needs in the background (index.html's loader holds
// the files and hands them to load() the moment it asks), so driving out of the shop needs no network at all.
let loadStarted = false;
function warmRace() {
  if (!net || loadStarted || (navigator.connection && navigator.connection.saveData)) return;
  net.warm([A + CITY_FILE, A + 'ground.json', A + 'ground.bin', A + 'lanes.json', A + 'audio/high.wav', A + 'audio/off.wav',
    ...SONGS.map(s => A + 'audio/' + s.file), A + 'audio/thud.mp3', A + 'env_neon.hdr']);
  net.warm([A + CAR_LOAD, A + 'audio/ignite.wav', A + 'audio/idle.wav', A + 'audio/rev.wav', A + 'audio/click.mp3', A + 'audio/whoosh.mp3'], { keep: true });
  net.images([A + 'mango_gradient.jpg']);
}

function applyRes(d) {
  renderer.setPixelRatio(d); post.composer.setPixelRatio(d);
  // phones: smooth the steps only while the picture is drawn coarser than ~1.75x; above that the screen is dense
  // enough and the logos stay sharper without it
  if (LOWQ && post.fxaa) post.fxaa.enabled = d < 1.75;
  window.__quality.dpr = d;
}

async function load({ fromShop = false } = {}) {
  loadStarted = true;
  const T = window.__loadT = { from: fromShop ? 'shop' : 'page' }, t0 = performance.now();
  const mark = k => { T[k] = Math.round(performance.now() - t0); };
  $('load-msg').textContent = fromShop ? 'Rolling onto NE 79th St...' : 'Loading NE 79th St...';
  $('load-bar').style.width = '0%';
  $('loading').classList.toggle('onwhite', fromShop);
  $('loading').classList.remove('hidden');
  const audioP = au.init(A + 'audio/'); audioP.catch(() => { });      // the sounds decode while the city loads
  const [cityG, carG] = await Promise.all([gltfL.loadAsync(A + CITY_FILE), gltfL.loadAsync(A + CAR_LOAD), ground.load(A)]);
  mark('files');
  draco.dispose();          // free the decoder workers
  const pmrem = new THREE.PMREMGenerator(renderer);
  // city
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  city = prepareCity(cityG, { maxAniso, maxTex: LOWQ ? 1024 : Infinity, lean: LOWQ });
  S.cityFile = CITY_FILE;
  scene.add(city.group);
  cityMats = city.materials;
  if (QUALITY === 'low') S.texDropped = uploadAndDropTextures(renderer, cityMats);
  console.log('city', city.tris, 'tris', city.drawCalls, 'draw calls', 'water', city.waterY, 'textures shrunk', city.shrunk, 'quality', QUALITY);
  water = makeWater(Math.min(city.waterY ?? -0.6, -0.6));
  scene.add(water);
  // car
  buildCar(carG.scene);
  {
    // the car is what the player looks at all run: its paint and logos stay sharp at a slant (the chase camera sees
    // the roof and tail edge-on), and phones keep the paint at 2K (it was shrunk to 1K)
    const cm = new Set();
    carRig.root.traverse(o => { if (o.isMesh) for (const m of (Array.isArray(o.material) ? o.material : [o.material])) cm.add(m); });
    for (const m of cm) for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap']) if (m[k]) {
      if (LOWQ) shrinkTexture(m[k], 2048);
      m[k].anisotropy = Math.min(maxAniso, LOWQ ? 8 : 16);
    }
    if (LOWQ) S.texDropped = (S.texDropped || 0) + uploadAndDropTextures(renderer, [...cm]);
  }
  mark('built');
  // environments: the golden-hour sky for the city, the neon HDR for the visualizer
  const skyScene = new THREE.Scene(); const skyCopy = makeSky(); skyScene.add(skyCopy);
  envDay = pmrem.fromScene(skyScene, 0.02).texture;
  scene.environment = envDay;
  scene.environmentIntensity = 0.8;
  new HDRLoader().load(A + 'env_neon.hdr', tex => { tex.mapping = THREE.EquirectangularReflectionMapping; envNight = pmrem.fromEquirectangular(tex).texture; tex.dispose(); });
  viz = new Viz(scene, ground);
  fun = new Fun(scene, ground);
  ground.extra = (x, y) => fun.rampHeight(x, y);
  sky.material.uniforms.tMango.value = viz.mangoTex;
  car = new Car(ground, undefined, GEO[CAR_KEY]);
  spawn(0);
  const forced = parseFloat(params.get('dpr'));
  res = window.__res = new Resolution({ tier: QUALITY, apply: applyRes, forced: forced > 0 ? Math.min(4, Math.max(0.5, forced)) : null, frozen: params.has('fixedres') });
  // Build every shader before the first frame, behind the loading card. A shader is only really built the first
  // time something is drawn with it, which froze the page for a second or more right after loading, hitched again
  // as new blocks came into view, and stuttered on the drop (13 first-time shaders on the beat). So: compile in the
  // background where the browser can, then draw one frame with the drop's visuals and the ramps switched on. Phones
  // draw everything in that frame, nothing skipped for being off screen (their lean materials make that a short
  // list). Computers keep the normal view: their full materials would add seconds of loading for far-off blocks.
  await renderer.compileAsync(scene, camera).catch(() => { });
  {
    const cull = [], vv = viz.group.visible, fv = fun.group.visible;
    // the car, the sun and the camera where the first real frame will have them (the title orbit, store behind the car)
    const p = toThree(car.ox, car.oy, car.baseZ || 0, tmpV);
    carRig.root.position.copy(p);
    sun.position.copy(p).addScaledVector(SUN_DIR, 150); sun.target.position.copy(p);
    camera.position.set(p.x + Math.cos(2.2) * 9.5, p.y + 2.4, p.z - Math.sin(2.2) * 9.5); camera.lookAt(p.x, p.y + 0.9, p.z);
    camera.fov = 50; camera.updateProjectionMatrix();
    if (LOWQ) scene.traverse(o => { if (o.frustumCulled) { o.frustumCulled = false; cull.push(o); } });
    viz.group.visible = fun.group.visible = true;
    try { post.composer.render(0); } catch (e) { }
    viz.group.visible = vv; fun.group.visible = fv;
    for (const o of cull) o.frustumCulled = true;
  }
  mark('shaders');
  if (!au.ready) $('load-msg').textContent = 'Loading the music...';
  await audioP;
  mark('ready');
  if (net) net.release();        // the preloaded files have all been handed over
  S.mode = 'title';
  $('loading').classList.add('hidden');
  $('loading').classList.remove('onwhite');
  if (fromShop) {
    // drove out of Dario's: straight into the run (name card first if needed), the white light fades off NE 79th St
    startGame();
    const f = document.getElementById('sh-fade');
    if (f) { f.classList.remove('on'); setTimeout(() => f.classList.add('hidden'), 1300); }
    return;
  }
  $('title').classList.remove('hidden');
  showWho();
  if (params.has('autostart')) { scores.skipped = true; startGame(); }
}

function buildCar(root) {
  const src = root.getObjectByName('mango911') || root.getObjectByName('saibot_car') || root;
  carRig = { root: new THREE.Group(), body: new THREE.Group(), wheels: [], lights: { rear: [], front: [] } };
  carRig.root.add(carRig.body);
  const kids = [...src.children];
  for (const k of kids) {
    if (/^wheel_(fl|fr|rl|rr)$/.test(k.name)) {
      k.rotation.order = 'YXZ';
      carRig.wheels[['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].indexOf(k.name)] = k;
      carRig.root.add(k);
    } else carRig.body.add(k);
  }
  carRig.root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (/Emissive_Light_Rear|Glass_Emissive_Rear|lights_lod0/.test(m.name)) carRig.lights.rear.push(m);
      if (/Emissive_Light_Front|Glass_Emissive_Front|vehiclelights/.test(m.name)) carRig.lights.front.push(m);
      if (m.name === 'SAIBOT_paint') m.envMapIntensity = 1.4;
      if (m.name === 'SG911_PaintBaked') { m.envMapIntensity = 1.25; m.roughness = 0.32; if ('clearcoat' in m) { m.clearcoat = 1; m.clearcoatRoughness = 0.06; } }
      if (m.name === 'SG_Glass') { m.transparent = true; m.depthWrite = false; m.opacity = Math.min(m.opacity, 0.35); }
    }
  });
  for (const m of carRig.lights.rear) {
    m.userData.e0 = m.emissiveIntensity;
    if (!m.emissive || m.emissive.getHex() === 0) { m.emissive = new THREE.Color(0.9, 0.04, 0.02); m.userData.e0 = 0.3; }
  }
  // underglow for the visualizer
  carRig.glow = new THREE.PointLight(0xff2e88, 0, 9, 1.6);
  carRig.glow.position.set(0, 0.3, 0);
  carRig.root.add(carRig.glow);
  // neon key + rim that ride with the car in the visualizer so the paint and logos still read at night
  carRig.key = new THREE.PointLight(0xffd6f0, 0, 16, 1.2); carRig.key.position.set(3.6, 3.6, -3.2);
  carRig.rim = new THREE.PointLight(0x29d8ff, 0, 16, 1.2); carRig.rim.position.set(-3.6, 2.4, 4.8);
  carRig.root.add(carRig.key, carRig.rim);
  scene.add(carRig.root);
}

function spawn(i) {
  const s = SPAWNS[i] || START;
  car.reset(s.x, s.y, 0, s.yaw);
  rig.resetRun(); S.laneOff = null;
}

// ------------------------------------------------------------------ flow
function showWho() {
  $('who').innerHTML = scores.name
    ? 'Driving as <b>' + scores.name.replace(/[&<>"]/g, '') + '</b> <button class="link" id="who-change">change</button>'
    : '';
  const b = $('who-change');
  if (b) b.onclick = async () => { await askName(scores, { title: 'Change your name', go: 'Save', skip: 'Cancel' }); showWho(); };
}

let starting = false;
async function startGame() {
  if (S.mode !== 'title' || starting) return;
  au.resume();                                   // inside the tap (iPhone audio)
  if (scores.needsName) {
    starting = true;
    await askName(scores);
    starting = false;
    au.resume();
  }
  $('title').classList.add('hidden');
  $('hud').classList.remove('hidden');
  touch.show(true);
  S.mode = 'ignite'; S.igniteT = 0;
  au.startEngine();
  newRun();
  setTimeout(() => { au.startMusic(false); S.mode = 'drive'; }, 1700);
  hint(touch.on ? 'HOLD BRAKE + GAS TO REV.  LET GO OF BRAKE TO LAUNCH.  TURN THE WHEEL TO STEER.' : 'HOLD SPACE + W TO REV.  LET GO OF SPACE TO LAUNCH.', 7000);
}

// a fresh scored run: new ticket, zeroed stats; the clock starts when the drop lands
function newRun() {
  S.live = false; S.winEnd = 0;
  scores.startRun();
}
function startWindow(at) {
  if (S.live) return;
  S.live = true; S.winEnd = at + WINDOW();
  scores.checkpoint();
}

function resetRun(spawnIdx = 0) {
  if (S.mode === 'end') { S.mode = 'drive'; $('endcard').classList.add('hidden'); $('boardcard').classList.add('hidden'); touch.show(true); }
  spawn(spawnIdx);
  fun.reset(); car.nitroTank = 0.35;
  S.vizTarget = 0; S.dropFired = false; S.dropAt = null;
  newRun();
  if (au.ready && S.mode === 'drive') au.startMusic(spawnIdx === 2);
  if (spawnIdx === 2) { S.dropFired = true; S.vizTarget = 1; if (au.src) startWindow(au.srcT0); }
}

// the song ran out: lock the score, show the end card, save it
async function endRun() {
  S.live = false; S.mode = 'end';
  for (const k in keys) keys[k] = false;
  touch.show(false);
  const score = fun.score, st = fun.stats;
  const stats = { mangoes: st.mangoes, boosts: st.boosts, air: +st.air.toFixed(1), spins: st.spins, clean: st.clean, onbeat: st.onbeat, combo: st.combo, nitro: 0 };
  $('end-score').textContent = fmt(score);
  $('end-stats').innerHTML = [['Mangoes', st.mangoes], ['Boosts', st.boosts], ['Air', st.air.toFixed(1) + 's'], ['Spins', st.spins], ['On beat', st.onbeat], ['Best combo', 'x' + st.combo]]
    .map(([k, v]) => '<div><b>' + v + '</b><span>' + k + '</span></div>').join('');
  $('end-line').textContent = 'Saving...';
  $('end-claim').classList.add('hidden');
  setTimeout(() => { if (S.mode === 'end') $('endcard').classList.remove('hidden'); }, 900);
  const res = await scores.finish(score, stats);
  showResult(res);
}
function showResult(res) {
  $('end-line').innerHTML = resultLine(res, scores);
  $('end-claim').classList.toggle('hidden', !(res && res.ok && !res.named));
}
$('end-line').addEventListener('click', async e => {
  if (e.target.dataset.act === 'retry') { $('end-line').textContent = 'Saving...'; showResult(await scores.retry()); }
});
$('end-claim-btn').onclick = async () => {
  const ok = await askName(scores, { title: 'Put me on the board', go: 'Save', skip: 'Not now' });
  if (!ok) { scores.skipped = true; return; }
  $('end-line').textContent = 'Saving...';
  showResult(await scores.claim());
  showWho();
};
$('end-again').onclick = () => resetRun(0);
$('end-bridge').onclick = () => resetRun(2);
async function openBoard() {
  $('boardcard').classList.remove('hidden');
  $('b-list').innerHTML = '<div class="b-empty">Loading...</div>'; $('b-sub').textContent = '';
  const b = await scores.board(10);
  renderBoard($('b-list'), b);
  if (b && b.ok) $('b-sub').textContent = fmt(b.players) + (b.players === 1 ? ' driver' : ' drivers') + ' on the board';
}
$('end-board').onclick = openBoard;
$('title-board').onclick = openBoard;
$('b-close').onclick = () => $('boardcard').classList.add('hidden');
$('credits-link').onclick = () => $('creditscard').classList.remove('hidden');
$('cr-close').onclick = () => $('creditscard').classList.add('hidden');
addEventListener('pointerdown', () => au.resume());     // wake the music clock after a phone call or a tab switch

// ------------------------------------------------------------------ scoring callouts
function callout(ev) {
  const el = document.createElement('div');
  el.className = 'callout' + (ev.big ? ' big' : '');
  el.textContent = ev.text;
  $('callouts').prepend(el);
  setTimeout(() => el.classList.add('out'), 1300);
  setTimeout(() => el.remove(), 1900);
  while ($('callouts').children.length > 4) $('callouts').lastChild.remove();
}
function scoreLanding(l, c) {
  const beat = au.ready && au.src ? au.beatInfo() : null;
  au.sfx('thud', Math.min(1, 0.25 + l.impact / 10), 0.75);
  S.shake = Math.max(S.shake, Math.min(1.2, l.impact / 8));
  if (l.airT < 0.45 || !S.live) return;
  c.nitroTank = Math.min(1, (c.nitroTank || 0) + 0.08 * l.airT);      // air time refills nitro
  const st = fun.stats;
  st.air += l.airT;
  fun.addScore(Math.round(220 * l.airT), 'AIR ' + l.airT.toFixed(1) + 's', beat);
  const turns = Math.abs(l.airYaw) / (Math.PI * 2);
  if (turns >= 0.85) { st.spins += Math.round(turns); fun.addScore(600 * Math.round(turns), Math.round(turns) * 360 + ' SPIN', beat); }
  if (Math.abs(l.beta) < 0.25) { st.clean++; fun.addScore(100, 'CLEAN LANDING', null); }
}

// during a run the clock never stops: a car that lands backwards or wedges on the edge goes back on the road
function unstick(dt) {
  if (!S.live || car.air) { S.stuckT = 0; return; }
  const east = car.fwd()[0];
  const stuck = car.speed() < 3 || (east < -0.3 && car.speed() < 14);
  S.stuckT = stuck ? (S.stuckT || 0) + dt : 0;
  if (S.stuckT < 2.0 || car.ox < 200) return;
  S.stuckT = 0;
  const r = ground.roadAt(car.ox + 6);
  const off = THREE.MathUtils.clamp(car.oy - r.y, -(r.hw - 3.5), r.hw - 3.5);
  const g = ground.ground(car.ox + 6, r.y + off);
  car.reset(car.ox + 6, r.y + off, g ? g.z : r.z, -Math.PI / 2);
  car.u = 22;
  fun.combo = 1;
  callout({ text: 'BACK ON TRACK', big: false });
}

let hintTimer = null;
function hint(text, ms = 3500) {
  const el = $('hint');
  el.textContent = text; el.classList.add('show');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ------------------------------------------------------------------ input
const KEYMAP = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hb', ShiftLeft: 'nitro', ShiftRight: 'nitro' };
function nextCam(dir) {
  const i = (CAM_MODES.indexOf(rig.mode) + (dir < 0 ? CAM_MODES.length - 1 : 1)) % CAM_MODES.length;
  rig.setMode(CAM_MODES[i]); hint(CAM_MODES[i] + (CINEMATIC.has(CAM_MODES[i]) ? '   (lane assist on)' : ''), 1500);
}
addEventListener('keydown', e => {
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;      // typing a name
  if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.repeat) return;
  if (e.code === 'Enter' && S.mode === 'title') startGame();
  if (S.mode !== 'drive' && S.mode !== 'end') return;
  if (e.code === 'KeyR') resetRun(0);
  if (e.code === 'Digit1') resetRun(0);
  if (e.code === 'Digit2') resetRun(1);
  if (e.code === 'Digit3') resetRun(2);
  if (S.mode !== 'drive') return;
  if (e.code === 'KeyC') nextCam(e.shiftKey ? -1 : 1);
  if (e.code === 'KeyV') { rig.setMode(rig.mode === 'CINEMA' ? 'CHASE' : 'CINEMA'); hint(rig.mode, 1300); }
  if (e.code === 'KeyG') { S.theme = S.theme === 'mango' ? 'neon' : 'mango'; hint(S.theme === 'mango' ? 'MANGO THEME' : 'NEON THEME', 1300); }
  if (e.code === 'KeyM') { au.musicOn = !au.musicOn; hint(au.musicOn ? 'MUSIC ON' : 'MUSIC OFF', 1200); }
  if (e.code === 'KeyN') { S.muted = !S.muted; hint(S.muted ? 'ENGINE MUTED' : 'ENGINE ON', 1200); }
  if (e.code === 'KeyH') { S.hud = !S.hud; $('hud').classList.toggle('hidden', !S.hud); }
  if (e.code === 'KeyT' && SONGS.length > 1 && !S.live) {
    au.songIdx = (au.songIdx + 1) % SONGS.length;
    au.startMusic(S.dropFired);
    hint(au.song.title + '  ' + au.song.sub.toUpperCase(), 1800);
  }
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = false; if (!(e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName))) e.preventDefault(); } });
$('start-btn').addEventListener('click', startGame);
// mouse: drag to orbit the car (any camera), wheel to zoom
const cv = renderer.domElement;
cv.addEventListener('pointerdown', e => { if (S.mode !== 'drive') return; cv.setPointerCapture(e.pointerId); rig.dragStart(); });
cv.addEventListener('pointermove', e => { if (rig.free.active) rig.drag(e.movementX, e.movementY); });
const endDrag = () => { if (rig.free.active) rig.dragEnd(); };
cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
cv.addEventListener('wheel', e => { if (S.mode === 'drive') { rig.wheel(e.deltaY); e.preventDefault(); } }, { passive: false });

// lane assist for the cinematic cameras: hold the lane on 79th St and the causeway until you steer
function pathY(x) {
  if (x < 150) return 1.8;
  if (x < 200) return 1.8 + (ground.roadAt(200).y - 1.8) * (x - 150) / 50;
  return ground.roadAt(x).y;
}
function laneAssist() {
  const on = S.mode === 'drive' && CINEMATIC.has(rig.mode) && !keys.left && !keys.right && !(Math.abs(keys.steerAxis || 0) > 0.05) && car.speed() > 3;
  const f = car.fwd();
  if (!on || f[0] < 0.5 || Math.abs(car.oy - pathY(car.ox)) > 16) { S.laneOff = null; S.assist = false; return undefined; }
  if (S.laneOff == null) S.laneOff = THREE.MathUtils.clamp(car.oy - pathY(car.ox), -10, 10);
  const lookX = car.ox + 14 + car.u * 0.55;
  // on the causeway keep to the eastbound carriageway (the road centre runs into the lift-span gap)
  let ty = pathY(lookX) + S.laneOff;
  if (lookX > 170) {
    const lo = ground.laneY('EB 3', Math.max(200, lookX)) - 0.6, hi = ground.laneY('EB 1', Math.max(200, lookX)) + 0.6;
    ty = THREE.MathUtils.lerp(ty, THREE.MathUtils.clamp(ty, lo, hi), THREE.MathUtils.clamp((lookX - 170) / 30, 0, 1));
  }
  const want = Math.atan2(-(lookX - car.ox), ty - car.oy);
  let err = want - car.yaw;
  while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
  S.assist = true;
  return THREE.MathUtils.clamp(err * 2.6, -1, 1);
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); post.composer.setSize(innerWidth, innerHeight);
  if (res) res.resize();
});

// ------------------------------------------------------------------ per frame
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpC = new THREE.Color();
const DARK = new THREE.Color('#06010c');
let last = performance.now(), hudT = 0, physAcc = 0;

function frame() {
  requestAnimationFrame(frame);
  const now = performance.now(), rawMs = now - last;
  let dt = Math.min(0.1, rawMs / 1000); last = now;
  S.t += dt;
  if (S.mode === 'loading') return;
  if (res) res.frame(rawMs);          // sharpness governor: before drawing, so a change never shows an empty frame

  // physics at 120 Hz
  const P = S.prof || (S.prof = {});
  const tick = (name, t0) => { P[name] = (P[name] || 0) * 0.8 + (performance.now() - t0) * 0.2; return performance.now(); };
  let tp = performance.now();
  touch.update(car.speed(), dt);
  const k = S.mode === 'drive' ? { ...keys } : { up: false, down: false, left: false, right: false, hb: S.mode !== 'end' };
  k.nitro = S.mode === 'drive' && keys.nitro;
  fun.live = S.live;
  if (S.live && clockNow() >= S.winEnd) endRun();
  // slow motion on big air (the music keeps running)
  if (car.air && !S.wasAir && (car.launchV || 0) > 6.5) S.slowT = 0.75;
  S.wasAir = car.air;
  S.slowT = Math.max(0, S.slowT - dt);
  S.timeScale += ((S.slowT > 0 ? 0.42 : 1) - S.timeScale) * Math.min(1, dt * 8);
  physAcc += dt * S.timeScale;
  while (physAcc > 1 / 120) {
    k.steer = laneAssist();
    if (k.steer === undefined && k.steerAxis !== undefined) k.steer = k.steerAxis;    // the phone steering wheel
    car.step(1 / 120, k); physAcc -= 1 / 120;
  }
  if (car.landed) { scoreLanding(car.landed, car); car.landed = null; }
  unstick(dt);
  tp = tick('physics', tp);

  // launch revs: blips when the throttle snaps on at a standstill
  S.revCool -= dt;
  if (S.mode === 'drive' && car.launch && keys.up && S.lastThr < 0.5 && S.revCool <= 0) { au.rev(0.7); S.revCool = 0.35; }
  S.lastThr = keys.up ? 1 : 0;
  if (!S.launchHintGone && car.speed() > 8) { S.launchHintGone = true; $('hint').classList.remove('show'); }

  // the bridge: schedule the drop on the next bar, flip the world when it lands
  const a = au.ready ? au.analyse() : { bass: 0, mid: 0, high: 0, kick: false, bins: new Uint8Array(1024) };
  const beat = au.ready && au.src ? au.beatInfo() : { t: 0, beat: 0, frac: 0, bar: 0, beatLen: 0.5 };
  if (S.mode === 'drive' && !S.dropFired && car.ox > BRIDGE_X) {
    S.dropFired = true;
    S.dropAt = au.scheduleDrop();
    hint('', 10);
  }
  if (S.dropAt && au.ctx.currentTime >= S.dropAt) {
    startWindow(S.dropAt);
    S.dropAt = null; S.vizTarget = 1; S.flash = 1; S.shake = 1.2; S.fovKick = 1; S.dropHit = true;
  }
  S.vizLevel += (S.vizTarget - S.vizLevel) * Math.min(1, dt * (S.vizTarget > S.vizLevel ? 2.2 : 3));
  const L = S.vizLevel;

  // music mix: muffled at the store, opening up on the way to the bridge, full on the drop
  if (au.ready && au.src) {
    const prog = THREE.MathUtils.clamp((car.ox + 14) / (BRIDGE_X + 14), 0, 1);
    const moving = THREE.MathUtils.clamp(car.speed() / 15, 0, 1);
    const cutoff = L > 0.05 || S.dropFired && !S.dropAt ? 20000 : 520 + Math.pow(prog, 1.6) * 5200 + moving * 400;
    const lvl = L > 0.05 ? 0.95 : 0.5 + prog * 0.35;
    au.setMusicMix(lvl, cutoff);
    au.updateEngine(car.rpm, car.thr, car.shiftT > 0.1, S.muted);
    au.engineGain.gain.setTargetAtTime(0.75 - 0.4 * L, au.ctx.currentTime, 0.2);
  }
  if (a.kick && L > 0.5) { S.shake = Math.max(S.shake, 0.35 + a.bass * 0.4); S.fovKick = Math.max(S.fovKick, 0.4); }

  // world theme (MG = how Mango it is: 1 = Mango gradient, 0 = neon Miami)
  const MG = viz.mango;
  sky.material.uniforms.uMango.value = MG;
  sky.material.uniforms.uViz.value = L;
  sky.material.uniforms.uTime.value = S.t;
  sky.material.uniforms.uBass.value = a.bass;
  if (water) {
    water.material.uniforms.uViz.value = L;
    water.material.uniforms.uMango.value = MG;
    water.material.uniforms.uTime.value = S.t;
    water.material.uniforms.uBass.value = a.bass;
    water.material.uniforms.uCam.value.copy(camera.position);
  }
  scene.fog.color.copy(FOG_DAY).lerp(tmpC.copy(FOG_NIGHT).lerp(FOG_MANGO, MG), L);
  scene.fog.near = 260 - 160 * L; scene.fog.far = 2600 + 1400 * L;
  hemi.intensity = 0.55 * (1 - L) + 0.25 * L;
  hemi.color.set(0xbfd8ff).lerp(tmpC.set(0x7a3cff).lerp(new THREE.Color(0xffa040), MG), L);
  sun.intensity = 2.5 * (1 - L) + 0.6 * L;
  sun.color.set(0xffc890).lerp(tmpC.set(0xff2e88).lerp(new THREE.Color(0xff9a1a), MG), L);
  if (envNight) scene.environment = L > 0.5 ? envNight : envDay;
  scene.environmentIntensity = 0.5 - 0.2 * L;
  renderer.toneMappingExposure = 0.82 + 0.08 * L;
  if (L > 0.001 || S.cityLit) {
    S.cityLit = L > 0.001;
    const pal = PALETTE;
    cityMats.forEach((m, i) => {
      if (!m.color) return;
      m.color.copy(m.userData.baseColor).lerp(DARK, L * 0.92);
      if (m.userData.noGlow === undefined) m.userData.noGlow = /asphalt|road|deck|concrete|pave|curb|paint|walk|ground|gravel|soil|lane|median|bridge|barrier|marking|pour|joint|grass|water|sidewalk/i.test(m.name || '');
      if (m.emissive && !m.userData.noGlow) {
        const c = pal[(i + Math.floor(beat.bar / 2)) % pal.length], cm = MANGO[(i + Math.floor(beat.bar / 2)) % MANGO.length];
        m.emissive.copy(m.userData.baseEmissive).lerp(tmpC.copy(c).lerp(cm, MG), L);
        m.emissiveIntensity = THREE.MathUtils.lerp(m.userData.baseEmissiveIntensity, 0.015 + a.bass * 0.12 + (beat.frac < 0.1 ? 0.06 : 0), L);
      }
    });
  }
  tp = tick('world', tp);
  viz.level = L;
  viz.mangoTarget = S.theme === 'mango' ? 1 : 0;
  viz.update(dt * S.timeScale, S.t, car, a, beat);
  const fo = fun.update(dt * S.timeScale, S.t, car, beat, L, (n, g, r) => au.sfx(n, g, r), camera.quaternion);
  if (fo.boost) { S.fovKick = 1; S.shake = Math.max(S.shake, 0.5); }
  while (fun.events.length) callout(fun.events.shift());
  tp = tick('viz', tp);

  // car pose
  const p = toThree(car.ox, car.oy, car.baseZ, tmpV);
  carRig.root.position.copy(p);
  carRig.root.rotation.set(car.pitchG, car.yaw, -car.rollG, 'YXZ');
  carRig.body.rotation.set(-car.bodyP * 0.6, 0, -car.bodyR, 'YXZ');
  carRig.body.position.y = car.heave + (car.launch ? Math.sin(S.t * 60) * 0.004 : 0);
  const [sl, sr] = car.ackermann();
  carRig.wheels.forEach((w, i) => { if (!w) return; w.rotation.x = car.spin[i]; w.rotation.y = i === 0 ? sl : i === 1 ? sr : 0; });
  for (const m of carRig.lights.rear) m.emissiveIntensity = Math.min(m.userData.e0 || 1, 1.5) * (0.45 + 1.4 * car.brakeLight) * (1 - 0.75 * L);
  for (const m of carRig.lights.front) {
    if (m.userData.f0 === undefined) { m.userData.f0 = m.emissiveIntensity; m.userData.r0 = m.roughness; }
    m.emissiveIntensity = m.userData.f0 * (1 - 0.7 * L);
    m.roughness = THREE.MathUtils.lerp(m.userData.r0 ?? 0.5, 0.6, L);      // no pin-point glints off the lenses at night
  }
  carRig.glow.intensity = 2.5 * L * (0.4 + a.bass);
  carRig.glow.color.copy(PALETTE[(beat.beat >> 1) % PALETTE.length]).lerp(MANGO[(beat.beat >> 1) % MANGO.length], MG);
  carRig.key.color.set(0xffd6f0).lerp(tmpC.set(0xfff0c8), MG);
  carRig.rim.color.set(0x29d8ff).lerp(tmpC.set(0x97e52b), MG);
  if (car.boosting) carRig.glow.intensity += 6;
  carRig.key.intensity = 14 * L * (0.85 + a.bass * 0.4);
  carRig.rim.intensity = 10 * L * (0.7 + a.high * 0.8);

  // sun + shadow follow the car
  sun.position.copy(p).addScaledVector(SUN_DIR, 150);
  sun.target.position.copy(p);

  updateCamera(dt, p, a, L, beat);
  hudT -= dt;
  if (hudT <= 0) { hudT = 1 / 15; updateHud(beat); }

  // post
  S.flash = Math.max(0, S.flash - dt * 1.6);
  S.boostK = (S.boostK || 0) + ((car.boosting ? 1 : 0) - (S.boostK || 0)) * Math.min(1, dt * 6);
  post.bloom.strength = 0.18 * (1 - L) + L * (0.45 + a.bass * 0.45) + S.boostK * 0.25;
  post.bloom.threshold = 0.95 * (1 - L) + 0.78 * L;
  post.bloom.radius = 1.0 + 0.5 * L;
  post.fin.uniforms.uViz.value = L;
  post.fin.uniforms.uTime.value = S.t;
  post.fin.uniforms.uFlash.value = S.flash * S.flash;
  post.fin.uniforms.uSplit.value = L * (0.06 + a.bass * 0.2) + S.shake * 0.25 + S.boostK * 0.35;
  tp = tick('misc', tp);
  post.composer.render(dt);
  if (S.profGL) renderer.getContext().finish();
  tp = tick('render', tp);
}

function updateCamera(dt, p, a, L, beat) {
  const spd = car.speed();
  if (S.camOverride) {   // fixed still for look-dev captures (_source/compare_shots.py)
    const o = S.camOverride;
    camera.position.set(...o.pos); camera.lookAt(...o.look);
    camera.fov = o.fov || 50; camera.updateProjectionMatrix();
    return;
  }
  if (S.mode === 'title' || S.mode === 'ignite') {
    // slow orbit with the store behind the car
    const ang = 2.2 + Math.sin(S.t * 0.12) * 0.55;
    const R = 9.5;
    camera.position.set(p.x + Math.cos(ang) * R, p.y + 2.4, p.z - Math.sin(ang) * R);
    camera.lookAt(p.x, p.y + 0.9, p.z);
    camera.fov = 50; camera.updateProjectionMatrix();
    return;
  }
  carRig.root.updateMatrixWorld(true);     // rigid car-mounted cameras need this frame's pose
  const r = rig.update(dt, { car, carRoot: carRig.root, body: carRig.body, p, L, beat, a, dropHit: !!S.dropHit, pathY });
  S.dropHit = false;
  // shake + fov kick (lighter on the cinematic cameras)
  S.shake = Math.max(0, S.shake - dt * 3);
  const cineK = r.cinematic ? 0.45 : 1;
  const sh = (S.shake * 0.12 + car.hit * 0.15 + (car.launch ? 0.012 : 0) + Math.min(0.02, spd * 0.0002)) * cineK;
  camera.position.x += (Math.random() - 0.5) * sh; camera.position.y += (Math.random() - 0.5) * sh;
  S.fovKick = Math.max(0, S.fovKick - dt * 2.5);
  camera.fov = r.fov + S.fovKick * 8 * cineK + (S.boostK || 0) * 9;
  if (camera.aspect < 1) camera.fov = Math.min(88, camera.fov * (1 + 0.45 * (1 - camera.aspect)));   // phones held upright see more road
  camera.updateProjectionMatrix();
}

function updateHud(beat) {
  const mph = Math.abs(car.u) * 2.23694;
  $('spd').textContent = Math.round(mph);
  $('gear').textContent = car.gear === 'R' ? 'R' : (car.speed() < 0.5 && !keys.up ? 'N' : car.gearN);
  const r = Math.min(1, car.rpm / 9000);
  $('rpm-fill').style.width = (r * 100).toFixed(1) + '%';
  $('rpm-fill').classList.toggle('red', car.rpm > 8300);
  $('rpm-num').textContent = Math.round(car.rpm / 100) * 100;
  const toBridge = Math.max(0, BRIDGE_X - car.ox);
  $('goal').textContent = S.dropFired ? '' : (toBridge > 5 ? 'CAUSEWAY ' + Math.round(toBridge) + ' M EAST' : 'HIT THE BRIDGE');
  $('track').textContent = au.song.title + (SONGS.length > 1 ? '  /  ' + au.song.sub.toUpperCase() : '');
  $('launch').classList.toggle('on', car.launch);
  const showGame = S.vizLevel > 0.3 || S.mode === 'end';
  $('game').classList.toggle('hidden', !showGame);
  if (showGame) {
    const left = S.live ? Math.max(0, S.winEnd - clockNow()) : 0;
    $('clock').textContent = S.live ? '0:' + String(Math.ceil(left)).padStart(2, '0') : S.mode === 'end' ? 'FINAL' : '';
    $('clock').classList.toggle('low', S.live && left < 10);
    $('score').textContent = fun.score.toLocaleString();
    $('combo').textContent = fun.combo > 1 ? 'x' + fun.combo : '';
    $('nitro-fill').style.width = Math.round((car.nitroTank || 0) * 100) + '%';
    $('nitro').classList.toggle('on', !!car.boosting);
  }
  $('cam').textContent = rig.shotName + (S.assist ? '   ·   LANE ASSIST' : '');
}

// The game opens in Dario's shop (js/shop.js): paint it, sticker it, start it, drive out the door. The shop frees its
// renderer before the city loads (phones can't hold both). ?shop=0 skips it; test captures (?capture) skip it unless ?shop=1.
const SHOP = !(params.get('shop') === '0' || params.has('autostart') || (params.has('capture') && !params.has('shop')));
async function boot() {
  let res = 'skip';
  if (!SHOP && $('sh-intro')) $('sh-intro').classList.add('hidden');   // the tee card is up from the first paint: no shop, no card
  if (SHOP) {
    renderer.domElement.style.visibility = 'hidden';
    $('loading').classList.add('hidden');
    try {
      const { runShop } = await import('./shop.js?v=20261205');   // versioned: never pair with a cached older shop.js (12/5: the tee card)
      res = await runShop({
        quality: QUALITY,
        loading: { el: $('loading'), bar: $('load-bar'), msg: $('load-msg') },
        onCredits: () => $('creditscard').classList.remove('hidden'),
        onBoard: openBoard,
        onDriveClick: () => au.unlock(),
        onReady: warmRace,          // the shop is up: fetch the race behind it
      });
    } catch (e) { console.error('shop failed, straight to the game', e); res = 'skip'; }
    renderer.domElement.style.visibility = '';
  }
  await load({ fromShop: res === 'drive' });
}
boot().catch(e => {
  // every file was already tried 4 times (index.html): offer one tap that reloads straight into the race
  console.error(e);
  const L = $('loading');
  L.classList.remove('hidden');
  $('load-msg').textContent = 'Connection dropped. Tap to try again';
  L.style.cursor = 'pointer'; L.style.pointerEvents = 'auto';
  L.addEventListener('click', () => { const u = new URL(location.href); u.searchParams.set('shop', '0'); location.replace(u); }, { once: true });
});
requestAnimationFrame(frame);
window.__game = { THREE, S, post, rig, get fun() { return fun; }, get car() { return car; }, au, ground, keys, scene, camera, renderer, get city() { return city; }, get viz() { return viz; }, resetRun, startGame, scores, touch, endRun, openBoard };
