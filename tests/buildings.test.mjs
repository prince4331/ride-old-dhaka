import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'three') return next(new URL('../vendor/three/three.module.js', ${JSON.stringify(import.meta.url)}).href, ctx);
  return next(spec, ctx);
}`));
const { buildCity, SLOTS, SHOP_H } = await import('../src/buildings.js');

const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
function house(id, ring, height, extra = {}) {
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  return { id: 'way/' + id, outer: ring, holes: [], height, minHeight: 0, color: [0.9, 0.85, 0.75], name: '', historic: false,
    box: { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }, ...extra };
}

test('walls face outwards whichever way the outline was drawn', () => {
  for (const ring of [rect(0, 0, 10, 8), rect(0, 0, 10, 8).reverse()]) {
    const { geometry } = buildCity([house(1, ring, 12)]);
    const p = geometry.attributes.position.array, n = geometry.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) {
      if (n[i + 1] !== 0) continue; // roof
      const cx = 5, cz = 4;
      const dot = (p[i] - cx) * n[i] + (p[i + 2] - cz) * n[i + 2];
      assert.ok(dot > 0, 'wall normal points away from the middle');
    }
  }
});

test('street-facing sides get shop fronts and balconies; tall houses get tanks', () => {
  // a street runs along z < 0, so only the side at z = 0 faces it
  const faceRoad = (x, z) => z < -1;
  const houses = [];
  for (let i = 0; i < 30; i++) houses.push(house(i, rect(i * 12, 0, i * 12 + 11, 10), 16));
  const city = buildCity(houses, faceRoad);
  assert.ok(city.counts.shop > 0, 'shop fronts');
  assert.equal(city.counts.shop, 30 * 6, 'one shop quad per street side');
  assert.ok(city.balconies.length > 0, 'balconies');
  assert.ok(city.tanks.length > 5 && city.tanks.length < 30, 'most but not all roofs have tanks');
  const groups = city.geometry.groups.map((g) => SLOTS[g.materialIndex]);
  assert.ok(groups.includes('roof'));
  // shop quads span the ground floor only
  const p = city.geometry.attributes.position.array;
  const shopGroup = city.geometry.groups.find((g) => SLOTS[g.materialIndex] === 'shop');
  for (let v = shopGroup.start; v < shopGroup.start + shopGroup.count; v++) assert.ok(p[v * 3 + 1] <= SHOP_H + 1e-6);
});

test('no street means no shops and no balconies', () => {
  const city = buildCity([house(1, rect(0, 0, 10, 10), 15)]);
  assert.equal(city.counts.shop, 0);
  assert.equal(city.balconies.length, 0);
});

test('historic buildings use brick', () => {
  const city = buildCity([house(1, rect(0, 0, 10, 10), 15, { historic: true })]);
  assert.ok(city.counts.brick > 0);
  assert.equal(city.counts.plasterA + city.counts.plasterB, 0);
});

test('balcony and tank meshes build', async () => {
  const THREE = await import('three');
  const { makeBalconyMesh, makeTankMesh } = await import('../src/buildings.js');
  const m = makeBalconyMesh([{ x: 1, y: 3.6, z: 2, ry: 0.5, tint: [1, 0.9, 0.8] }], new THREE.MeshStandardMaterial());
  assert.equal(m.count, 1);
  const t = makeTankMesh([{ x: 0, y: 12, z: 0 }]);
  assert.equal(t.children.length, 2);
});
