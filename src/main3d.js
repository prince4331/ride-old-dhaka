// Real 3D version: Google Photorealistic 3D Tiles (through Cesium) for the look,
// OpenStreetMap for street names, building walls to bump into, and the minimap.
import { parseOsm, buildIndexes, resolveSpots, nearestRoadPoint, insideBuilding, roadAt, makeProjector, AREA } from './geo.js';
import { loadOsm } from './data.js';

const Cesium = window.Cesium;
const $ = (id) => document.getElementById(id);
const ui = {
  loading: $('loading'), loadingText: $('loading-text'), intro: $('intro'), spots: $('spots'),
  hud: $('hud'), street: $('street'), near: $('near'), speed: $('speed'), flyUp: $('fly-up'),
  touch: $('touch'), mini: $('minimap'), error: $('error'), errorText: $('error-text'), retry: $('retry'),
  hint: $('hint'), bars: $('bars'), token: $('token'), tokenInput: $('token-input'),
  tokenMsg: $('token-msg'), osmNote: $('osm-note'),
};

const proj = makeProjector(AREA);
const bounds = proj.bounds();
const CENTER = { lat: (AREA.south + AREA.north) / 2, lon: (AREA.west + AREA.east) / 2 };
const EYE = 1.6;
const STORE = 'ride-old-dhaka-token';
const isTouch = () => matchMedia('(pointer: coarse)').matches;

let viewer, scene, camera, tileset;
let features = null, idx = null, spots = [];
let mode = 'start'; // start | fly | landing | ride | lifting
const bike = { x: 0, z: 0, yaw: 0, speed: 0, lean: 0, bob: 0, ground: null };
const keys = new Set(), touchKeys = new Set();
const held = (k) => keys.has(k) || touchKeys.has(k);

function showError(text, retry) {
  ui.loading.hidden = true;
  ui.error.hidden = false;
  ui.errorText.textContent = text;
  ui.retry.hidden = !retry;
}

// ---------- token ----------
function savedToken() {
  const cfg = window.RIDE_CONFIG || {};
  if (cfg.googleMapsKey) return { google: cfg.googleMapsKey };
  if (cfg.cesiumIonToken) return { ion: cfg.cesiumIonToken };
  try {
    const t = localStorage.getItem(STORE);
    if (t) return { ion: t, stored: true };
  } catch { /* storage blocked */ }
  return null;
}

function askToken(message) {
  ui.loading.hidden = true;
  ui.token.hidden = false;
  ui.tokenMsg.textContent = message || '';
  ui.tokenMsg.hidden = !message;
}

ui.token.addEventListener('submit', (e) => {
  e.preventDefault();
  const t = ui.tokenInput.value.trim();
  if (t.length < 20) { ui.tokenMsg.hidden = false; ui.tokenMsg.textContent = 'That looks too short for a token. Copy the whole thing.'; return; }
  try { localStorage.setItem(STORE, t); } catch { /* fine, it works for this visit */ }
  ui.tokenInput.value = '';
  ui.token.hidden = true;
  startCity({ ion: t, stored: true });
});

// ---------- city ----------
async function startCity(tok) {
  ui.loading.hidden = false;
  ui.loadingText.textContent = 'Opening the real 3D city…';
  try {
    if (!viewer) {
      viewer = new Cesium.Viewer('cesium', {
        animation: false, timeline: false, baseLayerPicker: false, geocoder: false, homeButton: false,
        sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false,
        selectionIndicator: false, baseLayer: false, msaaSamples: 4, useBrowserRecommendedResolution: false,
      });
      scene = viewer.scene;
      camera = viewer.camera;
      scene.globe.show = false; // Google's tiles carry their own ground
      scene.skyAtmosphere.show = true;
      viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, isTouch() ? 1.25 : 1.75) / (window.devicePixelRatio || 1);
      setStartView();
    }
    if (tok.ion) Cesium.Ion.defaultAccessToken = tok.ion;
    const opts = {
      maximumScreenSpaceError: isTouch() ? 20 : 12,
      cacheBytes: (isTouch() ? 384 : 1024) * 1024 * 1024,
      maximumCacheOverflowBytes: (isTouch() ? 128 : 512) * 1024 * 1024,
    };
    tileset = await Cesium.createGooglePhotorealistic3DTileset(
      tok.google ? { key: tok.google, onlyUsingWithGoogleGeocoder: true } : { onlyUsingWithGoogleGeocoder: true },
      opts,
    );
    scene.primitives.add(tileset);
    tileset.tileFailed.addEventListener(() => {}); // a missing tile now and then is normal
    ui.loading.hidden = true;
    ui.intro.hidden = false;
    mode = 'fly';
    orbiting = true;
    loadStreets();
  } catch (e) {
    console.error(e);
    const msg = String(e && (e.message || e.statusCode || e));
    if (/401|403|token|Unauthorized|Forbidden/i.test(msg) || (e && (e.statusCode === 401 || e.statusCode === 403))) {
      if (tok.stored) { try { localStorage.removeItem(STORE); } catch { /* */ } }
      askToken('That token didn’t work. Check you copied all of it. If it still fails, open Asset Depot in Cesium ion, add “Google Photorealistic 3D Tiles” to My Assets, then try again.');
    } else {
      showError(`The 3D city didn’t load (${msg}). Check the internet connection and try again.`, true);
    }
  }
}

function setStartView() {
  camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(CENTER.lon - 0.004, CENTER.lat - 0.022, 1300),
    orientation: { heading: Cesium.Math.toRadians(8), pitch: Cesium.Math.toRadians(-32), roll: 0 },
  });
}

// Slow circle over Old Dhaka until the person touches the screen.
let orbiting = false, orbitHeading = 0;
function stopOrbit() {
  if (!orbiting) return;
  orbiting = false;
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}

// ---------- streets from OpenStreetMap ----------
async function loadStreets() {
  ui.osmNote.textContent = 'Loading street names…';
  try {
    const { json } = await loadOsm((t) => { ui.osmNote.textContent = t; });
    features = parseOsm(json);
    idx = buildIndexes(features);
    spots = resolveSpots(features);
    drawMinimapBase();
    ui.osmNote.textContent = '';
  } catch (e) {
    // The ride still works without it: no street names, no walls to bump into.
    console.warn(e);
    ui.osmNote.textContent = 'Street names didn’t load, so riding has no street names or walls.';
    spots = resolveSpots({ places: [], buildings: [] });
  }
  makeSpotButtons();
}

function makeSpotButtons() {
  ui.spots.innerHTML = '';
  for (const s of spots) {
    const b = document.createElement('button');
    b.textContent = s.label;
    b.addEventListener('click', () => landAt(s.x, s.z));
    ui.spots.appendChild(b);
  }
}

// ---------- local metres <-> globe ----------
function toCarto(x, z, h = 0) {
  const [lat, lon] = proj.toLatLon(x, z);
  return Cesium.Cartographic.fromDegrees(lon, lat, h);
}
function toCart3(x, z, h) {
  const [lat, lon] = proj.toLatLon(x, z);
  return Cesium.Cartesian3.fromDegrees(lon, lat, h);
}

// Lowest surface around a point: the street, not a roof or a tree over it.
async function groundAt(x, z, yaw) {
  const pts = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [4, 0], [-4, 0]].map(([a, b]) => {
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    return toCarto(x + fx * b + fz * a, z + fz * b - fx * a);
  });
  try {
    const res = await scene.sampleHeightMostDetailed(pts);
    const hs = res.map((c) => c && c.height).filter((h) => Number.isFinite(h));
    if (hs.length) return Math.min(...hs);
  } catch { /* fall through */ }
  return null;
}

// ---------- landing and flying up ----------
async function landAt(x, z) {
  if (mode !== 'fly') return;
  mode = 'landing';
  stopOrbit();
  ui.intro.hidden = true;
  let yaw = 0;
  if (features && features.roads.length) {
    const p = nearestRoadPoint(features, x, z, (r) => !['steps', 'corridor'].includes(r.kind));
    if (p) {
      x = p.x; z = p.z; yaw = Math.atan2(p.dx, -p.dz);
      const fx = x + Math.sin(yaw) * 4, fz = z - Math.cos(yaw) * 4;
      if (insideBuilding(idx, fx, fz)) yaw += Math.PI;
    }
  }
  // Get close first so the detailed tiles load, then find the street's height.
  ui.loading.hidden = false;
  ui.loadingText.textContent = 'Coming down to the street…';
  await flyTo(toCart3(x, z, 180), yaw, -0.9, 2.2);
  let g = await groundAt(x, z, yaw);
  if (g === null) g = bike.ground ?? -40;
  ui.loading.hidden = true;
  Object.assign(bike, { x, z, yaw, speed: 0, lean: 0, ground: g });
  await flyTo(toCart3(x, z, g + EYE), yaw, -0.06, 1.6);
  mode = 'ride';
  scene.screenSpaceCameraController.enableInputs = false;
  for (const el of [ui.hud, ui.flyUp, ui.bars]) el.hidden = false;
  ui.mini.hidden = !features;
  ui.touch.hidden = !isTouch();
  ui.hint.hidden = isTouch();
  setTimeout(() => { ui.hint.hidden = true; }, 7000);
}

function flyTo(dest, heading, pitch, duration) {
  return new Promise((resolve) => {
    camera.flyTo({
      destination: dest, duration,
      orientation: { heading, pitch, roll: 0 },
      complete: resolve, cancel: resolve,
    });
  });
}

async function flyUp() {
  if (mode !== 'ride') return;
  mode = 'lifting';
  for (const el of [ui.hud, ui.flyUp, ui.bars, ui.mini, ui.touch, ui.hint]) el.hidden = true;
  const back = 450;
  const x = bike.x - Math.sin(bike.yaw) * back, z = bike.z + Math.cos(bike.yaw) * back;
  await flyTo(toCart3(x, z, (bike.ground ?? 0) + 420), bike.yaw, -0.72, 2.4);
  scene.screenSpaceCameraController.enableInputs = true;
  ui.intro.hidden = false;
  mode = 'fly';
}
ui.flyUp.addEventListener('click', flyUp);

// ---------- input ----------
const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ShiftLeft: 'fast', ShiftRight: 'fast' };
addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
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
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(ev, off);
}

let tapHandler = null;
function setupTap() {
  tapHandler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
  tapHandler.setInputAction((ev) => {
    if (mode !== 'fly') return;
    let cart = null;
    if (scene.pickPositionSupported) cart = scene.pickPosition(ev.position);
    if (!cart) return;
    const c = Cesium.Cartographic.fromCartesian(cart);
    const [x, z] = proj.toXZ(Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude));
    if (x < bounds.minX - 300 || x > bounds.maxX + 300 || z < bounds.minZ - 300 || z > bounds.maxZ + 300) {
      ui.osmNote.textContent = 'That’s outside Old Dhaka. Tap a street nearer the middle.';
      return;
    }
    landAt(x, z);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  for (const t of [Cesium.ScreenSpaceEventType.LEFT_DOWN, Cesium.ScreenSpaceEventType.WHEEL, Cesium.ScreenSpaceEventType.PINCH_START, Cesium.ScreenSpaceEventType.RIGHT_DOWN]) {
    tapHandler.setInputAction(() => stopOrbit(), t);
  }
}

let audio = null;
function ringBell() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const now = audio.currentTime;
    for (const d of [0, 0.16]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 2200; o.type = 'triangle';
      g.gain.setValueAtTime(0.0001, now + d);
      g.gain.exponentialRampToValueAtTime(0.25, now + d + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(now + d); o.stop(now + d + 0.55);
    }
  } catch { /* no sound */ }
}

// ---------- riding ----------
function blocked(x, z) {
  if (x < bounds.minX - 300 || x > bounds.maxX + 300 || z < bounds.minZ - 300 || z > bounds.maxZ + 300) return true;
  return idx ? !!insideBuilding(idx, x, z) : false;
}

let frameNo = 0, anchorBusy = false, lastAnchor = 0;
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
  bike.lean += (steer * Math.min(1, Math.abs(bike.speed) / 6) * 0.1 - bike.lean) * Math.min(1, dt * 5);

  const d = bike.speed * dt;
  const fx = Math.sin(bike.yaw), fz = -Math.cos(bike.yaw);
  const nx = bike.x + fx * d, nz = bike.z + fz * d;
  const ahead = 0.7 * Math.sign(d || 1);
  if (!blocked(nx + fx * ahead, nz + fz * ahead)) { bike.x = nx; bike.z = nz; }
  else if (!blocked(nx + fx * ahead, bike.z)) { bike.x = nx; bike.speed *= 0.9; }
  else if (!blocked(bike.x, nz + fz * ahead)) { bike.z = nz; bike.speed *= 0.9; }
  else bike.speed *= -0.2;

  // Follow the street's height, ignoring jumps up to awnings, wires and roofs.
  frameNo++;
  if (frameNo % 3 === 0 && scene.sampleHeightSupported) {
    const h = scene.sampleHeight(toCarto(bike.x, bike.z));
    if (Number.isFinite(h) && Math.abs(h - bike.ground) < 1.0) bike.ground += (h - bike.ground) * 0.25;
  }
  const now = performance.now();
  if (!anchorBusy && now - lastAnchor > 2500 && Math.abs(bike.speed) > 0.5) {
    anchorBusy = true; lastAnchor = now;
    groundAt(bike.x, bike.z, bike.yaw).then((g) => {
      if (g !== null && Math.abs(g - bike.ground) < 4) bike.ground += (g - bike.ground) * 0.5;
      anchorBusy = false;
    });
  }

  bike.bob += Math.abs(bike.speed) * dt * 1.6;
  const bob = Math.sin(bike.bob * 2) * 0.012 * Math.min(1, Math.abs(bike.speed) / 3);
  camera.setView({
    destination: toCart3(bike.x, bike.z, bike.ground + EYE + bob),
    orientation: { heading: bike.yaw, pitch: -0.06, roll: bike.lean },
  });
  ui.bars.style.transform = `translateX(-50%) rotate(${(-bike.lean * 40).toFixed(2)}deg)`;
  updateHud();
}

let hudTick = 0;
function updateHud() {
  ui.speed.textContent = `${Math.round(Math.abs(bike.speed) * 3.6)} km/h`;
  if ((hudTick += 1) % 8 || !features) return;
  const r = roadAt(idx, bike.x, bike.z, 14);
  ui.street.textContent = r && r.road.name ? r.road.name : (r ? 'Unnamed lane' : 'Off the road');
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
function drawMinimapBase() {
  const w = bounds.maxX - bounds.minX, h = bounds.maxZ - bounds.minZ;
  const scale = 400 / Math.max(w, h);
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * scale) + 40; c.height = Math.ceil(h * scale) + 40;
  const g = c.getContext('2d');
  const X = (x) => (x - bounds.minX) * scale + 20, Z = (z) => (z - bounds.minZ) * scale + 20;
  const path = (pts) => { g.beginPath(); pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); };
  g.fillStyle = '#e8e1d3'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#86a6ad';
  for (const wp of features.water) { path(wp.outer); g.fill(); }
  g.strokeStyle = '#86a6ad'; g.lineCap = 'round';
  for (const r of features.rivers) { g.lineWidth = Math.max(1, r.width * scale); path(r.pts); g.stroke(); }
  g.fillStyle = '#cbbfaa';
  for (const b of features.buildings) { path(b.outer); g.fill(); }
  g.strokeStyle = '#fff';
  for (const r of features.roads) { g.lineWidth = Math.max(0.8, r.width * scale * 0.9); path(r.pts); g.stroke(); }
  miniBase = { canvas: c, X, Z };
}
function drawMinimap() {
  if (!miniBase) return;
  const c = ui.mini, g = c.getContext('2d'), S = c.width;
  g.save();
  g.clearRect(0, 0, S, S);
  g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); g.clip();
  g.translate(S / 2, S / 2);
  g.rotate(-bike.yaw);
  g.drawImage(miniBase.canvas, -miniBase.X(bike.x), -miniBase.Z(bike.z));
  g.restore();
  g.fillStyle = '#d23c3c';
  g.beginPath(); g.moveTo(S / 2, S / 2 - 9); g.lineTo(S / 2 + 6, S / 2 + 7); g.lineTo(S / 2 - 6, S / 2 + 7); g.closePath(); g.fill();
}

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (viewer) {
    if (mode === 'ride') ride(dt);
    else if (mode === 'fly' && orbiting) {
      orbitHeading += dt * 0.05;
      camera.lookAt(Cesium.Cartesian3.fromDegrees(CENTER.lon, CENTER.lat, -30),
        new Cesium.HeadingPitchRange(orbitHeading, Cesium.Math.toRadians(-34), 2300));
    }
  }
  requestAnimationFrame(frame);
}

// ---------- start ----------
function boot() {
  if (!Cesium) { showError('The 3D engine didn’t load. Check the internet connection and try again.', true); return; }
  const tok = savedToken();
  if (!tok) { askToken(); }
  else startCity(tok);
  const waitViewer = setInterval(() => { if (viewer) { clearInterval(waitViewer); setupTap(); } }, 200);
  requestAnimationFrame(frame);
}
ui.retry.addEventListener('click', () => location.reload());
$('forget-token').addEventListener('click', () => {
  try { localStorage.removeItem(STORE); } catch { /* */ }
  location.reload();
});
boot();
