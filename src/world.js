// Builds the 3D city from the parsed map features.
import * as THREE from 'three';
import { hash, roadAt } from './geo.js';
import { buildCity, loadCityMaterials, makeTankMesh, makeBalconyMesh } from './buildings.js';

const FLOOR = 3.1; // metres per storey, used for the window pattern
const BAY = 3.0;   // metres per window bay

const COLORS = {
  ground: 0xd8cdb8,
  water: 0x6f8f98,
  green: 0x8fa878,
  cemetery: 0x9aa58a,
  pitch: 0x9fb27e,
  major: 0x5e5b57,
  minor: 0x77736c,
  foot: 0xa29a8b,
};

function hasDom() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

// One storey by one bay of an Old Dhaka facade: whitewash, a dark window
// with a green or blue shutter frame, and a thin ledge under it.
// White pixels take the building's own colour through vertex colours.
export function makeFacadeTexture() {
  if (!hasDom()) return null;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  // grime streaks
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(80,70,60,${0.03 + Math.random() * 0.05})`;
    g.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 4, 10 + Math.random() * 40);
  }
  // ledge
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(0, S * 0.9, S, S * 0.04);
  // window frame
  g.fillStyle = '#5f7f6a';
  g.fillRect(S * 0.27, S * 0.22, S * 0.46, S * 0.56);
  // glass / dark room
  g.fillStyle = '#2b2a2c';
  g.fillRect(S * 0.31, S * 0.26, S * 0.38, S * 0.48);
  // grille bars
  g.strokeStyle = 'rgba(160,160,150,0.7)';
  g.lineWidth = 2;
  for (let i = 1; i < 4; i++) {
    const x = S * 0.31 + (S * 0.38 * i) / 4;
    g.beginPath(); g.moveTo(x, S * 0.26); g.lineTo(x, S * 0.74); g.stroke();
  }
  g.beginPath(); g.moveTo(S * 0.31, S * 0.5); g.lineTo(S * 0.69, S * 0.5); g.stroke();
  // plain patch in the corner, used for roofs
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 10, 10);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function triangulate(outer, holes) {
  const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
  const hs = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
  try {
    return { faces: THREE.ShapeUtils.triangulateShape(contour, hs), verts: contour.concat(...hs) };
  } catch {
    return { faces: [], verts: [] };
  }
}

export function buildBuildingsGeometry(buildings) {
  // First pass: triangulate roofs and count vertices so the arrays are allocated once.
  const roofs = new Array(buildings.length);
  let count = 0;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    for (const ring of [b.outer, ...b.holes]) count += ring.length * 6;
    const r = triangulate(b.outer, b.holes);
    roofs[i] = r;
    count += r.faces.length * 3;
  }
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let v = 0;
  const put = (x, y, z, nx, ny, nz, r, g, bb, u, w) => {
    pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
    nor[v * 3] = nx; nor[v * 3 + 1] = ny; nor[v * 3 + 2] = nz;
    col[v * 3] = r; col[v * 3 + 1] = g; col[v * 3 + 2] = bb;
    uv[v * 2] = u; uv[v * 2 + 1] = w;
    v++;
  };
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const [r, g, bl] = b.color;
    const y0 = b.minHeight || 0, y1 = Math.max(b.height, y0 + 2);
    const dark = 0.68;
    const v0 = y0 / FLOOR, v1 = y1 / FLOOR;
    const shift = hash(b.id.length * 31 + i) * 0.5; // so neighbours' windows don't line up
    for (const ring of [b.outer, ...b.holes]) {
      let u = shift;
      for (let k = 0; k < ring.length; k++) {
        const [x1, z1] = ring[k];
        const [x2, z2] = ring[(k + 1) % ring.length];
        const dx = x2 - x1, dz = z2 - z1;
        const len = Math.hypot(dx, dz) || 1;
        const nx = -dz / len, nz = dx / len;
        const u2 = u + len / BAY;
        put(x1, y0, z1, nx, 0, nz, r * dark, g * dark, bl * dark, u, v0);
        put(x2, y0, z2, nx, 0, nz, r * dark, g * dark, bl * dark, u2, v0);
        put(x2, y1, z2, nx, 0, nz, r, g, bl, u2, v1);
        put(x1, y0, z1, nx, 0, nz, r * dark, g * dark, bl * dark, u, v0);
        put(x2, y1, z2, nx, 0, nz, r, g, bl, u2, v1);
        put(x1, y1, z1, nx, 0, nz, r, g, bl, u, v1);
        u = u2;
      }
    }
    // Flat roof: concrete grey mixed with the facade colour.
    const rr = 0.55 + r * 0.3, rg = 0.54 + g * 0.3, rb = 0.52 + bl * 0.3;
    const { faces, verts } = roofs[i];
    for (const [a, c, d] of faces) {
      const A = verts[a], B = verts[c], C = verts[d];
      if (!A || !B || !C) { v += 3; continue; }
      // keep the triangle facing up
      const cross = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
      const tri = cross < 0 ? [A, B, C] : [A, C, B];
      for (const P of tri) put(P.x, y1, P.y, 0, 1, 0, rr, rg, rb, 0.02, 0.02);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, v * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor.subarray(0, v * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, v * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv.subarray(0, v * 2), 2));
  geo.computeBoundingSphere();
  return geo;
}

export function buildFlatGeometry(polys, y) {
  const pos = [];
  for (const p of polys) {
    const { faces, verts } = triangulate(p.outer, p.holes || []);
    for (const f of faces) {
      const tri = f.map((k) => verts[k]);
      if (tri.some((t) => !t)) continue;
      const [A, B, C] = tri;
      const cross = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
      const order = cross < 0 ? [A, B, C] : [A, C, B];
      for (const P of order) pos.push(P.x, y, P.y);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return geo;
}

// Flat ribbons along polylines, with a small disc at each bend so corners have no gaps.
export function buildRibbonGeometry(lines, y) {
  const pos = [];
  const tri = (ax, az, bx, bz, cx, cz) => {
    const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cross < 0) pos.push(ax, y, az, bx, y, bz, cx, y, cz);
    else pos.push(ax, y, az, cx, y, cz, bx, y, bz);
  };
  for (const l of lines) {
    const w = l.width / 2;
    for (let i = 0; i < l.pts.length - 1; i++) {
      const [x1, z1] = l.pts[i], [x2, z2] = l.pts[i + 1];
      const dx = x2 - x1, dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const ox = (-dz / len) * w, oz = (dx / len) * w;
      tri(x1 + ox, z1 + oz, x2 + ox, z2 + oz, x2 - ox, z2 - oz);
      tri(x1 + ox, z1 + oz, x2 - ox, z2 - oz, x1 - ox, z1 - oz);
    }
    const seg = 8;
    for (let i = 1; i < l.pts.length - 1; i++) {
      const [cx, cz] = l.pts[i];
      for (let s = 0; s < seg; s++) {
        const a1 = (s / seg) * Math.PI * 2, a2 = ((s + 1) / seg) * Math.PI * 2;
        tri(cx, cz, cx + Math.cos(a1) * w, cz + Math.sin(a1) * w, cx + Math.cos(a2) * w, cz + Math.sin(a2) * w);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return geo;
}

function makeLabel(text, sub) {
  if (!hasDom()) return null;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = '600 44px system-ui, sans-serif';
  const subFont = '400 32px "Noto Sans Bengali", system-ui, sans-serif';
  g.font = font;
  let w = g.measureText(text).width;
  if (sub) { g.font = subFont; w = Math.max(w, g.measureText(sub).width); }
  c.width = Math.ceil(w + 48);
  c.height = sub ? 120 : 76;
  g.fillStyle = 'rgba(20,22,26,0.72)';
  const r = 24;
  g.beginPath();
  g.roundRect ? g.roundRect(0, 0, c.width, c.height, r) : g.rect(0, 0, c.width, c.height);
  g.fill();
  g.fillStyle = '#fff';
  g.font = font;
  g.textBaseline = 'middle';
  g.fillText(text, 24, sub ? 40 : 38);
  if (sub) { g.font = subFont; g.fillStyle = '#d6d2c8'; g.fillText(sub, 24, 88); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
  const s = new THREE.Sprite(mat);
  s.userData.aspect = c.width / c.height;
  s.renderOrder = 10;
  return s;
}

// A simple cycle rickshaw, facing -z: seat, canopy, three wheels.
function rickshawGeometry() {
  const parts = [];
  const add = (geo, x, y, z, color, wheel = false) => {
    if (wheel) geo.rotateY(Math.PI / 2);
    geo.translate(x, y, z);
    const g = geo.index ? geo.toNonIndexed() : geo;
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c[i * 3] = color[0]; c[i * 3 + 1] = color[1]; c[i * 3 + 2] = color[2]; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(g);
  };
  const red = [0.75, 0.15, 0.2], blue = [0.15, 0.3, 0.65], black = [0.1, 0.1, 0.1], steel = [0.6, 0.6, 0.6], yellow = [0.92, 0.74, 0.18];
  add(new THREE.BoxGeometry(1.1, 0.22, 0.7), 0, 0.85, 0.45, red);         // seat
  add(new THREE.BoxGeometry(1.1, 0.6, 0.1), 0, 1.2, 0.8, blue);           // back rest
  add(new THREE.BoxGeometry(1.2, 0.06, 0.95), 0, 1.8, 0.5, yellow);       // canopy
  add(new THREE.BoxGeometry(1.2, 0.75, 0.06), 0, 1.45, 0.95, yellow);     // canopy back
  add(new THREE.TorusGeometry(0.33, 0.045, 4, 12), -0.6, 0.35, 0.45, black, true);
  add(new THREE.TorusGeometry(0.33, 0.045, 4, 12), 0.6, 0.35, 0.45, black, true);
  add(new THREE.TorusGeometry(0.33, 0.045, 4, 12), 0, 0.35, -1.05, black, true);
  add(new THREE.BoxGeometry(0.08, 0.08, 1.5), 0, 0.7, -0.3, steel);       // frame
  add(new THREE.BoxGeometry(0.1, 0.12, 0.3), 0, 1.0, -0.75, red);         // rider's saddle
  add(new THREE.BoxGeometry(0.55, 0.06, 0.06), 0, 1.15, -1.05, steel);    // handlebar
  return mergeSimple(parts);
}

function mergeSimple(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// Rickshaws that roll along the real streets.
export class Traffic {
  constructor(features, count = 140) {
    const roads = features.roads.filter((r) => ['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'living_street', 'service'].includes(r.kind));
    const geo = rickshawGeometry();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.n = roads.length ? count : 0;
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, this.n));
    this.mesh.count = this.n;
    this.mesh.frustumCulled = false;
    this.items = [];
    for (let i = 0; i < this.n; i++) {
      const road = roads[Math.floor(hash(i * 13 + 1) * roads.length)];
      this.items.push({
        road, seg: Math.floor(hash(i * 17 + 5) * (road.pts.length - 1)), t: hash(i * 19 + 7),
        dir: hash(i * 23 + 11) < 0.5 ? 1 : -1, speed: 2 + hash(i * 29) * 2.5,
        side: (road.width / 2) * 0.55,
      });
    }
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.p = new THREE.Vector3();
    this.s = new THREE.Vector3(1, 1, 1);
    this.update(0);
  }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      const it = this.items[i];
      const pts = it.road.pts;
      let [x1, z1] = pts[it.seg], [x2, z2] = pts[it.seg + 1];
      let len = Math.hypot(x2 - x1, z2 - z1) || 1;
      it.t += (it.dir * it.speed * dt) / len;
      if (it.t > 1 || it.t < 0) {
        it.seg += it.dir;
        if (it.seg < 0 || it.seg >= pts.length - 1) { it.dir *= -1; it.seg = Math.max(0, Math.min(pts.length - 2, it.seg)); }
        it.t = it.dir > 0 ? 0 : 1;
        [x1, z1] = pts[it.seg]; [x2, z2] = pts[it.seg + 1];
        len = Math.hypot(x2 - x1, z2 - z1) || 1;
      }
      const dx = (x2 - x1) / len * it.dir, dz = (z2 - z1) / len * it.dir;
      // keep to the left, as traffic does in Bangladesh
      const x = x1 + (x2 - x1) * it.t + dz * it.side;
      const z = z1 + (z2 - z1) * it.t - dx * it.side;
      this.e.set(0, Math.atan2(-dx, -dz), 0);
      this.q.setFromEuler(this.e);
      this.p.set(x, 0, z);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export function buildWorld(features, idx = null) {
  const group = new THREE.Group();
  const stats = {};
  const lambert = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.97, metalness: 0 });

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), lambert(COLORS.ground));
  ground.receiveShadow = true;
  group.add(ground);

  const flat = [];
  flat.push(new THREE.Mesh(buildFlatGeometry(features.water, 0.03), new THREE.MeshStandardMaterial({ color: COLORS.water, roughness: 0.35, metalness: 0.1 })));
  flat.push(new THREE.Mesh(buildRibbonGeometry(features.rivers, 0.02), new THREE.MeshStandardMaterial({ color: COLORS.water, roughness: 0.35, metalness: 0.1 })));
  const cemetery = features.green.filter((g) => g.kind === 'cemetery' || g.kind === 'grave_yard');
  const pitch = features.green.filter((g) => g.kind === 'pitch' || g.kind === 'stadium');
  const otherGreen = features.green.filter((g) => !cemetery.includes(g) && !pitch.includes(g));
  flat.push(new THREE.Mesh(buildFlatGeometry(otherGreen, 0.04), lambert(COLORS.green)));
  flat.push(new THREE.Mesh(buildFlatGeometry(cemetery, 0.04), lambert(COLORS.cemetery)));
  flat.push(new THREE.Mesh(buildFlatGeometry(pitch, 0.04), lambert(COLORS.pitch)));
  const major = features.roads.filter((r) => ['motorway', 'trunk', 'primary', 'secondary', 'primary_link', 'secondary_link'].includes(r.kind));
  const foot = features.roads.filter((r) => ['footway', 'path', 'steps', 'pedestrian', 'corridor', 'cycleway', 'track'].includes(r.kind));
  const minor = features.roads.filter((r) => !major.includes(r) && !foot.includes(r));
  flat.push(new THREE.Mesh(buildRibbonGeometry(foot, 0.06), lambert(COLORS.foot)));
  flat.push(new THREE.Mesh(buildRibbonGeometry(minor, 0.08), lambert(COLORS.minor)));
  flat.push(new THREE.Mesh(buildRibbonGeometry(major, 0.1), lambert(COLORS.major)));
  for (const m of flat) { m.receiveShadow = true; group.add(m); }

  // A point counts as street when it lies on a mapped road.
  const faceRoad = idx
    ? (x, z) => { const r = roadAt(idx, x, z, 12); return !!r && r.d <= r.road.width / 2 + 2.5 && !['steps', 'corridor'].includes(r.road.kind); }
    : () => false;
  // Houses go into ~300 m squares, so the parts behind you or far away aren't drawn.
  const CHUNK = 300;
  const cells = new Map();
  for (const b of features.buildings) {
    const key = `${Math.floor((b.box.minX + b.box.maxX) / 2 / CHUNK)},${Math.floor((b.box.minZ + b.box.maxZ) / 2 / CHUNK)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(b);
  }
  const mats = loadCityMaterials();
  const balconyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const chunks = [];
  stats.buildingVertices = 0; stats.balconies = 0; stats.tanks = 0;
  for (const [key, list] of cells) {
    const city = buildCity(list, faceRoad);
    const g = new THREE.Group();
    const mesh = new THREE.Mesh(city.geometry, mats);
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
    if (city.balconies.length) g.add(makeBalconyMesh(city.balconies, balconyMat));
    if (city.tanks.length) g.add(makeTankMesh(city.tanks));
    const [cx, cz] = key.split(',').map((v) => (Number(v) + 0.5) * CHUNK);
    g.userData.center = { x: cx, z: cz };
    chunks.push(g);
    group.add(g);
    stats.buildingVertices += city.geometry.attributes.position.count;
    stats.balconies += city.balconies.length;
    stats.tanks += city.tanks.length;
  }
  const buildings = chunks;
  const labels = new THREE.Group();
  const shown = new Set();
  for (const p of features.places) {
    if (shown.has(p.name)) continue;
    if (!['fort', 'castle', 'monument', 'memorial', 'attraction', 'museum', 'place_of_worship', 'marketplace', 'ferry_terminal', 'neighbourhood', 'quarter', 'suburb', 'archaeological_site', 'building', 'ruins'].includes(p.kind)) continue;
    const s = makeLabel(p.name, p.nameBn && p.nameBn !== p.name ? p.nameBn : '');
    if (!s) continue;
    shown.add(p.name);
    s.position.set(p.x, 30, p.z);
    s.userData.kind = p.kind;
    labels.add(s);
  }
  group.add(labels);

  const traffic = new Traffic(features);
  traffic.mesh.castShadow = true;
  group.add(traffic.mesh);

  return { group, buildings, chunks, labels, traffic, stats };
}

// Sky dome: deep blue overhead fading to Dhaka's pale haze at the horizon.
export function buildSky() {
  const g = new THREE.SphereGeometry(7000, 32, 16);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const top = new THREE.Color(0x6f9fd1), mid = new THREE.Color(0xb9cfe0), hor = new THREE.Color(0xdcdcd4);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / 7000;
    if (h > 0.25) c.copy(mid).lerp(top, Math.min(1, (h - 0.25) / 0.6));
    else c.copy(hor).lerp(mid, Math.max(0, h / 0.25));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -1;
  return m;
}

// The handlebars and front wheel you see while riding, fixed to the camera.
export function buildHandlebars() {
  const g = new THREE.Group();
  const metal = new THREE.MeshLambertMaterial({ color: 0x2f3236 });
  const grip = new THREE.MeshLambertMaterial({ color: 0x18181a });
  const chrome = new THREE.MeshLambertMaterial({ color: 0xc9c9c4 });
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.62, 10).rotateZ(Math.PI / 2), metal);
  bar.position.set(0, 0, 0);
  const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.12, 10).rotateZ(Math.PI / 2), grip);
  gl.position.set(-0.29, 0, 0);
  const gr = gl.clone(); gr.position.x = 0.29;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.5, 8), metal);
  stem.position.set(0, -0.25, -0.06);
  const bell = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 8), chrome);
  bell.position.set(-0.16, 0.02, 0);
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.025, 6, 28).rotateY(Math.PI / 2), grip);
  tyre.position.set(0, -0.95, -0.35);
  const basket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.22), new THREE.MeshLambertMaterial({ color: 0x8a6a3c, wireframe: true }));
  basket.position.set(0, -0.12, -0.16);
  g.add(bar, gl, gr, stem, bell, tyre, basket);
  g.position.set(0, -0.62, -0.62);
  return g;
}
