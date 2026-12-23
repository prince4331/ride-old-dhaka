// Pure map helpers: no three.js and no browser APIs, so they run in Node tests too.
// Turns OpenStreetMap (Overpass JSON) into simple features in local metres.

export const AREA = {
  name: 'Old Dhaka',
  // Lalbagh in the west to Sadarghat in the east, Buriganga in the south.
  south: 23.7015,
  west: 90.3830,
  north: 23.7225,
  east: 90.4160,
};

// Places to land at. Coordinates are only a fallback: the app first looks for
// the same names in the downloaded map, and always snaps to the nearest street.
export const SPOTS = [
  { id: 'lalbagh', label: 'Lalbagh Fort', match: /lalbagh\s*fort|লালবাগ\s*কেল্লা/i, lat: 23.7188, lon: 90.3883 },
  { id: 'chawkbazar', label: 'Chawkbazar', match: /chawk\s*bazar|chowk\s*bazar|চকবাজার/i, lat: 23.7178, lon: 90.3964 },
  { id: 'star', label: 'Star Mosque', match: /star\s*mosque|tara\s*masjid|তারা\s*মসজিদ/i, lat: 23.7154, lon: 90.4010 },
  { id: 'armenian', label: 'Armenian Church', match: /armenian/i, lat: 23.7157, lon: 90.4033 },
  { id: 'ahsan', label: 'Ahsan Manzil', match: /ahsan\s*manzil|আহসান\s*মঞ্জিল/i, lat: 23.7086, lon: 90.4060 },
  { id: 'sadarghat', label: 'Sadarghat', match: /sadar\s*ghat|সদরঘাট/i, lat: 23.7055, lon: 90.4105 },
];

export function overpassQuery(a = AREA) {
  const b = `${a.south},${a.west},${a.north},${a.east}`;
  return `[out:json][timeout:120];
(
  way["building"](${b});
  relation["building"](${b});
  way["highway"](${b});
  way["natural"="water"](${b});
  relation["natural"="water"](${b});
  way["waterway"](${b});
  relation["waterway"="riverbank"](${b});
  way["leisure"~"^(park|garden|pitch|playground|stadium)$"](${b});
  way["landuse"~"^(grass|recreation_ground|cemetery|village_green|meadow)$"](${b});
  way["amenity"="grave_yard"](${b});
  node["name"]["historic"](${b});
  node["name"]["tourism"](${b});
  node["name"]["amenity"~"^(place_of_worship|marketplace|ferry_terminal)$"](${b});
  node["name"]["place"~"^(neighbourhood|quarter|suburb)$"](${b});
  way["name"]["historic"](${b});
  way["name"]["tourism"](${b});
  way["name"]["amenity"~"^(place_of_worship|marketplace|ferry_terminal)$"](${b});
);
out geom qt;`;
}

export function makeProjector(a = AREA) {
  const lat0 = (a.south + a.north) / 2;
  const lon0 = (a.west + a.east) / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const kz = 110540;
  return {
    lat0, lon0,
    // x grows to the east, z grows to the south (three.js style: north is -z).
    toXZ(lat, lon) { return [(lon - lon0) * kx, -(lat - lat0) * kz]; },
    toLatLon(x, z) { return [lat0 - z / kz, lon0 + x / kx]; },
    bounds() {
      const [x0, z0] = this.toXZ(a.north, a.west);
      const [x1, z1] = this.toXZ(a.south, a.east);
      return { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
    },
  };
}

// Small deterministic hash so a building keeps the same height and colour on every load.
export function hash(n) {
  let x = (Number(n) | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export function signedArea(ring) {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % n];
    s += x1 * z2 - x2 * z1;
  }
  return s / 2;
}

// Drops the repeated closing point and points that sit on top of each other.
export function cleanRing(ring) {
  const out = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 0.05 || Math.abs(q[1] - p[1]) > 0.05) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) <= 0.05 && Math.abs(a[1] - b[1]) <= 0.05) out.pop();
  }
  return out.length >= 3 ? out : null;
}

// Joins open way pieces (lists of points) into closed rings by matching their ends.
export function joinRings(pieces) {
  const key = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  const left = pieces.filter((p) => p && p.length >= 2).map((p) => p.slice());
  const rings = [];
  while (left.length) {
    let ring = left.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 10000) {
      const end = key(ring[ring.length - 1]);
      let found = -1, reverse = false;
      for (let i = 0; i < left.length; i++) {
        if (key(left[i][0]) === end) { found = i; break; }
        if (key(left[i][left[i].length - 1]) === end) { found = i; reverse = true; break; }
      }
      if (found < 0) break;
      let next = left.splice(found, 1)[0];
      if (reverse) next = next.slice().reverse();
      ring = ring.concat(next.slice(1));
    }
    if (key(ring[0]) === key(ring[ring.length - 1]) && ring.length >= 4) rings.push(ring);
  }
  return rings;
}

export function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(x, z, poly) {
  if (!pointInRing(x, z, poly.outer)) return false;
  for (const h of poly.holes) if (pointInRing(x, z, h)) return false;
  return true;
}

function ringBox(ring) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

export function centroid(ring) {
  let x = 0, z = 0;
  for (const p of ring) { x += p[0]; z += p[1]; }
  return [x / ring.length, z / ring.length];
}

const ROAD_WIDTH = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 8,
  primary_link: 7, secondary_link: 7, tertiary_link: 6,
  residential: 5.5, unclassified: 5.5, living_street: 4, service: 3.5, road: 5,
  pedestrian: 4, track: 3, footway: 2, path: 2, steps: 2, cycleway: 2.5, corridor: 1.5,
};
const RIDEABLE = new Set(Object.keys(ROAD_WIDTH));

// Old Dhaka facades: worn whitewash, cream, ochre, salmon, mint, sky blue, brick.
const FACADES = [
  [0.86, 0.83, 0.76], [0.92, 0.88, 0.78], [0.84, 0.72, 0.52], [0.88, 0.66, 0.58],
  [0.70, 0.80, 0.72], [0.66, 0.76, 0.84], [0.74, 0.50, 0.42], [0.80, 0.78, 0.74],
  [0.90, 0.80, 0.62], [0.78, 0.70, 0.66], [0.94, 0.92, 0.88], [0.72, 0.68, 0.62],
];

export function buildingHeight(tags, id) {
  const h = parseFloat(String(tags.height || '').replace(',', '.'));
  if (Number.isFinite(h) && h > 1 && h < 300) return { height: h, guessed: false };
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0 && lv < 80) {
    const roof = parseFloat(tags['roof:levels']) || 0;
    return { height: (lv + roof) * 3.1 + 0.6, guessed: false };
  }
  const kind = tags.building;
  if (kind === 'roof' || kind === 'shed' || kind === 'kiosk' || kind === 'hut') return { height: 3, guessed: true };
  if (kind === 'mosque' || tags.amenity === 'place_of_worship') return { height: 9 + hash(id) * 5, guessed: true };
  // Old Dhaka's lanes are mostly lined with 3 to 6 storey houses.
  const r = hash(id);
  const levels = r < 0.12 ? 2 : r < 0.35 ? 3 : r < 0.62 ? 4 : r < 0.84 ? 5 : r < 0.95 ? 6 : 7;
  return { height: levels * 3.1 + 0.6, guessed: true };
}

export function buildingColor(tags, id) {
  if (tags.historic === 'fort' || tags.historic === 'castle' || /lalbagh/i.test(tags.name || '')) return [0.72, 0.38, 0.30];
  if (/ahsan\s*manzil/i.test(tags.name || '') || tags['name:en'] === 'Ahsan Manzil') return [0.86, 0.52, 0.56];
  if (tags.building === 'mosque' || tags.religion === 'muslim') return [0.95, 0.94, 0.90];
  if (tags['building:colour']) {
    const c = parseColour(tags['building:colour']);
    if (c) return c;
  }
  return FACADES[Math.floor(hash(id * 7 + 3) * FACADES.length)];
}

const NAMED = {
  white: [0.95, 0.95, 0.93], red: [0.72, 0.30, 0.26], brown: [0.55, 0.38, 0.28], yellow: [0.92, 0.82, 0.45],
  orange: [0.90, 0.60, 0.35], pink: [0.92, 0.66, 0.70], green: [0.55, 0.72, 0.52], blue: [0.56, 0.68, 0.84],
  grey: [0.65, 0.65, 0.65], gray: [0.65, 0.65, 0.65], beige: [0.90, 0.85, 0.72], cream: [0.94, 0.90, 0.78],
};
export function parseColour(v) {
  const s = String(v).trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  const m = /^#?([0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function geomToXZ(geometry, proj) {
  if (!Array.isArray(geometry)) return [];
  const out = [];
  for (const g of geometry) {
    if (!g || !Number.isFinite(g.lat) || !Number.isFinite(g.lon)) continue;
    out.push(proj.toXZ(g.lat, g.lon));
  }
  return out;
}

// Builds polygons (outer ring + holes) from a closed way or a multipolygon relation.
function polygonsOf(el, proj) {
  if (el.type === 'way') {
    const pts = geomToXZ(el.geometry, proj);
    if (pts.length < 4) return [];
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) > 0.5 || Math.abs(a[1] - b[1]) > 0.5) return [];
    const ring = cleanRing(pts);
    return ring ? [{ outer: ring, holes: [] }] : [];
  }
  if (el.type === 'relation' && Array.isArray(el.members)) {
    const outerPieces = [], innerPieces = [];
    for (const m of el.members) {
      if (m.type !== 'way' || !m.geometry) continue;
      const pts = geomToXZ(m.geometry, proj);
      (m.role === 'inner' ? innerPieces : outerPieces).push(pts);
    }
    const outers = joinRings(outerPieces).map(cleanRing).filter(Boolean);
    const inners = joinRings(innerPieces).map(cleanRing).filter(Boolean);
    const polys = outers.map((o) => ({ outer: o, holes: [] }));
    for (const h of inners) {
      const [cx, cz] = h[0];
      const p = polys.find((pp) => pointInRing(cx, cz, pp.outer));
      if (p) p.holes.push(h);
    }
    return polys;
  }
  return [];
}

function labelName(tags) {
  return tags['name:en'] || tags.name || tags['name:bn'] || '';
}

// Main entry: Overpass JSON in, plain features out.
export function parseOsm(json, a = AREA) {
  const proj = makeProjector(a);
  const out = {
    area: a,
    buildings: [], roads: [], water: [], rivers: [], green: [], places: [],
    stats: { elements: 0, buildingsWithHeight: 0 },
  };
  const seen = new Set();
  const elements = (json && Array.isArray(json.elements)) ? json.elements : [];
  for (const el of elements) {
    const uid = `${el.type}/${el.id}`;
    if (seen.has(uid)) continue;
    seen.add(uid);
    out.stats.elements++;
    const t = el.tags || {};

    // Named places (labels and landing spots).
    const name = labelName(t);
    if (name && (t.historic || t.tourism || t.amenity === 'place_of_worship' || t.amenity === 'marketplace' ||
        t.amenity === 'ferry_terminal' || t.place)) {
      let pos = null;
      if (el.type === 'node' && Number.isFinite(el.lat)) pos = proj.toXZ(el.lat, el.lon);
      else if (el.type === 'way') {
        const pts = geomToXZ(el.geometry, proj);
        if (pts.length) pos = centroid(pts);
      }
      if (pos) out.places.push({ id: uid, name, nameBn: t['name:bn'] || '', kind: t.historic || t.tourism || t.amenity || t.place, x: pos[0], z: pos[1] });
    }
    if (el.type === 'node') continue;

    if (t.building && t.building !== 'no' && !(t.location === 'underground')) {
      const { height, guessed } = buildingHeight(t, el.id);
      if (!guessed) out.stats.buildingsWithHeight++;
      const minH = parseFloat(t.min_height) || (parseFloat(t['building:min_level']) || 0) * 3.1;
      const color = buildingColor(t, el.id);
      for (const poly of polygonsOf(el, proj)) {
        if (Math.abs(signedArea(poly.outer)) < 4) continue;
        out.buildings.push({ id: uid, outer: poly.outer, holes: poly.holes, height, minHeight: minH, guessed, color, name, historic: !!t.historic, box: ringBox(poly.outer) });
      }
      continue;
    }

    if (t.highway && el.type === 'way') {
      if (t.area === 'yes') continue;
      const kind = t.highway;
      if (!RIDEABLE.has(kind)) continue;
      const pts = geomToXZ(el.geometry, proj);
      if (pts.length < 2) continue;
      out.roads.push({ id: uid, kind, width: ROAD_WIDTH[kind], name, pts, oneway: t.oneway === 'yes', bridge: t.bridge === 'yes' });
      continue;
    }

    const isWaterArea = t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin';
    if (isWaterArea) {
      for (const poly of polygonsOf(el, proj)) out.water.push({ id: uid, ...poly, name });
      continue;
    }
    if (t.waterway && el.type === 'way') {
      const w = t.waterway === 'river' ? 280 : t.waterway === 'canal' ? 14 : t.waterway === 'drain' ? 3 : t.waterway === 'stream' ? 5 : 0;
      if (!w) continue;
      const pts = geomToXZ(el.geometry, proj);
      if (pts.length >= 2) out.rivers.push({ id: uid, kind: t.waterway, width: w, name, pts });
      continue;
    }
    if (t.leisure || t.landuse || t.amenity === 'grave_yard') {
      const kind = t.leisure || t.landuse || 'grave_yard';
      for (const poly of polygonsOf(el, proj)) out.green.push({ id: uid, kind, ...poly, name });
    }
  }
  // A drawn riverbank makes the wide fallback line unnecessary.
  const hasRiverArea = out.water.some((w) => Math.abs(signedArea(w.outer)) > 50000);
  if (hasRiverArea) out.rivers = out.rivers.filter((r) => r.kind !== 'river');
  return out;
}

// Finds landing spots: a matching name in the map if there is one, else the fallback coordinate.
export function resolveSpots(features, a = AREA) {
  const proj = makeProjector(a);
  return SPOTS.map((s) => {
    const hit = features.places.find((p) => s.match.test(p.name) || s.match.test(p.nameBn))
      || features.buildings.find((b) => b.name && s.match.test(b.name));
    if (hit) {
      const [x, z] = hit.box ? centroid(hit.outer) : [hit.x, hit.z];
      return { ...s, x, z, fromMap: true };
    }
    const [x, z] = proj.toXZ(s.lat, s.lon);
    return { ...s, x, z, fromMap: false };
  });
}

// Uniform grid for fast "what is near me" lookups.
export class Grid {
  constructor(cell = 25) { this.cell = cell; this.map = new Map(); }
  k(ix, iz) { return ix * 73856093 ^ iz * 19349663; }
  addBox(item, box) {
    const c = this.cell;
    for (let ix = Math.floor(box.minX / c); ix <= Math.floor(box.maxX / c); ix++) {
      for (let iz = Math.floor(box.minZ / c); iz <= Math.floor(box.maxZ / c); iz++) {
        const key = this.k(ix, iz);
        let list = this.map.get(key);
        if (!list) this.map.set(key, (list = []));
        list.push(item);
      }
    }
  }
  near(x, z) { return this.map.get(this.k(Math.floor(x / this.cell), Math.floor(z / this.cell))) || []; }
}

export function buildIndexes(f) {
  const buildingGrid = new Grid(25);
  for (const b of f.buildings) if (b.minHeight < 2.5) buildingGrid.addBox(b, b.box);
  const roadGrid = new Grid(25);
  for (const r of f.roads) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, z1] = r.pts[i], [x2, z2] = r.pts[i + 1];
      const pad = r.width / 2 + 14; // covers roadAt's search distance
      const item = { road: r, i };
      // Long straight segments are indexed in short pieces, so they touch few cells.
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 20));
      for (let s = 0; s < steps; s++) {
        const ax = x1 + ((x2 - x1) * s) / steps, az = z1 + ((z2 - z1) * s) / steps;
        const bx = x1 + ((x2 - x1) * (s + 1)) / steps, bz = z1 + ((z2 - z1) * (s + 1)) / steps;
        roadGrid.addBox(item, {
          minX: Math.min(ax, bx) - pad, maxX: Math.max(ax, bx) + pad,
          minZ: Math.min(az, bz) - pad, maxZ: Math.max(az, bz) + pad,
        });
      }
    }
  }
  return { buildingGrid, roadGrid };
}

export function insideBuilding(idx, x, z) {
  for (const b of idx.buildingGrid.near(x, z)) {
    const bx = b.box;
    if (x < bx.minX || x > bx.maxX || z < bx.minZ || z > bx.maxZ) continue;
    if (pointInPolygon(x, z, b)) return b;
  }
  return null;
}

function segDist(px, pz, x1, z1, x2, z2) {
  const dx = x2 - x1, dz = z2 - z1;
  const L = dx * dx + dz * dz;
  let t = L ? ((px - x1) * dx + (pz - z1) * dz) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = x1 + t * dx, qz = z1 + t * dz;
  return { d: Math.hypot(px - qx, pz - qz), x: qx, z: qz, dx, dz };
}

export function roadAt(idx, x, z, maxDist = 12) {
  let best = null;
  for (const { road, i } of new Set(idx.roadGrid.near(x, z))) {
    const [x1, z1] = road.pts[i], [x2, z2] = road.pts[i + 1];
    const s = segDist(x, z, x1, z1, x2, z2);
    if (s.d <= maxDist && (!best || s.d < best.d)) best = { ...s, road };
  }
  return best;
}

// Nearest point on any road, searching a whole list (used once when landing).
export function nearestRoadPoint(features, x, z, prefer = null) {
  let best = null;
  for (const r of features.roads) {
    if (prefer && !prefer(r)) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, z1] = r.pts[i], [x2, z2] = r.pts[i + 1];
      const s = segDist(x, z, x1, z1, x2, z2);
      if (!best || s.d < best.d) best = { ...s, road: r };
    }
  }
  if (!best && prefer) return nearestRoadPoint(features, x, z, null);
  return best;
}
