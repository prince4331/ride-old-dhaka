// Old Dhaka houses: textured walls, shop fronts on streets, balconies,
// roof parapets and black water tanks. All buildings go into one mesh with
// a material group per surface kind, so the whole city is a few draw calls.
import * as THREE from 'three';
import { hash, pointInPolygon, centroid } from './geo.js';

export const STOREY = 3.1;   // metres per storey, matches the facade textures
export const SHOP_H = 3.6;   // ground floor height of a shop front
const TILE_W = { plasterA: 6, plasterB: 6, brick: 3, shop: 6 }; // metres one texture spans

// Material slots, in this order.
export const SLOTS = ['plasterA', 'plasterB', 'brick', 'shop', 'roof'];

// Growable typed arrays so a city of 40,000 houses doesn't build huge JS arrays.
class Buf {
  constructor(n = 4096) { this.pos = new Float32Array(n * 3); this.nor = new Float32Array(n * 3); this.col = new Float32Array(n * 3); this.uv = new Float32Array(n * 2); this.n = 0; }
  grow() {
    const cap = this.pos.length / 3 * 2;
    for (const [k, s] of [['pos', 3], ['nor', 3], ['col', 3], ['uv', 2]]) { const a = new Float32Array(cap * s); a.set(this[k]); this[k] = a; }
  }
  v(x, y, z, nx, ny, nz, r, g, b, u, w) {
    if (this.n * 3 >= this.pos.length) this.grow();
    const i = this.n * 3;
    this.pos[i] = x; this.pos[i + 1] = y; this.pos[i + 2] = z;
    this.nor[i] = nx; this.nor[i + 1] = ny; this.nor[i + 2] = nz;
    this.col[i] = r; this.col[i + 1] = g; this.col[i + 2] = b;
    this.uv[this.n * 2] = u; this.uv[this.n * 2 + 1] = w;
    this.n++;
  }
  // Wall quad from (x1,z1) to (x2,z2) between heights ya and yb, facing (nx,nz).
  quad(x1, z1, x2, z2, ya, yb, nx, nz, cLow, cHigh, u1, u2, va, vb) {
    const [r0, g0, b0] = cLow, [r1, g1, b1] = cHigh;
    this.v(x1, ya, z1, nx, 0, nz, r0, g0, b0, u1, va);
    this.v(x2, ya, z2, nx, 0, nz, r0, g0, b0, u2, va);
    this.v(x2, yb, z2, nx, 0, nz, r1, g1, b1, u2, vb);
    this.v(x1, ya, z1, nx, 0, nz, r0, g0, b0, u1, va);
    this.v(x2, yb, z2, nx, 0, nz, r1, g1, b1, u2, vb);
    this.v(x1, yb, z1, nx, 0, nz, r1, g1, b1, u1, vb);
  }
}

function triangulate(outer, holes) {
  const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
  const hs = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
  try { return { faces: THREE.ShapeUtils.triangulateShape(contour, hs), verts: contour.concat(...hs) }; }
  catch { return { faces: [], verts: [] }; }
}

function facadeKind(b, i) {
  if (b.historic || hash(i * 5 + 17) < 0.14) return 'brick';
  return hash(i * 3 + 1) < 0.5 ? 'plasterA' : 'plasterB';
}

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

/**
 * @param buildings parsed buildings from geo.js
 * @param faceRoad (x, z) => true when that point is on a street (for shop fronts and balconies)
 */
export function buildCity(buildings, faceRoad = () => false) {
  const bufs = SLOTS.map(() => new Buf());
  const S = Object.fromEntries(SLOTS.map((k, i) => [k, bufs[i]]));
  const balconies = [];
  const tanks = [];

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const kind = facadeKind(b, i);
    const tint = kind === 'brick' ? [1, 1, 1] : b.color;
    const y0 = b.minHeight || 0;
    const y1 = Math.max(b.height, y0 + 2.5);
    const tall = y1 - y0 >= 6;
    const floors = Math.max(1, Math.round((y1 - Math.max(y0, SHOP_H)) / STOREY));
    const low = mul(tint, 0.72), high = tint;
    const shift = hash(i * 11 + 7) * 6;
    const parapet = y0 < 1 && tall ? 0.9 : 0;
    const roofCol = [0.78 + tint[0] * 0.15, 0.77 + tint[1] * 0.15, 0.75 + tint[2] * 0.15];

    const rings = [b.outer, ...b.holes];
    for (let ri = 0; ri < rings.length; ri++) {
      const ring = rings[ri];
      const isOuter = ri === 0;
      let cum = shift;
      for (let k = 0; k < ring.length; k++) {
        let [x1, z1] = ring[k];
        let [x2, z2] = ring[(k + 1) % ring.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.05) continue;
        let nx = -(z2 - z1) / len, nz = (x2 - x1) / len;
        const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
        // Make every wall face away from the building, so one-sided drawing works.
        if (pointInPolygon(mx + nx * 0.3, mz + nz * 0.3, b)) { [x1, z1, x2, z2] = [x2, z2, x1, z1]; nx = -nx; nz = -nz; }
        const u0 = cum;
        cum += len;
        const street = isOuter && tall && len >= 2.2 && y0 < 1 && faceRoad(mx + nx * 4, mz + nz * 4);
        const fw = TILE_W[kind];
        if (street) {
          S.shop.quad(x1, z1, x2, z2, 0, SHOP_H, nx, nz, mul([0.95, 0.95, 0.95], 0.8), [0.95, 0.95, 0.95], u0 / TILE_W.shop, cum / TILE_W.shop, 0, 1);
          S[kind].quad(x1, z1, x2, z2, SHOP_H, y1, nx, nz, mul(tint, 0.85), high, u0 / fw, cum / fw, 0, (y1 - SHOP_H) / STOREY);
          // Balconies on plastered houses: under some windows, on each upper storey.
          if (kind !== 'brick' && floors >= 2) {
            const tx = (x2 - x1) / len, tz = (z2 - z1) / len;
            for (let s = 1.5 - ((u0 % 3) + 3) % 3; s < len - 1.2; s += 3) {
              if (s < 1.2) continue;
              for (let f = 1; f < floors; f++) {
                if (hash(i * 131 + k * 17 + Math.round(s) * 7 + f) > 0.3) continue;
                const yb = SHOP_H + (f - 1) * STOREY + 0.02;
                balconies.push({ x: x1 + tx * s, z: z1 + tz * s, y: yb, ry: Math.atan2(nx, nz), tint });
              }
            }
          }
        } else {
          S[kind].quad(x1, z1, x2, z2, y0, y1, nx, nz, low, high, u0 / fw, cum / fw, y0 / STOREY, y1 / STOREY);
        }
        if (parapet) S.roof.quad(x1, z1, x2, z2, y1, y1 + parapet, nx, nz, mul(roofCol, 0.9), roofCol, u0 / 4, cum / 4, 0, 0.22);
      }
    }

    // Flat roof.
    const { faces, verts } = triangulate(b.outer, b.holes);
    for (const f of faces) {
      const A = verts[f[0]], B = verts[f[1]], C = verts[f[2]];
      if (!A || !B || !C) continue;
      const cross = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
      const tri = cross < 0 ? [A, B, C] : [A, C, B];
      for (const P of tri) S.roof.v(P.x, y1, P.y, 0, 1, 0, roofCol[0], roofCol[1], roofCol[2], P.x / 8, P.y / 8);
    }

    // A black plastic water tank on most roofs.
    if (tall && y0 < 1 && hash(i * 29 + 3) < 0.6) {
      const area = (b.box.maxX - b.box.minX) * (b.box.maxZ - b.box.minZ);
      const [cx, cz] = centroid(b.outer);
      if (area > 30 && pointInPolygon(cx, cz, b)) tanks.push({ x: cx + (hash(i) - 0.5) * 2, z: cz + (hash(i + 1) - 0.5) * 2, y: y1 });
    }
  }

  const geo = new THREE.BufferGeometry();
  let total = 0;
  for (const bf of bufs) total += bf.n;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  bufs.forEach((bf, slot) => {
    pos.set(bf.pos.subarray(0, bf.n * 3), o * 3);
    nor.set(bf.nor.subarray(0, bf.n * 3), o * 3);
    col.set(bf.col.subarray(0, bf.n * 3), o * 3);
    uv.set(bf.uv.subarray(0, bf.n * 2), o * 2);
    if (bf.n) geo.addGroup(o, bf.n, slot);
    o += bf.n;
  });
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeBoundingSphere();

  return { geometry: geo, balconies, tanks, counts: Object.fromEntries(SLOTS.map((k, i) => [k, bufs[i].n])) };
}

// One balcony, facing +z, drawn once and repeated with instancing.
let unitBalcony = null;
function balconyGeometry() {
  if (unitBalcony) return unitBalcony;
  const buf = new Buf(256);
  addBalcony(buf, 0, 0, 1, 0, 0, 1, 0, [1, 1, 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(buf.pos.slice(0, buf.n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(buf.nor.slice(0, buf.n * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(buf.col.slice(0, buf.n * 3), 3));
  unitBalcony = g;
  return g;
}

export function makeBalconyMesh(list, material) {
  const mesh = new THREE.InstancedMesh(balconyGeometry(), material, Math.max(1, list.length));
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), Sc = new THREE.Vector3(1, 1, 1), Y = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
  list.forEach((b, i) => {
    Q.setFromAxisAngle(Y, b.ry);
    P.set(b.x, b.y, b.z);
    mesh.setMatrixAt(i, M.compose(P, Q, Sc));
    mesh.setColorAt(i, C.setRGB(0.62 + b.tint[0] * 0.3, 0.62 + b.tint[1] * 0.3, 0.6 + b.tint[2] * 0.3));
  });
  mesh.count = list.length;
  mesh.computeBoundingSphere();
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// A concrete balcony: floor slab and a solid front wall, with two side walls.
function addBalcony(buf, cx, cz, tx, tz, nx, nz, y, tint) {
  const w = 1.1, d = 0.95, t = 0.12, rail = 1.0;
  const col = tint;
  const dark = mul(col, 0.7);
  // corners of the slab
  const ax = cx - tx * w, az = cz - tz * w, bx = cx + tx * w, bz = cz + tz * w;
  const fax = ax + nx * d, faz = az + nz * d, fbx = bx + nx * d, fbz = bz + nz * d;
  // slab top and bottom
  slabFace(buf, [ax, az], [bx, bz], [fbx, fbz], [fax, faz], y + t, 1, col);
  slabFace(buf, [ax, az], [fax, faz], [fbx, fbz], [bx, bz], y, -1, dark);
  // front wall, outside face and inside face
  buf.quad(fax, faz, fbx, fbz, y, y + rail, nx, nz, dark, col, 0, 0, 0, 0);
  buf.quad(fbx - nx * 0.08, fbz - nz * 0.08, fax - nx * 0.08, faz - nz * 0.08, y + t, y + rail, -nx, -nz, dark, col, 0, 0, 0, 0);
  // side walls
  buf.quad(ax, az, fax, faz, y, y + rail, -tx, -tz, dark, col, 0, 0, 0, 0);
  buf.quad(fbx, fbz, bx, bz, y, y + rail, tx, tz, dark, col, 0, 0, 0, 0);
  // top of the front wall
  slabFace(buf, [fax - nx * 0.08, faz - nz * 0.08], [fbx - nx * 0.08, fbz - nz * 0.08], [fbx, fbz], [fax, faz], y + rail, 1, col);
}

function slabFace(buf, p1, p2, p3, p4, y, up, c) {
  const tri = (a, b2, c2) => {
    const cross = (b2[0] - a[0]) * (c2[1] - a[1]) - (b2[1] - a[1]) * (c2[0] - a[0]);
    const order = (cross < 0) === (up > 0) ? [a, b2, c2] : [a, c2, b2];
    for (const p of order) buf.v(p[0], y, p[1], 0, up, 0, c[0], c[1], c[2], 0, 0);
  };
  tri(p1, p2, p3);
  tri(p1, p3, p4);
}

export function makeTankMesh(tanks) {
  const g = new THREE.CylinderGeometry(0.62, 0.62, 1.25, 14);
  g.translate(0, 0.62 + 0.35, 0);
  const stand = new THREE.BoxGeometry(1.4, 0.35, 1.4);
  stand.translate(0, 0.175, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.55 });
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95 });
  const n = Math.max(1, tanks.length);
  const m1 = new THREE.InstancedMesh(g, mat, n), m2 = new THREE.InstancedMesh(stand, standMat, n);
  const M = new THREE.Matrix4();
  tanks.forEach((t, i) => { M.makeTranslation(t.x, t.y, t.z); m1.setMatrixAt(i, M); m2.setMatrixAt(i, M); });
  m1.count = m2.count = tanks.length;
  m1.computeBoundingSphere(); m2.computeBoundingSphere();
  const group = new THREE.Group();
  group.add(m1, m2);
  for (const m of [m1, m2]) { m.castShadow = true; m.receiveShadow = true; }
  return group;
}

export function loadCityMaterials(base = 'textures/') {
  const hasDom = typeof document !== 'undefined';
  const loader = hasDom ? new THREE.TextureLoader() : null;
  const tex = (file) => {
    if (!loader) return null;
    const t = loader.load(base + file);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const files = { plasterA: 'plaster-a.png', plasterB: 'plaster-b.png', brick: 'brick.png', shop: 'shop.png', roof: 'roof.png' };
  return SLOTS.map((k) => new THREE.MeshStandardMaterial({ map: tex(files[k]), vertexColors: true, roughness: 0.93, metalness: 0 }));
}
