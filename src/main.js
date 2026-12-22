import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { parseOsm, buildIndexes, resolveSpots, nearestRoadPoint, insideBuilding, roadAt, makeProjector, AREA } from './geo.js';
import { buildWorld, buildHandlebars } from './world.js';
import { loadOsm, clearCache } from './data.js';

const $ = (id) => document.getElementById(id);
const ui = {
  loading: $('loading'), loadingText: $('loading-text'), intro: $('intro'), spots: $('spots'),
  hud: $('hud'), street: $('street'), streetBn: $('street-bn'), near: $('near'), speed: $('speed'),
  flyUp: $('fly-up'), touch: $('touch'), mini: $('minimap'), error: $('error'), errorText: $('error-text'),
  retry: $('retry'), hint: $('hint'), credit: $('credit'),
};

// ---------- renderer and scene ----------
const canvas = $('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
} catch {
  showError('This browser can’t draw 3D graphics. Turn on graphics acceleration in its settings, or open the page in Chrome.', false);
  throw new Error('no webgl');
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const SKY = new THREE.Color(0xcfd4d6); // Dhaka's hazy winter sky
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 900, 4200);
scene.add(new THREE.HemisphereLight(0xeef2f4, 0xb8a78e, 1.7));
const sun = new THREE.DirectionalLight(0xfff1dc, 1.9);
sun.position.set(-400, 700, 300);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 9000);
camera.rotation.order = 'YXZ';
scene.add(camera);
const bars = buildHandlebars();
bars.visible = false;
camera.add(bars);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = 1.32;
controls.minDistance = 80;
controls.maxDistance = 3200;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.35;

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- state ----------
let features = null, idx = null, world = null, spots = [];
const proj = makeProjector(AREA);
const bounds = proj.bounds();
const bike = { x: 0, z: 0, yaw: 0, speed: 0, lean: 0, bob: 0 };
let mode = 'loading'; // loading | fly | landing | ride | lifting
let tween = null;
const keys = new Set();
const touchKeys = new Set();

// Wide view over the whole area, looking north from above the Buriganga.
function setFlyView() {
  camera.position.set(-300, 1150, 1700);
  controls.target.set(0, 0, -80);
  controls.update();
}
setFlyView();

// ---------- loading ----------
async function start() {
  mode = 'loading';
  ui.error.hidden = true;
  ui.loading.hidden = false;
  try {
    const { json, source } = await loadOsm((t) => { ui.loadingText.textContent = t; });
    ui.loadingText.textContent = 'Building the streets and houses…';
    await new Promise((r) => setTimeout(r, 30));
    features = parseOsm(json);
    if (features.buildings.length < 50 || features.roads.length < 20) {
      await clearCache();
      throw new Error('The map came back nearly empty. Please try again in a minute.');
    }
    idx = buildIndexes(features);
    world = buildWorld(features);
    scene.add(world.group);
    spots = resolveSpots(features);
    drawMinimapBase();
    makeSpotButtons();
    ui.credit.textContent = `Map data © OpenStreetMap contributors · ${features.buildings.length.toLocaleString()} buildings, ${features.roads.length.toLocaleString()} streets (from ${source})`;
    ui.loading.hidden = true;
    ui.intro.hidden = false;
    mode = 'fly';
  } catch (e) {
    console.error(e);
    showError(e.message || String(e), true);
  }
}

function showError(text, canRetry) {
  ui.loading.hidden = true;
  ui.error.hidden = false;
  ui.errorText.textContent = text;
  ui.retry.hidden = !canRetry;
}
ui.retry.addEventListener('click', start);

function makeSpotButtons() {
  ui.spots.innerHTML = '';
  for (const s of spots) {
    const b = document.createElement('button');
    b.textContent = s.label;
    b.addEventListener('click', () => landAt(s.x, s.z));
    ui.spots.appendChild(b);
  }
}

// ---------- landing on a bike ----------
function landAt(x, z) {
  if (!features || (mode !== 'fly')) return;
  const p = nearestRoadPoint(features, x, z, (r) => !['steps', 'corridor'].includes(r.kind));
  if (!p) return;
  bike.x = p.x; bike.z = p.z; bike.speed = 0; bike.lean = 0;
  bike.yaw = Math.atan2(p.dx, -p.dz);
  // If we'd be looking at a wall, turn round.
  const fx = bike.x + Math.sin(bike.yaw) * 4, fz = bike.z - Math.cos(bike.yaw) * 4;
  if (insideBuilding(idx, fx, fz)) bike.yaw += Math.PI;
  controls.enabled = false;
  controls.autoRotate = false;
  ui.intro.hidden = true;
  const endPos = new THREE.Vector3(bike.x, 1.55, bike.z);
  const endQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.05, -bike.yaw, 0, 'YXZ'));
  tween = makeTween(camera.position.clone(), camera.quaternion.clone(), endPos, endQ, 3.2, () => {
    mode = 'ride';
    bars.visible = true;
    ui.hud.hidden = false;
    ui.mini.hidden = false;
    ui.flyUp.hidden = false;
    ui.touch.hidden = !isTouch();
    ui.hint.hidden = isTouch();
    setTimeout(() => { ui.hint.hidden = true; }, 7000);
    scene.fog.near = 120; scene.fog.far = 1100;
  });
  mode = 'landing';
}

function flyUp() {
  if (mode !== 'ride') return;
  bars.visible = false;
  ui.hud.hidden = true;
  ui.mini.hidden = true;
  ui.flyUp.hidden = true;
  ui.hint.hidden = true;
  ui.touch.hidden = true;
  const back = 520;
  const endPos = new THREE.Vector3(bike.x - Math.sin(bike.yaw) * back, 480, bike.z + Math.cos(bike.yaw) * back);
  const look = new THREE.Matrix4().lookAt(endPos, new THREE.Vector3(bike.x, 0, bike.z), new THREE.Vector3(0, 1, 0));
  const endQ = new THREE.Quaternion().setFromRotationMatrix(look);
  scene.fog.near = 900; scene.fog.far = 4200;
  tween = makeTween(camera.position.clone(), camera.quaternion.clone(), endPos, endQ, 2.6, () => {
    controls.target.set(bike.x, 0, bike.z);
    controls.enabled = true;
    controls.update();
    ui.intro.hidden = false;
    mode = 'fly';
  });
  mode = 'lifting';
}
ui.flyUp.addEventListener('click', flyUp);

function makeTween(p0, q0, p1, q1, dur, done) {
  const mid = p0.clone().lerp(p1, 0.5);
  mid.y = Math.max(p0.y, p1.y) * 0.6 + 40; // a gentle arc
  return { t: 0, dur, p0, p1, mid, q0, q1, done };
}

function stepTween(dt) {
  tween.t = Math.min(1, tween.t + dt / tween.dur);
  const k = tween.t < 0.5 ? 4 * tween.t ** 3 : 1 - (-2 * tween.t + 2) ** 3 / 2;
  const a = tween.p0.clone().lerp(tween.mid, k), b = tween.mid.clone().lerp(tween.p1, k);
  camera.position.copy(a.lerp(b, k));
  camera.quaternion.slerpQuaternions(tween.q0, tween.q1, k);
  if (tween.t >= 1) { const d = tween.done; tween = null; d(); }
}

// Tap (not drag) on the city to land there.
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || mode !== 'fly') return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 400;
  downAt = null;
  if (moved > 8 || !quick) return;
  const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  const hit = new THREE.Vector3();
  if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) landAt(hit.x, hit.z);
});

// ---------- riding ----------
const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ShiftLeft: 'fast', ShiftRight: 'fast' };
addEventListener('keydown', (e) => {
  if (KEYMAP[e.code]) { keys.add(KEYMAP[e.code]); e.preventDefault(); }
  if (e.code === 'KeyF') flyUp();
  if (e.code === 'KeyB') ringBell();
});
addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys.delete(KEYMAP[e.code]); });
addEventListener('blur', () => { keys.clear(); touchKeys.clear(); });

for (const btn of ui.touch.querySelectorAll('[data-key]')) {
  const k = btn.dataset.key;
  const on = (e) => { e.preventDefault(); touchKeys.add(k); btn.classList.add('on'); if (k === 'bell') ringBell(); };
  const off = (e) => { e.preventDefault(); touchKeys.delete(k); btn.classList.remove('on'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
}
const held = (k) => keys.has(k) || touchKeys.has(k);
function isTouch() { return matchMedia('(pointer: coarse)').matches; }

let audio = null;
function ringBell() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const now = audio.currentTime;
    for (const [f, d] of [[2200, 0], [2200, 0.16]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = 'triangle';
      g.gain.setValueAtTime(0.0001, now + d);
      g.gain.exponentialRampToValueAtTime(0.25, now + d + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(now + d); o.stop(now + d + 0.55);
    }
  } catch { /* no sound */ }
}

function blocked(x, z) {
  if (x < bounds.minX - 150 || x > bounds.maxX + 150 || z < bounds.minZ - 150 || z > bounds.maxZ + 150) return true;
  return !!insideBuilding(idx, x, z);
}

function ride(dt) {
  const fast = held('fast');
  const max = fast ? 11 : 6.5;
  if (held('up')) bike.speed += (fast ? 4 : 2.6) * dt;
  else if (held('down')) bike.speed -= (bike.speed > 0.2 ? 7 : 1.2) * dt;
  else bike.speed -= Math.sign(bike.speed) * Math.min(Math.abs(bike.speed), 0.6 * dt);
  bike.speed = Math.max(-1.5, Math.min(max, bike.speed));

  const steer = (held('right') ? 1 : 0) - (held('left') ? 1 : 0);
  const rate = Math.abs(bike.speed) < 0.3 ? 1.2 : Math.min(1.9, 0.6 + Math.abs(bike.speed) * 0.22);
  bike.yaw += steer * rate * dt * (bike.speed < -0.1 ? -1 : 1);
  bike.lean += (steer * Math.min(1, Math.abs(bike.speed) / 6) * 0.12 - bike.lean) * Math.min(1, dt * 5);

  const d = bike.speed * dt;
  const fx = Math.sin(bike.yaw), fz = -Math.cos(bike.yaw);
  const nx = bike.x + fx * d, nz = bike.z + fz * d;
  const ahead = 0.7 * Math.sign(d || 1);
  if (!blocked(nx + fx * ahead, nz + fz * ahead)) { bike.x = nx; bike.z = nz; }
  else if (!blocked(nx + fx * ahead, bike.z)) { bike.x = nx; bike.speed *= 0.9; }
  else if (!blocked(bike.x, nz + fz * ahead)) { bike.z = nz; bike.speed *= 0.9; }
  else { bike.speed *= -0.2; }

  bike.bob += Math.abs(bike.speed) * dt * 1.6;
  const bob = Math.sin(bike.bob * 2) * 0.012 * Math.min(1, Math.abs(bike.speed) / 3);
  camera.position.set(bike.x, 1.55 + bob, bike.z);
  camera.rotation.set(-0.05, -bike.yaw, -bike.lean);
  bars.rotation.z = bike.lean * 0.5;

  updateHud();
}

let hudTimer = 0;
function updateHud() {
  ui.speed.textContent = `${Math.round(Math.abs(bike.speed) * 3.6)} km/h`;
  if ((hudTimer += 1) % 8) return;
  const r = roadAt(idx, bike.x, bike.z, 14);
  const name = r && r.road.name ? r.road.name : (r ? 'Unnamed lane' : 'Off the road');
  ui.street.textContent = name;
  let near = null, nd = 90;
  for (const p of features.places) {
    const dd = Math.hypot(p.x - bike.x, p.z - bike.z);
    if (dd < nd) { nd = dd; near = p; }
  }
  ui.near.textContent = near ? `Near ${near.name}` : '';
  drawMinimap();
}

// ---------- minimap ----------
let miniBase = null;
const MINI = 180;
function drawMinimapBase() {
  const w = bounds.maxX - bounds.minX, h = bounds.maxZ - bounds.minZ;
  const scale = (MINI * 2.2) / Math.max(w, h);
  miniBase = { canvas: document.createElement('canvas'), scale };
  miniBase.canvas.width = Math.ceil(w * scale) + 40;
  miniBase.canvas.height = Math.ceil(h * scale) + 40;
  const g = miniBase.canvas.getContext('2d');
  g.fillStyle = '#e8e1d3'; g.fillRect(0, 0, miniBase.canvas.width, miniBase.canvas.height);
  const X = (x) => (x - bounds.minX) * scale + 20, Z = (z) => (z - bounds.minZ) * scale + 20;
  g.fillStyle = '#86a6ad';
  for (const wpoly of features.water) {
    g.beginPath();
    wpoly.outer.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
    g.fill();
  }
  g.strokeStyle = '#86a6ad'; g.lineCap = 'round';
  for (const r of features.rivers) {
    g.lineWidth = Math.max(1, r.width * scale);
    g.beginPath(); r.pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); g.stroke();
  }
  g.fillStyle = '#cbbfaa';
  for (const b of features.buildings) {
    g.beginPath();
    b.outer.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
    g.fill();
  }
  g.strokeStyle = '#ffffff';
  for (const r of features.roads) {
    g.lineWidth = Math.max(0.8, r.width * scale * 0.9);
    g.beginPath(); r.pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); g.stroke();
  }
  miniBase.X = X; miniBase.Z = Z;
}

function drawMinimap() {
  if (!miniBase) return;
  const c = ui.mini, g = c.getContext('2d');
  const S = c.width;
  g.save();
  g.clearRect(0, 0, S, S);
  g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); g.clip();
  // Map turns with you, so up is always the way you're riding.
  g.translate(S / 2, S / 2);
  g.rotate(-bike.yaw);
  g.drawImage(miniBase.canvas, -miniBase.X(bike.x), -miniBase.Z(bike.z));
  g.restore();
  g.fillStyle = '#d23c3c';
  g.beginPath(); g.moveTo(S / 2, S / 2 - 9); g.lineTo(S / 2 + 6, S / 2 + 7); g.lineTo(S / 2 - 6, S / 2 + 7); g.closePath(); g.fill();
}

// ---------- loop ----------
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  if (tween) stepTween(dt);
  else if (mode === 'ride') ride(dt);
  else if (mode === 'fly') controls.update();
  if (world) {
    world.traffic.update(dt);
    const riding = mode === 'ride' || mode === 'landing';
    for (const s of world.labels.children) {
      const dist = camera.position.distanceTo(s.position);
      const size = riding ? Math.min(14, Math.max(4, dist * 0.05)) : Math.max(18, dist * 0.035);
      s.scale.set(size * s.userData.aspect, size, 1);
      s.position.y = riding ? 18 : 40;
      s.visible = riding ? dist < 450 : true;
    }
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
start();
